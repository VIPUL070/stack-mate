// A9. Calls the real tRPC routes (no HTTP) against the Docker test database.
//     npm run db:test:up   then   npm run test:int
import crypto from "node:crypto";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

// ---- the "logged-in user" is whatever we put here ----
const session = vi.hoisted(() => ({ userId: null as string | null }));
vi.mock("@clerk/nextjs/server", () => ({ auth: async () => ({ userId: session.userId }) }));

// ---- things that must not touch the outside world ----
const mocks = vi.hoisted(() => ({
  planRepo: vi.fn(),
  runBatch: vi.fn(),
  pollCommit: vi.fn(),
}));
vi.mock("@/lib/razorpay", () => ({ razorpay: {} }));
vi.mock("@/lib/github", () => ({ pollCommit: mocks.pollCommit }));
vi.mock("@/lib/indexing", () => ({ planRepo: mocks.planRepo, runBatch: mocks.runBatch }));

import { createCaller } from "@/server/api/root";
import { creditsOf, resetDb, seedProject, seedUser, testDb } from "../../../../test/db";

const caller = createCaller({ db: testDb, headers: new Headers() });
const as = (userId: string | null) => { session.userId = userId; };

// a fake repo plan with N indexable files
const fakePlan = (n: number) => ({
  defaultBranch: "main",
  truncated: false,
  plan: {
    indexable: Array.from({ length: n }, (_, i) => ({ path: `f${i}.ts`, sha: `s${i}`, size: 10 })),
    skipped: [], skippedByReason: {}, overLimit: false,
  },
});

beforeEach(async () => {
  await resetDb();
  vi.clearAllMocks();
  as(null);
});
afterAll(() => testDb.$disconnect());

describe("authentication", () => {
  it("rejects a logged-out caller", async () => {
    await expect(caller.project.getProjects()).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  });
});

describe("project access (user B must never touch user A's project)", () => {
  async function setup() {
    await seedUser("user_a"); await seedUser("user_b");
    const a = await seedProject("user_a", "proj-a");
    const b = await seedProject("user_b", "proj-b");
    return { a, b };
  }

  it("getProjects returns only the caller's projects", async () => {
    const { a } = await setup();
    as("user_a");
    const list = await caller.project.getProjects();
    expect(list.map((p) => p.id)).toEqual([a.id]);
  });

  it("getQuestions and getCommits for another user's project fail with NOT_FOUND", async () => {
    const { a } = await setup();
    as("user_b");
    await expect(caller.project.getQuestions({ projectId: a.id })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(caller.project.getCommits({ projectId: a.id })).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("indexBatch and syncCommits on another user's project fail before doing any work", async () => {
    const { a } = await setup();
    as("user_b");
    await expect(caller.project.indexBatch({ projectId: a.id })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(caller.project.syncCommits({ projectId: a.id })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(mocks.runBatch).not.toHaveBeenCalled();
    expect(mocks.pollCommit).not.toHaveBeenCalled();
  });

  it("an archived (soft-deleted) project is no longer reachable", async () => {
    const { a } = await setup();
    await testDb.project.update({ where: { id: a.id }, data: { deletedAt: new Date() } });
    as("user_a");
    await expect(caller.project.getCommits({ projectId: a.id })).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});

describe("saveOutput", () => {
  it("stores the answer and its file references for a member", async () => {
    await seedUser("user_a");
    const a = await seedProject("user_a");
    as("user_a");
    await caller.project.saveOutput({
      projectId: a.id, question: "how does auth work?", output: "It uses Clerk.",
      filesReferences: [{ fileName: "src/proxy.ts" }],
    });
    const rows = await testDb.question.findMany({ where: { projectId: a.id } });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ userId: "user_a", question: "how does auth work?", answer: "It uses Clerk." });
    expect(rows[0]!.filesReferences).toEqual([{ fileName: "src/proxy.ts" }]);
  });

  it("refuses to store anything on someone else's project", async () => {
    await seedUser("user_a"); await seedUser("user_b");
    const a = await seedProject("user_a");
    as("user_b");
    await expect(
      caller.project.saveOutput({ projectId: a.id, question: "q", output: "o", filesReferences: [] }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(await testDb.question.count()).toBe(0);
  });
});

describe("verifyCreditPayment", () => {
  const sign = (orderId: string, paymentId: string) =>
    crypto.createHmac("sha256", process.env.RAZORPAY_KEY_SECRET!).update(`${orderId}|${paymentId}`).digest("hex");

  async function order(userId: string) {
    return testDb.order.create({ data: { userId, credits: 50, amount: 5000, razorpayOrderId: "order_1" } });
  }

  it("adds credits once; a second call with the same ids adds nothing", async () => {
    await seedUser("user_a", 10);
    await order("user_a");
    as("user_a");
    const input = { razorpayOrderId: "order_1", razorpayPaymentId: "pay_1", razorpaySignature: sign("order_1", "pay_1") };

    expect(await caller.project.verifyCreditPayment(input)).toMatchObject({ success: true, creditsAdded: 50 });
    expect(await creditsOf("user_a")).toBe(60);

    await caller.project.verifyCreditPayment(input);
    expect(await creditsOf("user_a")).toBe(60); // unchanged
  });

  it("5 identical calls at the same time still add credits exactly once", async () => {
    await seedUser("user_a", 10);
    await order("user_a");
    as("user_a");
    const input = { razorpayOrderId: "order_1", razorpayPaymentId: "pay_1", razorpaySignature: sign("order_1", "pay_1") };
    await Promise.all(Array.from({ length: 5 }, () => caller.project.verifyCreditPayment(input)));
    expect(await creditsOf("user_a")).toBe(60);
  });

  it("rejects a wrong signature and adds nothing", async () => {
    await seedUser("user_a", 10);
    await order("user_a");
    as("user_a");
    await expect(
      caller.project.verifyCreditPayment({ razorpayOrderId: "order_1", razorpayPaymentId: "pay_1", razorpaySignature: "0".repeat(64) }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(await creditsOf("user_a")).toBe(10);
  });

  it("user B cannot redeem user A's order, even with a valid signature", async () => {
    await seedUser("user_a", 10); await seedUser("user_b", 10);
    await order("user_a");
    as("user_b");
    await caller.project.verifyCreditPayment({ razorpayOrderId: "order_1", razorpayPaymentId: "pay_1", razorpaySignature: sign("order_1", "pay_1") });
    expect(await creditsOf("user_b")).toBe(10);
    expect(await creditsOf("user_a")).toBe(10);
  });
});

describe("createProject", () => {
  const input = { name: "demo", githubUrl: "https://github.com/test/demo" };

  it("with too few credits throws PAYMENT_REQUIRED and creates nothing", async () => {
    await seedUser("user_a", 5);
    mocks.planRepo.mockResolvedValue(fakePlan(10));
    as("user_a");

    await expect(caller.project.createProject(input)).rejects.toMatchObject({ code: "PAYMENT_REQUIRED" });
    expect(await testDb.project.count()).toBe(0);
    expect(await creditsOf("user_a")).toBe(5);
  });

  it("with enough credits creates the project and charges exactly the file count", async () => {
    await seedUser("user_a", 100);
    mocks.planRepo.mockResolvedValue(fakePlan(10));
    as("user_a");

    const project = await caller.project.createProject(input);
    expect(project).toMatchObject({ filesTotal: 10, defaultBranch: "main" });
    expect(await creditsOf("user_a")).toBe(90);
    const link = await testDb.userToProject.count({ where: { projectId: project.id, userId: "user_a" } });
    expect(link).toBe(1);
  });

  it("encrypts the GitHub token before storing it", async () => {
    await seedUser("user_a", 100);
    mocks.planRepo.mockResolvedValue(fakePlan(1));
    as("user_a");
    const project = await caller.project.createProject({ ...input, githubToken: "ghp_supersecret" });
    const row = await testDb.project.findUniqueOrThrow({ where: { id: project.id } });
    expect(row.githubToken).toBeTruthy();
    expect(row.githubToken).not.toContain("ghp_supersecret");
  });

  it("refuses a repo that is over the file limit, without charging", async () => {
    await seedUser("user_a", 1000);
    mocks.planRepo.mockResolvedValue({ ...fakePlan(3), plan: { ...fakePlan(3).plan, overLimit: true } });
    as("user_a");
    await expect(caller.project.createProject(input)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(await creditsOf("user_a")).toBe(1000);
  });
});

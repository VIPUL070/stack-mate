// A8. Needs the Docker test database:  npm run db:test:up  then  npm run test:int
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { refundCredits, refundFailureOnce, spendCredits } from "./credits";
import { creditsOf, resetDb, seedProject, seedUser, testDb } from "../../test/db";

beforeEach(resetDb);
afterAll(() => testDb.$disconnect());

describe("spendCredits (real Postgres)", () => {
  it("takes the cost when the user has enough", async () => {
    await seedUser("u1", 100);
    await spendCredits(testDb, "u1", 40);
    expect(await creditsOf("u1")).toBe(60);
  });

  it("throws PAYMENT_REQUIRED and leaves the balance alone when short", async () => {
    await seedUser("u1", 30);
    await expect(spendCredits(testDb, "u1", 40)).rejects.toMatchObject({ code: "PAYMENT_REQUIRED" });
    expect(await creditsOf("u1")).toBe(30);
  });

  it("5 spends of 40 at the same time against 100: exactly 2 succeed, balance ends at 20", async () => {
    await seedUser("u1", 100);
    const results = await Promise.allSettled(Array.from({ length: 5 }, () => spendCredits(testDb, "u1", 40)));

    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(2);
    const rejected = results.filter((r): r is PromiseRejectedResult => r.status === "rejected");
    expect(rejected).toHaveLength(3);
    for (const r of rejected) expect(r.reason).toMatchObject({ code: "PAYMENT_REQUIRED" });
    expect(await creditsOf("u1")).toBe(20); // never negative, never overspent
  });

  it("is undone if the transaction fails afterwards (no payment without a project)", async () => {
    await seedUser("u1", 100);
    await expect(
      testDb.$transaction(async (tx) => {
        await spendCredits(tx, "u1", 40);
        throw new Error("project creation failed");
      }),
    ).rejects.toThrow("project creation failed");
    expect(await creditsOf("u1")).toBe(100);
  });
});

describe("refunds (real Postgres)", () => {
  it("refundCredits adds the amount", async () => {
    await seedUser("u1", 10);
    await refundCredits(testDb, "u1", 5);
    expect(await creditsOf("u1")).toBe(15);
  });

  it("a failed file is refunded once; a second refund for the same file does nothing", async () => {
    await seedUser("u1", 10);
    const project = await seedProject("u1");
    await testDb.indexFailure.create({ data: { projectId: project.id, fileName: "a.ts", reason: "boom" } });
    const args = { projectId: project.id, fileName: "a.ts", userId: "u1" };

    expect(await refundFailureOnce(testDb, args)).toBe(1);
    expect(await refundFailureOnce(testDb, args)).toBe(0);
    expect(await creditsOf("u1")).toBe(11);
  });

  it("5 refund attempts at the same time for one failed file still pay exactly once", async () => {
    await seedUser("u1", 10);
    const project = await seedProject("u1");
    await testDb.indexFailure.create({ data: { projectId: project.id, fileName: "a.ts", reason: "boom" } });
    const args = { projectId: project.id, fileName: "a.ts", userId: "u1" };

    await Promise.all(Array.from({ length: 5 }, () => refundFailureOnce(testDb, args)));
    expect(await creditsOf("u1")).toBe(11);
  });
});

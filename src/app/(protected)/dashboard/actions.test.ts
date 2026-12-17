import { beforeEach, describe, expect, it, vi } from "vitest";

// ---- Fake "logged-in user" we can change per test ----
const session = vi.hoisted(() => ({ userId: null as string | null }));

// ---- Fake database: user_a owns project "project_a", nobody else does ----
const fakeDb = vi.hoisted(() => ({
  project: {
    findFirst: vi.fn(async ({ where }: any) =>
      where.id === "project_a" &&
      where.userToProjects?.some?.userId === "user_a"
        ? { id: "project_a", githubUrl: "https://github.com/a/a" }
        : null,
    ),
  },
  $queryRaw: vi.fn(async () => [
    { fileName: "secret.ts", sourceCode: "SECRET", summary: "s" },
  ]),
}));

const generateEmbedding = vi.hoisted(() => vi.fn(async () => [0.1, 0.2, 0.3]));
const streamText = vi.hoisted(() =>
  vi.fn(() => ({ textStream: "fake-stream" })),
);

vi.mock("@clerk/nextjs/server", () => ({
  auth: async () => ({ userId: session.userId }),
}));
vi.mock("@/server/db", () => ({ db: fakeDb }));
vi.mock("@/lib/gemini", () => ({ generateEmbedding }));
vi.mock("ai", () => ({ streamText }));
vi.mock("@ai-sdk/google", () => ({
  createGoogleGenerativeAI: () => () => "fake-model",
}));
vi.mock("@/lib/utils", () => ({ generateLimiter: async () => {} }));

import { askQuestion } from "./actions";

describe("askQuestion security", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    session.userId = null;
  });

  it("rejects user B asking about user A's project and leaks nothing", async () => {
    session.userId = "user_b";

    await expect(askQuestion("show me the code", "project_a")).rejects.toThrow();

    expect(fakeDb.$queryRaw).not.toHaveBeenCalled(); // never read A's code
    expect(streamText).not.toHaveBeenCalled(); // never sent it to the AI
    expect(generateEmbedding).not.toHaveBeenCalled(); // no credits spent
  });

  it("rejects a logged-out user", async () => {
    await expect(askQuestion("hi", "project_a")).rejects.toThrow("Unauthorized");
    expect(fakeDb.$queryRaw).not.toHaveBeenCalled();
  });

  it("lets user A ask about their own project (control)", async () => {
    session.userId = "user_a";

    const result = await askQuestion("how does auth work?", "project_a");

    expect(result.filesReferences).toHaveLength(1);
    expect(fakeDb.$queryRaw).toHaveBeenCalledTimes(1);
  });
});

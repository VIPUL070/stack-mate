import { beforeEach, describe, expect, it, vi } from "vitest";

const gem = vi.hoisted(() => ({ fail: new Set<string>() }));

vi.mock("@/server/db", () => ({ db: {} }));
vi.mock("./gemini", () => ({
  getRetryDelayMs: () => 0,
  generateEmbedding: async () => [0.1],
  summariseFile: async (path: string) => {
    if (gem.fail.has(path)) throw new Error("400 permanent"); // not retryable -> fails fast
    return "summary of " + path;
  },
}));
vi.mock("./octokit", () => ({
  makeOctokit: () => ({
    rest: {
      repos: { get: async () => ({ data: { default_branch: "main" } }) },
      git: {
        getTree: async () => ({
          data: { truncated: false, tree: Array.from({ length: 20 }, (_, i) => ({ path: `f${i}.ts`, type: "blob", sha: `s${i}`, size: 10 })) },
        }),
        getBlob: async () => ({ data: { content: Buffer.from("code").toString("base64") } }),
      },
    },
  }),
}));

import { runBatch } from "./indexing";

// in-memory fake of exactly the Prisma calls runBatch makes
function fakeDb() {
  const indexed = new Set<string>();
  const failures = new Map<string, { reason: string; attempts: number; refunded: boolean }>();
  const state = { credits: 0, status: "" };
  const db: any = {
    $transaction: async (fn: any) => fn(db),
    project: {
      findUniqueOrThrow: async () => ({ githubUrl: "https://github.com/a/b", githubToken: null }),
      update: async ({ data }: any) => { state.status = data.indexStatus; },
    },
    $queryRaw: async (strings: TemplateStringsArray) =>
      strings.join("").includes("count(*)") ? [{ n: BigInt(indexed.size) }] : [...indexed].map((fileName) => ({ fileName })),
    $executeRaw: async (_s: TemplateStringsArray, ...v: any[]) => { indexed.add(v[3]); return 1; }, // fileName is the 4th value
    indexFailure: {
      findMany: async () => [...failures].map(([fileName, f]) => ({ fileName, refunded: f.refunded })),
      count: async () => failures.size,
      deleteMany: async ({ where }: any) => { failures.delete(where.fileName); },
      upsert: async ({ where, create, update }: any) => {
        const k = where.projectId_fileName.fileName; const cur = failures.get(k);
        if (cur) { cur.reason = update.reason; cur.attempts++; } else failures.set(k, { reason: create.reason, attempts: 1, refunded: false });
      },
      updateMany: async ({ where, data }: any) => {
        const f = failures.get(where.fileName);
        if (f && f.refunded === where.refunded) { f.refunded = data.refunded; return { count: 1 }; }
        return { count: 0 };
      },
    },
    user: { update: async ({ data }: any) => { state.credits += data.credits.increment; } },
  };
  return { db, indexed, failures, state };
}

const loop = async (db: any, onlyFailed = false) => {
  let r = await runBatch("p", { userId: "u", onlyFailed, db });
  let n = 1;
  while (r.remaining > 0 && n < 50) { r = await runBatch("p", { userId: "u", onlyFailed, db }); n++; }
  return { r, batches: n };
};

beforeEach(() => gem.fail.clear());

describe("runBatch", () => {
  it("indexes 20 files in 2 batches (max 15 per batch) and ends READY", async () => {
    const { db, indexed, state } = fakeDb();
    const { r, batches } = await loop(db);
    expect(batches).toBe(2);
    expect(indexed.size).toBe(20);
    expect(r.indexStatus).toBe("READY");
    expect(state.status).toBe("READY");
  });

  it("failed files are recorded, refunded once, and the run ends PARTIAL", async () => {
    gem.fail = new Set(["f1.ts", "f2.ts"]);
    const { db, failures, state } = fakeDb();
    const { r } = await loop(db);
    expect(r.indexStatus).toBe("PARTIAL");
    expect([...failures.keys()].sort()).toEqual(["f1.ts", "f2.ts"]);
    expect(state.credits).toBe(2); // 1 credit back per failed file, not more
  });

  it("retry mode terminates, refunds again only for files that fail again, and fixes the rest", async () => {
    gem.fail = new Set(["f1.ts", "f2.ts"]);
    const { db, failures, state, indexed } = fakeDb();
    await loop(db);
    expect(state.credits).toBe(2);

    // user presses Retry: both rows are re-charged (flipped to refunded=false), then f1 works, f2 still fails
    for (const f of failures.values()) f.refunded = false; state.credits -= 2;
    gem.fail = new Set(["f2.ts"]);
    const { r, batches } = await loop(db, true);

    expect(batches).toBe(1);                        // did not loop forever
    expect(indexed.has("f1.ts")).toBe(true);
    expect([...failures.keys()]).toEqual(["f2.ts"]); // f1's failure row deleted
    expect(state.credits).toBe(1);                  // only f2 refunded again (net: user paid 2, got back 1 for f2, keeps f1 result)
    expect(r.indexStatus).toBe("PARTIAL");
  });
});

import { randomUUID } from "node:crypto";
import type { PrismaClient } from "@prisma/client";
import { db as defaultDb } from "@/server/db";
import { generateEmbedding, getRetryDelayMs, summariseFile } from "./gemini";
import { classifyTree, type IndexableFile } from "./indexing-rules";
import { makeOctokit } from "./octokit";
import { isTransientError, withRetry } from "./retry";
import { parseGithubUrl } from "./utils";
import { decryptToken } from "./token-crypto";
import { refundCredits } from "@/server/credits";

const BATCH_MS = 45_000; // stay under the host's function time limit
const BATCH_FILES = 15;
const CONCURRENCY = 2;

/** ONE GitHub call lists every file in the repo (A2). */
export async function planRepo(githubUrl: string, token?: string | null) {
  const { owner, repo } = parseGithubUrl(githubUrl);
  const octokit = makeOctokit(token ?? process.env.GITHUB_TOKEN); // env token: public READS only
  const { data: info } = await octokit.rest.repos.get({ owner, repo });
  const { data: tree } = await octokit.rest.git.getTree({
    owner, repo, tree_sha: info.default_branch, recursive: "1",
  });
  return { owner, repo, octokit, defaultBranch: info.default_branch, truncated: tree.truncated, plan: classifyTree(tree.tree as never) };
}

/** Atomic write: row + embedding in ONE statement (A4). Safe to repeat. */
async function saveFile(db: PrismaClient, projectId: string, fileName: string, code: string, summary: string, embedding: number[]) {
  await db.$executeRaw`
    INSERT INTO "SourceCodeEmbedding"
      ("id","summaryEmbedding","sourceCode","fileName","summary","projectId","createdAt","updatedAt")
    VALUES (${randomUUID()}, ${JSON.stringify(embedding)}::vector, ${code}, ${fileName}, ${summary}, ${projectId}, now(), now())
    ON CONFLICT ("projectId","fileName") DO UPDATE SET
      "summaryEmbedding" = EXCLUDED."summaryEmbedding", "summary" = EXCLUDED."summary",
      "sourceCode" = EXCLUDED."sourceCode", "updatedAt" = now()`;
}

class PermanentFailure extends Error {}

async function indexOne(db: PrismaClient, octokit: ReturnType<typeof makeOctokit>, owner: string, repo: string, projectId: string, f: IndexableFile) {
  const { data: blob } = await octokit.rest.git.getBlob({ owner, repo, file_sha: f.sha });
  const code = Buffer.from(blob.content, "base64").toString("utf8");
  if (code.includes("\u0000")) throw new PermanentFailure("Binary file");
  if (!code.trim()) throw new PermanentFailure("Empty file");

  const summary = await withRetry(() => summariseFile(f.path, code), {
    attempts: 3,
    isRetryable: (e) => !(e instanceof PermanentFailure) && isTransientError(e),
    delayFromError: (e) => (/retry in|retryDelay/i.test(String((e as Error)?.message)) ? getRetryDelayMs(e, 2000) : null),
  });
  const embedding = await generateEmbedding(summary);
  if (embedding.length === 0) throw new Error("Empty embedding");
  await saveFile(db, projectId, f.path, code, summary, embedding);
}

/** Process files until ~45s or 15 files, then stop. Calling it again resumes (A6). */
export async function runBatch(projectId: string, opts: { userId: string; onlyFailed?: boolean; db?: PrismaClient }) {
  const db = opts.db ?? defaultDb;
  const project = await db.project.findUniqueOrThrow({
    where: { id: projectId },
    select: { githubUrl: true, githubToken: true },
  });
  const token = project.githubToken ? decryptToken(project.githubToken) : null;
  const { owner, repo, octokit, plan } = await planRepo(project.githubUrl, token);

  const [doneRows, failureRows] = await Promise.all([
    db.$queryRaw<{ fileName: string }[]>`SELECT "fileName" FROM "SourceCodeEmbedding" WHERE "projectId" = ${projectId} AND "summaryEmbedding" IS NOT NULL`,
    db.indexFailure.findMany({ where: { projectId }, select: { fileName: true, refunded: true } }),
  ]);
  const done = new Set(doneRows.map((r) => r.fileName));
  const failed = new Set(failureRows.map((r) => r.fileName));
  // retry mode: only failures the user paid to retry (refunded=false). Failed-again files flip back to refunded=true,
  // so they drop out of the list and the loop always ends.
  const retrying = new Set(failureRows.filter((r) => !r.refunded).map((r) => r.fileName));

  const todo = plan.indexable.filter((f) =>
    opts.onlyFailed ? retrying.has(f.path) : !done.has(f.path) && !failed.has(f.path));

  const deadline = Date.now() + BATCH_MS;
  const queue = todo.slice(0, BATCH_FILES);
  let started = 0;

  const worker = async () => {
    while (queue.length && Date.now() < deadline) {
      const f = queue.shift()!;
      started++;
      try {
        await indexOne(db, octokit, owner, repo, projectId, f);
        await db.indexFailure.deleteMany({ where: { projectId, fileName: f.path } });
      } catch (err) {
        const reason = err instanceof Error ? err.message.slice(0, 300) : "Unknown error";
        await db.indexFailure.upsert({
          where: { projectId_fileName: { projectId, fileName: f.path } },
          create: { projectId, fileName: f.path, reason },
          update: { reason, attempts: { increment: 1 } },
        });
        // refund THIS file's credit once: updateMany reports 1 the first time and 0 after
        const flipped = await db.indexFailure.updateMany({
          where: { projectId, fileName: f.path, refunded: false },
          data: { refunded: true },
        });
        await refundCredits(db, opts.userId, flipped.count);
      }
    }
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));

  // Update counters + status (A5)
  const [indexedRow, failures] = await Promise.all([
    db.$queryRaw<{ n: bigint }[]>`SELECT count(*) AS n FROM "SourceCodeEmbedding" WHERE "projectId" = ${projectId} AND "summaryEmbedding" IS NOT NULL`,
    db.indexFailure.count({ where: { projectId } }),
  ]);
  const filesIndexed = Number(indexedRow[0]?.n ?? 0);
  const remaining = Math.max(0, todo.length - started);
  const indexStatus = remaining > 0 ? "INDEXING" : failures > 0 ? "PARTIAL" : "READY";
  await db.project.update({
    where: { id: projectId },
    data: { filesIndexed, indexStatus, indexVersion: { increment: started > 0 ? 1 : 0 } },
  });
  return { remaining, failed: failures, filesIndexed, indexStatus };
}

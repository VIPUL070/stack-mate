// ONE place that decides which repo files get indexed.
// Counting (credits) and loading (indexing) both import this, so they can never disagree.

export const MAX_FILE_BYTES = 100 * 1024; // 100 KB
export const MAX_FILES_PER_PROJECT = 500;

const BINARY_EXTENSIONS = [
  ".png", ".jpg", ".jpeg", ".gif", ".webp", ".ico", ".svg", ".bmp",
  ".pdf", ".zip", ".gz", ".tar", ".mp4", ".mp3", ".mov", ".woff", ".woff2", ".ttf", ".eot",
];
const LOCK_FILES = ["package-lock.json", "yarn.lock", "pnpm-lock.yaml", "bun.lockb", "composer.lock", "poetry.lock"];
const IGNORED_FOLDERS = ["node_modules", ".next", "dist", "build", ".git", "coverage", "vendor"];

export type SkipReason = "too large" | "binary or image" | "lock file" | "ignored folder" | "empty file";
export type TreeEntry = { path: string; type: string; sha: string; size?: number };
export type IndexableFile = { path: string; sha: string; size: number };

export function skipReason(path: string, size: number): SkipReason | null {
  const lower = path.toLowerCase();
  const segments = lower.split("/");
  const name = segments[segments.length - 1]!;
  if (segments.slice(0, -1).some((s) => IGNORED_FOLDERS.includes(s))) return "ignored folder";
  if (LOCK_FILES.includes(name) || name.endsWith(".lock")) return "lock file";
  if (BINARY_EXTENSIONS.some((ext) => name.endsWith(ext))) return "binary or image";
  if (size > MAX_FILE_BYTES) return "too large";
  if (size === 0) return "empty file"; // nothing to index, so no credit is charged
  return null;
}

export function classifyTree(entries: TreeEntry[]) {
  const indexable: IndexableFile[] = [];
  const skipped: { path: string; reason: SkipReason }[] = [];
  for (const e of entries) {
    if (e.type !== "blob") continue;
    const size = e.size ?? 0;
    const reason = skipReason(e.path, size);
    if (reason) skipped.push({ path: e.path, reason });
    else indexable.push({ path: e.path, sha: e.sha, size });
  }
  const skippedByReason: Record<string, number> = {};
  for (const s of skipped) skippedByReason[s.reason] = (skippedByReason[s.reason] ?? 0) + 1;
  return {
    indexable,
    skipped,
    skippedByReason,
    overLimit: indexable.length > MAX_FILES_PER_PROJECT,
  };
}

export function describePlan(plan: ReturnType<typeof classifyTree>) {
  const parts = Object.entries(plan.skippedByReason).map(([r, n]) => `${n} ${r}`);
  return `${plan.indexable.length} files will be indexed (${plan.indexable.length} credits).` +
    (plan.skipped.length ? ` ${plan.skipped.length} skipped: ${parts.join(", ")}.` : "");
}

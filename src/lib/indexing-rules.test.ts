import { describe, expect, it } from "vitest";
import { classifyTree, describePlan, MAX_FILE_BYTES } from "./indexing-rules";

const blob = (path: string, size = 100) => ({ path, type: "blob", sha: "x", size });

describe("classifyTree", () => {
  it("keeps normal source files", () => {
    expect(classifyTree([blob("src/a.ts")]).indexable.map((f) => f.path)).toEqual(["src/a.ts"]);
  });
  it("skips with a reason", () => {
    const r = classifyTree([
      blob("logo.png"), blob("pnpm-lock.yaml"), blob("node_modules/x/index.js"),
      blob("big.ts", MAX_FILE_BYTES + 1), blob("ok.ts"), { path: "src", type: "tree", sha: "t" },
    ]);
    expect(r.indexable).toHaveLength(1);
    expect(r.skippedByReason).toEqual({ "binary or image": 1, "lock file": 1, "ignored folder": 1, "too large": 1 });
  });
  it("does not treat 'rebuild.ts' as the build folder", () => {
    expect(classifyTree([blob("src/rebuild.ts")]).indexable).toHaveLength(1);
  });
  it("flags repos over the file limit", () => {
    const many = Array.from({ length: 501 }, (_, i) => blob(`f${i}.ts`));
    expect(classifyTree(many).overLimit).toBe(true);
  });
  it("describes the plan for the create page", () => {
    expect(describePlan(classifyTree([blob("a.ts"), blob("b.png")]))).toBe(
      "1 files will be indexed (1 credits). 1 skipped: 1 binary or image.");
  });
});

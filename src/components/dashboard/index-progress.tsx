"use client";

import { useState } from "react";
import useProject from "@/hooks/use-project";
import { api } from "@/trpc/react";
import { Button } from "@/components/ui/button";

export default function IndexProgress() {
  const { projectId } = useProject();
  const utils = api.useUtils();
  const syncCommits = api.project.syncCommits.useMutation();
  const status = api.project.getIndexStatus.useQuery({ projectId }, { enabled: !!projectId });
  const indexBatch = api.project.indexBatch.useMutation();
  const startRetry = api.project.startRetryFailed.useMutation();

  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Ask the server for the next batch again and again until nothing is left.
  // The server skips finished files, so pressing the button again always resumes.
  async function run(onlyFailed: boolean) {
    setRunning(true);
    setError(null);
    try {
      if (onlyFailed) await startRetry.mutateAsync({ projectId }); // charges 1 credit per retried file
      let r = await indexBatch.mutateAsync({ projectId, onlyFailed });
      await utils.project.getIndexStatus.invalidate({ projectId });
      while (r.remaining > 0) {
        r = await indexBatch.mutateAsync({ projectId, onlyFailed });
        await utils.project.getIndexStatus.invalidate({ projectId });
      }

      if (!onlyFailed) {
        await syncCommits.mutateAsync({ projectId });
        await utils.project.getCommits.invalidate({ projectId });
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setRunning(false);
    }
  }

  const s = status.data;
  if (!s || s.indexStatus === "READY") return null;

  const pct = s.filesTotal > 0 ? Math.round((s.filesIndexed / s.filesTotal) * 100) : 0;
  const unfinished = s.indexStatus === "NOT_STARTED" || s.indexStatus === "INDEXING";

  return (
    <div className="mt-4 rounded-md border p-4 text-sm">
      <div className="flex items-center justify-between gap-4">
        <p className="font-medium">
          {unfinished && `Indexed ${s.filesIndexed}/${s.filesTotal} files`}
          {s.indexStatus === "PARTIAL" && `Indexed ${s.filesIndexed}/${s.filesTotal}. ${s.indexFailures.length} failed (credits refunded)`}
          {s.indexStatus === "FAILED" && "Indexing failed"}
        </p>
        <div className="flex gap-2">
          {unfinished && (
            <Button size="sm" variant="outline" disabled={running} onClick={() => run(false)}>
              {running ? "Indexing..." : "Continue"}
            </Button>
          )}
          {s.indexStatus === "PARTIAL" && (
            <Button size="sm" disabled={running} onClick={() => run(true)}>
              {running ? "Retrying..." : `Retry ${s.indexFailures.length} failed files`}
            </Button>
          )}
        </div>
      </div>

      <div className="mt-3 h-2 w-full overflow-hidden rounded bg-muted">
        <div className="h-full bg-primary transition-all" style={{ width: `${pct}%` }} />
      </div>

      {error && <p className="mt-2 text-red-500">{error}</p>}

      {s.indexFailures.length > 0 && (
        <ul className="mt-3 max-h-40 space-y-1 overflow-auto text-xs text-muted-foreground">
          {s.indexFailures.map((f) => (
            <li key={f.fileName}><code>{f.fileName}</code>: {f.reason}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

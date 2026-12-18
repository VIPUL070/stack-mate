import { Octokit } from "octokit";

type LimitOptions = { method: string; url: string; request: { retryCount: number } };
type LimitLogger = { log: { warn: (message: string) => void } };

export function makeOctokit(token?: string | null) {
  return new Octokit({
    auth: token || undefined,
    throttle: {
      onRateLimit: (retryAfter: number, options: LimitOptions, octokit: LimitLogger) => {
        octokit.log.warn(`GitHub rate limit hit for ${options.method} ${options.url}; retry in ${retryAfter}s`);
        return options.request.retryCount < 2; // retry twice, then give up
      },
      onSecondaryRateLimit: (retryAfter: number, options: LimitOptions, octokit: LimitLogger) => {
        octokit.log.warn(`GitHub secondary limit for ${options.method} ${options.url}; retry in ${retryAfter}s`);
        return options.request.retryCount < 2;
      },
    },
  });
}
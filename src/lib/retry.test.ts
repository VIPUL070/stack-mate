import { describe, expect, it, vi } from "vitest";
import { withRetry } from "./retry";

const noSleep = { sleep: vi.fn(async () => {}), random: () => 0 };

describe("withRetry", () => {
  it("retries a 429 then succeeds, backing off 2s then 4s", async () => {
    const sleep = vi.fn(async (_ms: number) => {});
    const fn = vi.fn()
      .mockRejectedValueOnce({ status: 429 }).mockRejectedValueOnce({ status: 503 }).mockResolvedValue("ok");
    await expect(withRetry(fn, { sleep, random: () => 0 })).resolves.toBe("ok");
    expect(sleep.mock.calls.map((c) => c[0])).toEqual([2000, 4000]);
  });
  it("does not retry a permanent error", async () => {
    const fn = vi.fn().mockRejectedValue(new Error("Empty file"));
    await expect(withRetry(fn, noSleep)).rejects.toThrow("Empty file");
    expect(fn).toHaveBeenCalledTimes(1);
  });
  it("gives up after 3 attempts", async () => {
    const fn = vi.fn().mockRejectedValue({ status: 429 });
    await expect(withRetry(fn, noSleep)).rejects.toBeTruthy();
    expect(fn).toHaveBeenCalledTimes(3);
  });
  it("uses the server's own delay when given", async () => {
    const sleep = vi.fn(async (_ms: number) => {});
    const fn = vi.fn().mockRejectedValueOnce({ status: 429 }).mockResolvedValue(1);
    await withRetry(fn, { sleep, delayFromError: () => 12345 });
    expect(sleep).toHaveBeenCalledWith(12345);
  });
});

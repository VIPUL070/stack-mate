import { describe, expect, it } from "vitest";
import { refundCredits, spendCredits } from "./credits";

// Tiny fake of prisma.user that behaves like the real updateMany/update
function fakeDb(credits: number) {
  const state = { credits };
  const db = {
    user: {
      updateMany: async ({ where, data }: any) => {
        if (state.credits < where.credits.gte) return { count: 0 };
        state.credits -= data.credits.decrement; return { count: 1 };
      },
      update: async ({ data }: any) => { state.credits += data.credits.increment; },
    },
  } as any;
  return { db, state };
}

describe("credits", () => {
  it("spends when enough", async () => {
    const { db, state } = fakeDb(100);
    await spendCredits(db, "u", 40);
    expect(state.credits).toBe(60);
  });
  it("throws PAYMENT_REQUIRED and leaves balance alone when short", async () => {
    const { db, state } = fakeDb(10);
    await expect(spendCredits(db, "u", 40)).rejects.toMatchObject({ code: "PAYMENT_REQUIRED" });
    expect(state.credits).toBe(10);
  });
  it("refund adds the amount", async () => {
    const { db, state } = fakeDb(10);
    await refundCredits(db, "u", 5);
    expect(state.credits).toBe(15);
  });
});

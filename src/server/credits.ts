import type { PrismaClient } from "@prisma/client";
import { TRPCError } from "@trpc/server";

type Db = Pick<PrismaClient, "user">;
type FailureDb = Pick<PrismaClient, "user" | "indexFailure">;

/** Atomic: the "balance >= amount" check and the subtraction are ONE statement. */
export async function spendCredits(db: Db, userId: string, amount: number) {
  if (amount <= 0) return;
  const res = await db.user.updateMany({
    where: { id: userId, credits: { gte: amount } },
    data: { credits: { decrement: amount } },
  });
  if (res.count === 0) {
    throw new TRPCError({ code: "PAYMENT_REQUIRED", message: "Not enough credits." });
  }
}

export async function refundCredits(db: Db, userId: string, amount: number) {
  if (amount <= 0) return;
  await db.user.update({ where: { id: userId }, data: { credits: { increment: amount } } });
}

/**
 * Refund the credit for ONE failed file, at most once.
 * updateMany flips refunded false -> true and reports how many rows it changed:
 * 1 the first time, 0 every time after. So calling this twice never pays twice.
 */
export async function refundFailureOnce(
  db: FailureDb,
  p: { projectId: string; fileName: string; userId: string },
) {
  const flipped = await db.indexFailure.updateMany({
    where: { projectId: p.projectId, fileName: p.fileName, refunded: false },
    data: { refunded: true },
  });
  await refundCredits(db, p.userId, flipped.count);
  return flipped.count;
}

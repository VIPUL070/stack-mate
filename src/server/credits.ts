import type { PrismaClient } from "@prisma/client";
import { TRPCError } from "@trpc/server";

type Db = Pick<PrismaClient, "user">;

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

import { Prisma, PrismaClient } from "@prisma/client";
import { TRPCError } from "@trpc/server";

export async function spendCredits(
  db: PrismaClient | Prisma.TransactionClient,
  userId: string,
  cost: number
) {
  const res = await db.user.updateMany({
    where: { id: userId, credits: { gte: cost } },
    data: { credits: { decrement: cost } },
  });
  if (res.count === 0) {
    throw new TRPCError({ code: "PAYMENT_REQUIRED", message: "Not enough credits." });
  }
}
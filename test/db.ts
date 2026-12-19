import { Pool } from "pg";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@prisma/client";

// Own client with a big pool, so "5 at the same time" really means 5 connections at once.
const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 10 });
export const testDb = new PrismaClient({ adapter: new PrismaPg(pool) });

export async function resetDb() {
  await testDb.$executeRawUnsafe('TRUNCATE "User", "Project" CASCADE');
}

export function seedUser(id: string, credits = 100) {
  return testDb.user.create({ data: { id, emailAddress: `${id}@test.dev`, credits } });
}

export function seedProject(ownerId: string, name = "proj") {
  return testDb.project.create({
    data: { name, githubUrl: `https://github.com/test/${name}`, userToProjects: { create: { userId: ownerId } } },
  });
}

export const creditsOf = async (id: string) =>
  (await testDb.user.findUniqueOrThrow({ where: { id }, select: { credits: true } })).credits;

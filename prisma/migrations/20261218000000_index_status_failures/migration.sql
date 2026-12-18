-- 1. clean old data so the unique index can be created
DELETE FROM "SourceCodeEmbedding" WHERE "summaryEmbedding" IS NULL;
DELETE FROM "SourceCodeEmbedding" a USING "SourceCodeEmbedding" b
  WHERE a."projectId" = b."projectId" AND a."fileName" = b."fileName" AND a."id" > b."id";

-- 2. one row per (project, file): makes re-running a file safe (ON CONFLICT)
CREATE UNIQUE INDEX "SourceCodeEmbedding_projectId_fileName_key" ON "SourceCodeEmbedding"("projectId", "fileName");

-- 3. index status on Project
CREATE TYPE "IndexStatus" AS ENUM ('NOT_STARTED', 'INDEXING', 'READY', 'PARTIAL', 'FAILED');
ALTER TABLE "Project"
  ADD COLUMN "indexStatus" "IndexStatus" NOT NULL DEFAULT 'NOT_STARTED',
  ADD COLUMN "filesTotal" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "filesIndexed" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "indexVersion" INTEGER NOT NULL DEFAULT 0;
UPDATE "Project" SET "indexStatus" = 'READY';  -- existing projects were already indexed

-- 4. failed files
CREATE TABLE "IndexFailure" (
  "id" TEXT NOT NULL,
  "projectId" TEXT NOT NULL,
  "fileName" TEXT NOT NULL,
  "reason" TEXT NOT NULL,
  "attempts" INTEGER NOT NULL DEFAULT 1,
  "refunded" BOOLEAN NOT NULL DEFAULT false,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "IndexFailure_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "IndexFailure_projectId_fileName_key" ON "IndexFailure"("projectId", "fileName");
ALTER TABLE "IndexFailure" ADD CONSTRAINT "IndexFailure_projectId_fkey"
  FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

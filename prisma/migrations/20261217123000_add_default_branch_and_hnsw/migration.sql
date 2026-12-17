ALTER TABLE "Project" ADD COLUMN IF NOT EXISTS "defaultBranch" TEXT NOT NULL DEFAULT 'main';

CREATE INDEX IF NOT EXISTS source_code_embedding_hnsw
ON "SourceCodeEmbedding" USING hnsw ("summaryEmbedding" vector_cosine_ops);
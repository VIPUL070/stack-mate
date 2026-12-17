CREATE INDEX IF NOT EXISTS source_code_embedding_hnsw
ON "SourceCodeEmbedding" USING hnsw ("summaryEmbedding" vector_cosine_ops);

DROP INDEX IF EXISTS idx_document_chunks_content_trgm;
DROP EXTENSION IF EXISTS pg_trgm;
CREATE EXTENSION IF NOT EXISTS pg_trgm SCHEMA extensions;
CREATE INDEX idx_document_chunks_content_trgm ON public.document_chunks USING GIN (content extensions.gin_trgm_ops);

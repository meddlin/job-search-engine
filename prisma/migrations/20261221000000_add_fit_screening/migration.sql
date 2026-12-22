-- Fit screening (M3): one row per local-model screen of a posting, and
-- evaluation-only labels. Idempotent, like the other hand-written migrations.

-- CreateTable
CREATE TABLE IF NOT EXISTS "job_screens" (
    "id" SERIAL NOT NULL,
    "posting_id" INTEGER NOT NULL,
    "model" VARCHAR(100) NOT NULL,
    "prompt_version" VARCHAR(50) NOT NULL,
    "status" VARCHAR(20) NOT NULL,
    "fit_score" INTEGER,
    "verdict" VARCHAR(20),
    "result" JSONB,
    "error_message" TEXT,
    "content_hash" VARCHAR(64),
    "input_hash" VARCHAR(64) NOT NULL,
    "duration_ms" INTEGER NOT NULL,
    "prompt_tokens" INTEGER,
    "output_tokens" INTEGER,
    "created_at" TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "job_screens_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "eval_labels" (
    "id" SERIAL NOT NULL,
    "posting_id" INTEGER NOT NULL,
    "label" VARCHAR(20) NOT NULL,
    "reason" VARCHAR(50),
    "created_at" TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(6) NOT NULL,

    CONSTRAINT "eval_labels_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX IF NOT EXISTS "job_screens_posting_id_created_at_idx" ON "job_screens"("posting_id", "created_at");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "job_screens_model_prompt_version_idx" ON "job_screens"("model", "prompt_version");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "eval_labels_posting_id_key" ON "eval_labels"("posting_id");

-- AddForeignKey
DO $$
BEGIN
  ALTER TABLE "job_screens" ADD CONSTRAINT "job_screens_posting_id_fkey" FOREIGN KEY ("posting_id") REFERENCES "job_postings"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;

-- AddForeignKey
DO $$
BEGIN
  ALTER TABLE "eval_labels" ADD CONSTRAINT "eval_labels_posting_id_fkey" FOREIGN KEY ("posting_id") REFERENCES "job_postings"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;

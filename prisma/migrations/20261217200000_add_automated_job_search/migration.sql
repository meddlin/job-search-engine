-- CreateEnum
DO $$
BEGIN
  CREATE TYPE "SourceRunStatus" AS ENUM ('running', 'completed', 'failed');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;

-- AlterTable
ALTER TABLE "job_applications" ADD COLUMN IF NOT EXISTS "job_posting_id" INTEGER;

-- CreateTable
CREATE TABLE IF NOT EXISTS "source_runs" (
    "id" SERIAL NOT NULL,
    "source_key" VARCHAR(50) NOT NULL,
    "trigger" VARCHAR(20) NOT NULL,
    "status" "SourceRunStatus" NOT NULL DEFAULT 'running',
    "started_at" TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "heartbeat_at" TIMESTAMP(6),
    "finished_at" TIMESTAMP(6),
    "request_count" INTEGER NOT NULL DEFAULT 0,
    "fetched_count" INTEGER NOT NULL DEFAULT 0,
    "created_count" INTEGER NOT NULL DEFAULT 0,
    "updated_count" INTEGER NOT NULL DEFAULT 0,
    "closed_count" INTEGER NOT NULL DEFAULT 0,
    "error_message" TEXT,
    "details" JSONB,

    CONSTRAINT "source_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "companies" (
    "id" SERIAL NOT NULL,
    "name" VARCHAR(255) NOT NULL,
    "ats_vendor" VARCHAR(30) NOT NULL,
    "ats_slug" VARCHAR(255) NOT NULL,
    "careers_url" VARCHAR(1000),
    "watch" BOOLEAN NOT NULL DEFAULT true,
    "origin" VARCHAR(30) NOT NULL DEFAULT 'manual',
    "etag" VARCHAR(500),
    "last_polled_at" TIMESTAMP(6),
    "last_status" INTEGER,
    "last_error" TEXT,
    "consecutive_failures" INTEGER NOT NULL DEFAULT 0,
    "open_posting_count" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(6) NOT NULL,

    CONSTRAINT "companies_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "job_postings" (
    "id" SERIAL NOT NULL,
    "company_id" INTEGER,
    "company_name" VARCHAR(255) NOT NULL,
    "norm_company" VARCHAR(255) NOT NULL,
    "title" VARCHAR(500) NOT NULL,
    "norm_title" VARCHAR(500) NOT NULL,
    "location_text" VARCHAR(1000),
    "country" VARCHAR(10),
    "remote_type" VARCHAR(10) NOT NULL DEFAULT 'unknown',
    "comp_min" INTEGER,
    "comp_max" INTEGER,
    "comp_currency" VARCHAR(10),
    "comp_interval" VARCHAR(20),
    "description_html" TEXT,
    "description_text" TEXT,
    "url" VARCHAR(2000),
    "apply_url" VARCHAR(2000),
    "posted_at" TIMESTAMP(6),
    "first_seen_at" TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_seen_at" TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closed_at" TIMESTAMP(6),
    "content_hash" VARCHAR(64),
    "matched_profiles" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "triage" VARCHAR(20) NOT NULL DEFAULT 'new',
    "dismiss_reason" VARCHAR(50),
    "snoozed_until" TIMESTAMP(6),
    "reviewed_at" TIMESTAMP(6),
    "created_at" TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(6) NOT NULL,

    CONSTRAINT "job_postings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "job_sightings" (
    "id" SERIAL NOT NULL,
    "posting_id" INTEGER NOT NULL,
    "source" VARCHAR(40) NOT NULL,
    "external_id" VARCHAR(255) NOT NULL,
    "url" VARCHAR(2000),
    "raw" JSONB,
    "missing_runs" INTEGER NOT NULL DEFAULT 0,
    "first_seen_at" TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_seen_at" TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closed_at" TIMESTAMP(6),

    CONSTRAINT "job_sightings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "search_profiles" (
    "id" SERIAL NOT NULL,
    "key" VARCHAR(50) NOT NULL,
    "name" VARCHAR(255) NOT NULL,
    "title_include" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "title_exclude" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "text_exclude" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "remote_types" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "countries" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "max_age_days" INTEGER NOT NULL DEFAULT 21,
    "min_salary" INTEGER,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(6) NOT NULL,

    CONSTRAINT "search_profiles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "ingested_emails" (
    "id" SERIAL NOT NULL,
    "gmail_message_id" VARCHAR(100) NOT NULL,
    "from_address" VARCHAR(500) NOT NULL,
    "subject" VARCHAR(1000),
    "received_at" TIMESTAMP(6),
    "source_key" VARCHAR(40) NOT NULL,
    "status" VARCHAR(30) NOT NULL,
    "parser" VARCHAR(30),
    "jobs_found" INTEGER NOT NULL DEFAULT 0,
    "error_message" TEXT,
    "created_at" TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ingested_emails_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX IF NOT EXISTS "source_runs_source_key_started_at_idx" ON "source_runs"("source_key", "started_at");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "companies_ats_vendor_ats_slug_key" ON "companies"("ats_vendor", "ats_slug");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "job_postings_triage_idx" ON "job_postings"("triage");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "job_postings_norm_company_norm_title_idx" ON "job_postings"("norm_company", "norm_title");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "job_postings_first_seen_at_idx" ON "job_postings"("first_seen_at");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "job_sightings_posting_id_idx" ON "job_sightings"("posting_id");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "job_sightings_source_external_id_key" ON "job_sightings"("source", "external_id");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "search_profiles_key_key" ON "search_profiles"("key");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "ingested_emails_gmail_message_id_key" ON "ingested_emails"("gmail_message_id");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "ingested_emails_received_at_idx" ON "ingested_emails"("received_at");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "job_applications_job_posting_id_key" ON "job_applications"("job_posting_id");

-- AddForeignKey
DO $$
BEGIN
  ALTER TABLE "job_applications" ADD CONSTRAINT "job_applications_job_posting_id_fkey" FOREIGN KEY ("job_posting_id") REFERENCES "job_postings"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;

-- AddForeignKey
DO $$
BEGIN
  ALTER TABLE "job_postings" ADD CONSTRAINT "job_postings_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;

-- AddForeignKey
DO $$
BEGIN
  ALTER TABLE "job_sightings" ADD CONSTRAINT "job_sightings_posting_id_fkey" FOREIGN KEY ("posting_id") REFERENCES "job_postings"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;

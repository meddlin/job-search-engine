-- Tailored resumes (milestone M4): job requirements, tailored drafts, their bullets and exports.
-- Hand-made idempotent: safe to run more than once.

-- Candidate retrieval falls back to pg_trgm word_similarity() (also enabled by the M2 migration).
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- CreateEnum
DO $$
BEGIN
  CREATE TYPE "RequirementKind" AS ENUM ('required', 'preferred', 'responsibility');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;

-- CreateEnum
DO $$
BEGIN
  CREATE TYPE "RequirementWeightSource" AS ENUM ('jd_wording', 'jd_structure', 'inferred');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;

-- CreateEnum
DO $$
BEGIN
  CREATE TYPE "TailoredResumeStatus" AS ENUM ('draft', 'verified', 'approved', 'exported');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;

-- CreateEnum
DO $$
BEGIN
  CREATE TYPE "TailorOperation" AS ENUM ('verbatim', 'reword', 'merge', 'reorder_only');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;

-- CreateEnum
DO $$
BEGIN
  CREATE TYPE "TailoredBulletDecision" AS ENUM ('pending', 'accepted', 'rejected', 'edited');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;

-- CreateEnum
DO $$
BEGIN
  CREATE TYPE "ResumeExportFormat" AS ENUM ('pdf', 'docx');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;

-- CreateTable
CREATE TABLE IF NOT EXISTS "job_requirements" (
    "id" SERIAL NOT NULL,
    "posting_id" INTEGER NOT NULL,
    "kind" "RequirementKind" NOT NULL,
    "text" TEXT NOT NULL,
    "source_span" TEXT NOT NULL,
    "weight_source" "RequirementWeightSource" NOT NULL,
    "skills" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "position" INTEGER NOT NULL DEFAULT 0,
    "extractor" VARCHAR(100) NOT NULL,
    "prompt_version" VARCHAR(50) NOT NULL,
    "created_at" TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "job_requirements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "tailored_resumes" (
    "id" SERIAL NOT NULL,
    "posting_id" INTEGER NOT NULL,
    "application_id" INTEGER,
    "track" "ResumeTrack" NOT NULL,
    "status" "TailoredResumeStatus" NOT NULL DEFAULT 'draft',
    "model" VARCHAR(100) NOT NULL,
    "prompt_version" VARCHAR(50) NOT NULL,
    "selection" JSONB,
    "coverage" JSONB,
    "snapshot" JSONB,
    "approved_at" TIMESTAMP(6),
    "created_at" TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(6) NOT NULL,

    CONSTRAINT "tailored_resumes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "tailored_bullets" (
    "id" SERIAL NOT NULL,
    "tailored_resume_id" INTEGER NOT NULL,
    "role_id" INTEGER NOT NULL,
    "position" INTEGER NOT NULL,
    "text" TEXT NOT NULL,
    "proposed_text" TEXT NOT NULL,
    "source_text" TEXT NOT NULL,
    "source_bullet_ids" INTEGER[],
    "operation" "TailorOperation" NOT NULL,
    "verification" JSONB NOT NULL,
    "user_edited" BOOLEAN NOT NULL DEFAULT false,
    "decision" "TailoredBulletDecision" NOT NULL DEFAULT 'pending',
    "created_at" TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(6) NOT NULL,

    CONSTRAINT "tailored_bullets_pkey" PRIMARY KEY ("id")
);

-- Every tailored bullet cites at least one bank bullet. The app checks this too;
-- the constraint makes an uncited bullet impossible to store at all.
ALTER TABLE "tailored_bullets"
DROP CONSTRAINT IF EXISTS "tailored_bullets_source_bullet_ids_check";

ALTER TABLE "tailored_bullets"
ADD CONSTRAINT "tailored_bullets_source_bullet_ids_check"
CHECK (
  "source_bullet_ids" IS NOT NULL
  AND cardinality("source_bullet_ids") >= 1
  AND array_position("source_bullet_ids", NULL) IS NULL
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "resume_exports" (
    "id" SERIAL NOT NULL,
    "tailored_resume_id" INTEGER NOT NULL,
    "format" "ResumeExportFormat" NOT NULL,
    "renderer" VARCHAR(100) NOT NULL,
    "filename" VARCHAR(255) NOT NULL,
    "sha256" VARCHAR(64) NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "bytes" BYTEA NOT NULL,
    "round_trip_report" JSONB NOT NULL,
    "created_at" TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "resume_exports_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX IF NOT EXISTS "job_requirements_posting_id_idx" ON "job_requirements"("posting_id");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "tailored_resumes_posting_id_idx" ON "tailored_resumes"("posting_id");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "tailored_resumes_application_id_idx" ON "tailored_resumes"("application_id");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "tailored_bullets_tailored_resume_id_idx" ON "tailored_bullets"("tailored_resume_id");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "resume_exports_tailored_resume_id_idx" ON "resume_exports"("tailored_resume_id");

-- AddForeignKey
DO $$
BEGIN
  ALTER TABLE "job_requirements" ADD CONSTRAINT "job_requirements_posting_id_fkey" FOREIGN KEY ("posting_id") REFERENCES "job_postings"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;

-- AddForeignKey
DO $$
BEGIN
  ALTER TABLE "tailored_resumes" ADD CONSTRAINT "tailored_resumes_posting_id_fkey" FOREIGN KEY ("posting_id") REFERENCES "job_postings"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;

-- AddForeignKey
DO $$
BEGIN
  ALTER TABLE "tailored_resumes" ADD CONSTRAINT "tailored_resumes_application_id_fkey" FOREIGN KEY ("application_id") REFERENCES "job_applications"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;

-- AddForeignKey
DO $$
BEGIN
  ALTER TABLE "tailored_bullets" ADD CONSTRAINT "tailored_bullets_tailored_resume_id_fkey" FOREIGN KEY ("tailored_resume_id") REFERENCES "tailored_resumes"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;

-- AddForeignKey
DO $$
BEGIN
  ALTER TABLE "resume_exports" ADD CONSTRAINT "resume_exports_tailored_resume_id_fkey" FOREIGN KEY ("tailored_resume_id") REFERENCES "tailored_resumes"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;

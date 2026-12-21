-- Resume library and experience bank (milestone M2).
-- Hand-made idempotent: safe to run more than once.

-- pg_trgm powers similarity() for clustering near-duplicate bullets.
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- CreateEnum
DO $$
BEGIN
  CREATE TYPE "ResumeDocumentStatus" AS ENUM ('extracted', 'structuring', 'review', 'imported', 'failed');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;

-- CreateEnum
DO $$
BEGIN
  CREATE TYPE "BulletStatus" AS ENUM ('draft', 'approved', 'retired');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;

-- CreateEnum
DO $$
BEGIN
  CREATE TYPE "ResumeTrack" AS ENUM ('swe', 'appsec');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;

-- CreateTable
CREATE TABLE IF NOT EXISTS "resume_documents" (
    "id" SERIAL NOT NULL,
    "filename" VARCHAR(255) NOT NULL,
    "mime_type" VARCHAR(100) NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "bytes" BYTEA NOT NULL,
    "sha256" VARCHAR(64) NOT NULL,
    "extracted_text" TEXT,
    "page_count" INTEGER,
    "extractor" VARCHAR(50),
    "llm_model" VARCHAR(100),
    "prompt_version" VARCHAR(50),
    "draft" JSONB,
    "status" "ResumeDocumentStatus" NOT NULL DEFAULT 'extracted',
    "error_message" TEXT,
    "imported_at" TIMESTAMP(6),
    "created_at" TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(6) NOT NULL,

    CONSTRAINT "resume_documents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "candidate_profiles" (
    "id" SERIAL NOT NULL,
    "name" VARCHAR(255) NOT NULL,
    "email" VARCHAR(255),
    "phone" VARCHAR(50),
    "location" VARCHAR(255),
    "links" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "created_at" TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(6) NOT NULL,

    CONSTRAINT "candidate_profiles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "employers" (
    "id" SERIAL NOT NULL,
    "name" VARCHAR(255) NOT NULL,
    "norm_name" VARCHAR(255) NOT NULL,
    "created_at" TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(6) NOT NULL,

    CONSTRAINT "employers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "roles" (
    "id" SERIAL NOT NULL,
    "employer_id" INTEGER NOT NULL,
    "title" VARCHAR(255) NOT NULL,
    "location" VARCHAR(255),
    "start_date" VARCHAR(7) NOT NULL,
    "end_date" VARCHAR(7),
    "created_at" TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(6) NOT NULL,

    CONSTRAINT "roles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "bullets" (
    "id" SERIAL NOT NULL,
    "role_id" INTEGER NOT NULL,
    "text" TEXT NOT NULL,
    "status" "BulletStatus" NOT NULL DEFAULT 'draft',
    "tracks" "ResumeTrack"[] DEFAULT ARRAY[]::"ResumeTrack"[],
    "metric_note" TEXT,
    "position" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(6) NOT NULL,

    CONSTRAINT "bullets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "bullet_sources" (
    "id" SERIAL NOT NULL,
    "bullet_id" INTEGER NOT NULL,
    "document_id" INTEGER NOT NULL,
    "original_text" TEXT NOT NULL,
    "created_at" TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "bullet_sources_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "skills" (
    "id" SERIAL NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "aliases" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "category" VARCHAR(50),
    "created_at" TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "skills_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "bullet_skills" (
    "bullet_id" INTEGER NOT NULL,
    "skill_id" INTEGER NOT NULL,
    "origin" VARCHAR(20) NOT NULL DEFAULT 'alias',
    "created_at" TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "bullet_skills_pkey" PRIMARY KEY ("bullet_id","skill_id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "education" (
    "id" SERIAL NOT NULL,
    "institution" VARCHAR(255) NOT NULL,
    "study_type" VARCHAR(255),
    "area" VARCHAR(255),
    "start_date" VARCHAR(7),
    "end_date" VARCHAR(7),
    "created_at" TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(6) NOT NULL,

    CONSTRAINT "education_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "certifications" (
    "id" SERIAL NOT NULL,
    "name" VARCHAR(255) NOT NULL,
    "issuer" VARCHAR(255),
    "date" VARCHAR(7),
    "created_at" TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(6) NOT NULL,

    CONSTRAINT "certifications_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "resume_documents_sha256_key" ON "resume_documents"("sha256");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "employers_norm_name_key" ON "employers"("norm_name");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "roles_employer_id_idx" ON "roles"("employer_id");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "bullets_role_id_idx" ON "bullets"("role_id");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "bullets_status_idx" ON "bullets"("status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "bullet_sources_bullet_id_idx" ON "bullet_sources"("bullet_id");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "bullet_sources_document_id_idx" ON "bullet_sources"("document_id");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "skills_name_key" ON "skills"("name");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "bullet_skills_skill_id_idx" ON "bullet_skills"("skill_id");

-- AddForeignKey
DO $$
BEGIN
  ALTER TABLE "roles" ADD CONSTRAINT "roles_employer_id_fkey" FOREIGN KEY ("employer_id") REFERENCES "employers"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;

-- AddForeignKey
DO $$
BEGIN
  ALTER TABLE "bullets" ADD CONSTRAINT "bullets_role_id_fkey" FOREIGN KEY ("role_id") REFERENCES "roles"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;

-- AddForeignKey
DO $$
BEGIN
  ALTER TABLE "bullet_sources" ADD CONSTRAINT "bullet_sources_bullet_id_fkey" FOREIGN KEY ("bullet_id") REFERENCES "bullets"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;

-- AddForeignKey
DO $$
BEGIN
  ALTER TABLE "bullet_sources" ADD CONSTRAINT "bullet_sources_document_id_fkey" FOREIGN KEY ("document_id") REFERENCES "resume_documents"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;

-- AddForeignKey
DO $$
BEGIN
  ALTER TABLE "bullet_skills" ADD CONSTRAINT "bullet_skills_bullet_id_fkey" FOREIGN KEY ("bullet_id") REFERENCES "bullets"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;

-- AddForeignKey
DO $$
BEGIN
  ALTER TABLE "bullet_skills" ADD CONSTRAINT "bullet_skills_skill_id_fkey" FOREIGN KEY ("skill_id") REFERENCES "skills"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;

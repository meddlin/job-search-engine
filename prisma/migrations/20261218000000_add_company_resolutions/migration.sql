-- CreateTable
CREATE TABLE IF NOT EXISTS "company_resolutions" (
    "id" SERIAL NOT NULL,
    "norm_company" VARCHAR(255) NOT NULL,
    "display_name" VARCHAR(255) NOT NULL,
    "status" VARCHAR(20) NOT NULL,
    "ats_vendor" VARCHAR(30),
    "ats_slug" VARCHAR(255),
    "company_id" INTEGER,
    "alert_count" INTEGER NOT NULL DEFAULT 0,
    "tried" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "detail" TEXT,
    "checked_at" TIMESTAMP(6) NOT NULL,
    "created_at" TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(6) NOT NULL,

    CONSTRAINT "company_resolutions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "company_resolutions_norm_company_key" ON "company_resolutions"("norm_company");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "company_resolutions_status_idx" ON "company_resolutions"("status");

-- AddForeignKey
DO $$
BEGIN
  ALTER TABLE "company_resolutions" ADD CONSTRAINT "company_resolutions_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;

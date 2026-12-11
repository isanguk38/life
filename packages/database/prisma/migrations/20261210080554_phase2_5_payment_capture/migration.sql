-- CreateEnum
CREATE TYPE "ReviewStatus" AS ENUM ('CONFIRMED', 'PENDING');

-- CreateEnum
CREATE TYPE "CaptureStatus" AS ENUM ('CREATED', 'NO_AMOUNT', 'IGNORED', 'DISMISSED');

-- AlterTable
ALTER TABLE "transactions" ADD COLUMN     "merchant" VARCHAR(60),
ADD COLUMN     "review_status" "ReviewStatus" NOT NULL DEFAULT 'CONFIRMED';

-- CreateTable
CREATE TABLE "capture_enrollments" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "code_hash" CHAR(64) NOT NULL,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "used_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "capture_enrollments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "capture_devices" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "name" VARCHAR(60) NOT NULL,
    "token_hash" CHAR(64) NOT NULL,
    "last_seen_at" TIMESTAMPTZ(3),
    "revoked_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "capture_devices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payment_captures" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "device_id" UUID,
    "dedup_key" VARCHAR(128) NOT NULL,
    "package_name" VARCHAR(200) NOT NULL,
    "app_name" VARCHAR(60) NOT NULL,
    "title" VARCHAR(200),
    "text" VARCHAR(1000) NOT NULL,
    "posted_at" TIMESTAMPTZ(3) NOT NULL,
    "status" "CaptureStatus" NOT NULL,
    "amount" BIGINT,
    "kind" "TransactionKind",
    "is_cancel" BOOLEAN NOT NULL DEFAULT false,
    "transaction_id" UUID,
    "possible_duplicate_of_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payment_captures_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "merchant_categories" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "merchant" VARCHAR(60) NOT NULL,
    "category_id" UUID NOT NULL,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "merchant_categories_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "capture_enrollments_code_hash_key" ON "capture_enrollments"("code_hash");

-- CreateIndex
CREATE INDEX "capture_enrollments_workspace_id_idx" ON "capture_enrollments"("workspace_id");

-- CreateIndex
CREATE UNIQUE INDEX "capture_devices_token_hash_key" ON "capture_devices"("token_hash");

-- CreateIndex
CREATE INDEX "capture_devices_workspace_id_idx" ON "capture_devices"("workspace_id");

-- CreateIndex
CREATE UNIQUE INDEX "payment_captures_transaction_id_key" ON "payment_captures"("transaction_id");

-- CreateIndex
CREATE INDEX "payment_captures_workspace_id_created_at_idx" ON "payment_captures"("workspace_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "payment_captures_workspace_id_amount_posted_at_idx" ON "payment_captures"("workspace_id", "amount", "posted_at");

-- CreateIndex
CREATE UNIQUE INDEX "payment_captures_workspace_id_dedup_key_key" ON "payment_captures"("workspace_id", "dedup_key");

-- CreateIndex
CREATE UNIQUE INDEX "merchant_categories_workspace_id_merchant_key" ON "merchant_categories"("workspace_id", "merchant");

-- CreateIndex
CREATE INDEX "transactions_workspace_id_review_status_idx" ON "transactions"("workspace_id", "review_status");

-- AddForeignKey
ALTER TABLE "capture_enrollments" ADD CONSTRAINT "capture_enrollments_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "capture_enrollments" ADD CONSTRAINT "capture_enrollments_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "capture_devices" ADD CONSTRAINT "capture_devices_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "capture_devices" ADD CONSTRAINT "capture_devices_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_captures" ADD CONSTRAINT "payment_captures_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_captures" ADD CONSTRAINT "payment_captures_device_id_fkey" FOREIGN KEY ("device_id") REFERENCES "capture_devices"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "merchant_categories" ADD CONSTRAINT "merchant_categories_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "merchant_categories" ADD CONSTRAINT "merchant_categories_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "transaction_categories"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Phase 2.5 도메인 제약
ALTER TABLE "payment_captures" ADD CONSTRAINT "payment_captures_amount_positive" CHECK ("amount" IS NULL OR "amount" > 0);
ALTER TABLE "payment_captures" ADD CONSTRAINT "payment_captures_created_has_amount" CHECK ("status" <> 'CREATED' OR ("amount" IS NOT NULL AND "kind" IS NOT NULL));

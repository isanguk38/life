-- CreateEnum
CREATE TYPE "CategorySource" AS ENUM ('MANUAL', 'MEMORY', 'DICTIONARY', 'MODEL');

-- AlterTable
ALTER TABLE "transactions" ADD COLUMN     "category_confidence" SMALLINT,
ADD COLUMN     "category_source" "CategorySource";

-- 확신도는 0~100 정수(%)
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_category_confidence_range"
  CHECK ("category_confidence" IS NULL OR "category_confidence" BETWEEN 0 AND 100);

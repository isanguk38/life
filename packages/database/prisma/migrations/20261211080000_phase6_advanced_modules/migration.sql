-- CreateEnum
CREATE TYPE "HealthMetric" AS ENUM ('WEIGHT', 'BODY_FAT', 'SLEEP', 'WATER', 'STEPS', 'WORKOUT');

-- CreateEnum
CREATE TYPE "VehicleFuel" AS ENUM ('GASOLINE', 'DIESEL', 'LPG', 'ELECTRIC', 'HYBRID', 'OTHER');

-- CreateEnum
CREATE TYPE "VehicleLogKind" AS ENUM ('FUEL', 'SERVICE', 'OTHER');

-- CreateEnum
CREATE TYPE "DocumentCategory" AS ENUM ('WARRANTY', 'RECEIPT', 'CONTRACT', 'INSURANCE', 'ID', 'CERTIFICATE', 'MANUAL', 'OTHER');

-- AlterTable
ALTER TABLE "files" ADD COLUMN     "encrypted" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "health_records" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "metric" "HealthMetric" NOT NULL,
    "value" INTEGER NOT NULL,
    "recorded_on" DATE NOT NULL,
    "activity" VARCHAR(40),
    "note" VARCHAR(200),
    "shared" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "health_records_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vehicles" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "name" VARCHAR(40) NOT NULL,
    "plate" VARCHAR(20),
    "fuel" "VehicleFuel" NOT NULL DEFAULT 'GASOLINE',
    "odometer" INTEGER NOT NULL DEFAULT 0,
    "inspection_due_on" DATE,
    "insurance_due_on" DATE,
    "archived_at" TIMESTAMPTZ(3),
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "vehicles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vehicle_logs" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "vehicle_id" UUID NOT NULL,
    "kind" "VehicleLogKind" NOT NULL,
    "logged_on" DATE NOT NULL,
    "odometer" INTEGER,
    "cost" BIGINT,
    "currency" CHAR(3),
    "fuel_amount" INTEGER,
    "full_tank" BOOLEAN NOT NULL DEFAULT true,
    "note" VARCHAR(200),
    "transaction_id" UUID,
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "vehicle_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "documents" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "title" VARCHAR(80) NOT NULL,
    "category" "DocumentCategory" NOT NULL DEFAULT 'OTHER',
    "expires_on" DATE,
    "notes" VARCHAR(500),
    "current_version" INTEGER NOT NULL DEFAULT 0,
    "archived_at" TIMESTAMPTZ(3),
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "documents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "document_versions" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "document_id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "file_id" UUID NOT NULL,
    "uploaded_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "document_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "space_layouts" (
    "space_id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "width" INTEGER NOT NULL,
    "height" INTEGER NOT NULL,
    "shapes" JSONB NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "updated_by_id" UUID,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "space_layouts_pkey" PRIMARY KEY ("space_id")
);

-- CreateTable
CREATE TABLE "custom_modules" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "name" VARCHAR(40) NOT NULL,
    "description" VARCHAR(200),
    "icon" VARCHAR(40) NOT NULL DEFAULT 'blocks',
    "fields" JSONB NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "template_id" UUID,
    "archived_at" TIMESTAMPTZ(3),
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "custom_modules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "custom_records" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "module_id" UUID NOT NULL,
    "data" JSONB NOT NULL,
    "created_by_id" UUID,
    "updated_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "custom_records_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "module_templates" (
    "id" UUID NOT NULL,
    "author_id" UUID,
    "source_module_id" UUID,
    "name" VARCHAR(40) NOT NULL,
    "description" VARCHAR(300),
    "icon" VARCHAR(40) NOT NULL,
    "fields" JSONB NOT NULL,
    "published" BOOLEAN NOT NULL DEFAULT true,
    "install_count" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "module_templates_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "health_records_workspace_id_user_id_metric_recorded_on_idx" ON "health_records"("workspace_id", "user_id", "metric", "recorded_on");

-- CreateIndex
CREATE UNIQUE INDEX "vehicles_workspace_id_name_key" ON "vehicles"("workspace_id", "name");

-- CreateIndex
CREATE INDEX "vehicle_logs_vehicle_id_logged_on_idx" ON "vehicle_logs"("vehicle_id", "logged_on");

-- CreateIndex
CREATE INDEX "documents_workspace_id_expires_on_idx" ON "documents"("workspace_id", "expires_on");

-- CreateIndex
CREATE UNIQUE INDEX "document_versions_file_id_key" ON "document_versions"("file_id");

-- CreateIndex
CREATE UNIQUE INDEX "document_versions_document_id_version_key" ON "document_versions"("document_id", "version");

-- CreateIndex
CREATE INDEX "space_layouts_workspace_id_idx" ON "space_layouts"("workspace_id");

-- CreateIndex
CREATE UNIQUE INDEX "custom_modules_workspace_id_name_key" ON "custom_modules"("workspace_id", "name");

-- CreateIndex
CREATE INDEX "custom_records_module_id_created_at_idx" ON "custom_records"("module_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "module_templates_published_updated_at_idx" ON "module_templates"("published", "updated_at" DESC);

-- AddForeignKey
ALTER TABLE "health_records" ADD CONSTRAINT "health_records_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "health_records" ADD CONSTRAINT "health_records_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vehicles" ADD CONSTRAINT "vehicles_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vehicle_logs" ADD CONSTRAINT "vehicle_logs_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vehicle_logs" ADD CONSTRAINT "vehicle_logs_vehicle_id_fkey" FOREIGN KEY ("vehicle_id") REFERENCES "vehicles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "documents" ADD CONSTRAINT "documents_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "document_versions" ADD CONSTRAINT "document_versions_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "document_versions" ADD CONSTRAINT "document_versions_document_id_fkey" FOREIGN KEY ("document_id") REFERENCES "documents"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "document_versions" ADD CONSTRAINT "document_versions_file_id_fkey" FOREIGN KEY ("file_id") REFERENCES "files"("id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "space_layouts" ADD CONSTRAINT "space_layouts_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "space_layouts" ADD CONSTRAINT "space_layouts_space_id_fkey" FOREIGN KEY ("space_id") REFERENCES "spaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "custom_modules" ADD CONSTRAINT "custom_modules_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "custom_modules" ADD CONSTRAINT "custom_modules_template_id_fkey" FOREIGN KEY ("template_id") REFERENCES "module_templates"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "custom_records" ADD CONSTRAINT "custom_records_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "custom_records" ADD CONSTRAINT "custom_records_module_id_fkey" FOREIGN KEY ("module_id") REFERENCES "custom_modules"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "module_templates" ADD CONSTRAINT "module_templates_author_id_fkey" FOREIGN KEY ("author_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "module_templates" ADD CONSTRAINT "module_templates_source_module_id_fkey" FOREIGN KEY ("source_module_id") REFERENCES "custom_modules"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- 값 범위 (계약과 같은 규칙을 DB에서도 보장)
ALTER TABLE "health_records" ADD CONSTRAINT "health_records_value_check" CHECK ("value" > 0 AND "value" <= 400000);
ALTER TABLE "vehicles" ADD CONSTRAINT "vehicles_odometer_check" CHECK ("odometer" >= 0);
ALTER TABLE "vehicle_logs" ADD CONSTRAINT "vehicle_logs_values_check" CHECK (
  ("odometer" IS NULL OR "odometer" >= 0)
  AND ("cost" IS NULL OR "cost" > 0)
  AND ("fuel_amount" IS NULL OR "fuel_amount" > 0)
  AND (("cost" IS NULL) = ("currency" IS NULL))
);
ALTER TABLE "documents" ADD CONSTRAINT "documents_current_version_check" CHECK ("current_version" >= 0);
ALTER TABLE "document_versions" ADD CONSTRAINT "document_versions_version_check" CHECK ("version" >= 1);
ALTER TABLE "space_layouts" ADD CONSTRAINT "space_layouts_size_check" CHECK ("width" BETWEEN 100 AND 5000 AND "height" BETWEEN 100 AND 5000 AND "version" >= 1);
ALTER TABLE "space_layouts" ADD CONSTRAINT "space_layouts_shapes_check" CHECK (jsonb_typeof("shapes") = 'array');
ALTER TABLE "custom_modules" ADD CONSTRAINT "custom_modules_fields_check" CHECK (jsonb_typeof("fields") = 'array' AND "version" >= 1);
ALTER TABLE "custom_records" ADD CONSTRAINT "custom_records_data_check" CHECK (jsonb_typeof("data") = 'object');
ALTER TABLE "module_templates" ADD CONSTRAINT "module_templates_install_count_check" CHECK ("install_count" >= 0);

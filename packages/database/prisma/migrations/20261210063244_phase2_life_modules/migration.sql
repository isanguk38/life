-- CreateEnum
CREATE TYPE "FinanceAccountType" AS ENUM ('CASH', 'BANK', 'CARD', 'OTHER');

-- CreateEnum
CREATE TYPE "TransactionKind" AS ENUM ('INCOME', 'EXPENSE');

-- CreateEnum
CREATE TYPE "SpaceKind" AS ENUM ('HOME', 'ROOM', 'FURNITURE', 'CONTAINER', 'OTHER');

-- CreateEnum
CREATE TYPE "ItemKind" AS ENUM ('ASSET', 'CONSUMABLE', 'FOOD');

-- CreateEnum
CREATE TYPE "MovementReason" AS ENUM ('STOCK_IN', 'CONSUME', 'DISCARD', 'ADJUST', 'PURCHASE', 'PURCHASE_REVERT');

-- CreateEnum
CREATE TYPE "FoodStorage" AS ENUM ('FRIDGE', 'FREEZER', 'PANTRY');

-- CreateEnum
CREATE TYPE "FoodBatchStatus" AS ENUM ('ACTIVE', 'CONSUMED', 'DISCARDED');

-- CreateEnum
CREATE TYPE "ShoppingStatus" AS ENUM ('OPEN', 'PURCHASED');

-- CreateTable
CREATE TABLE "financial_accounts" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "name" VARCHAR(40) NOT NULL,
    "type" "FinanceAccountType" NOT NULL,
    "currency" CHAR(3) NOT NULL,
    "opening_balance" BIGINT NOT NULL DEFAULT 0,
    "archived_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "financial_accounts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "transaction_categories" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "kind" "TransactionKind" NOT NULL,
    "name" VARCHAR(30) NOT NULL,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "transaction_categories_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "transactions" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "kind" "TransactionKind" NOT NULL,
    "amount" BIGINT NOT NULL,
    "currency" CHAR(3) NOT NULL,
    "occurred_on" DATE NOT NULL,
    "account_id" UUID,
    "category_id" UUID,
    "memo" VARCHAR(200),
    "source_type" VARCHAR(32),
    "source_id" UUID,
    "voided_at" TIMESTAMPTZ(3),
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "transactions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "budgets" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "category_id" UUID NOT NULL,
    "amount" BIGINT NOT NULL,
    "currency" CHAR(3) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "budgets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "spaces" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "parent_id" UUID,
    "name" VARCHAR(40) NOT NULL,
    "kind" "SpaceKind" NOT NULL DEFAULT 'OTHER',
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "spaces_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "items" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "name" VARCHAR(60) NOT NULL,
    "kind" "ItemKind" NOT NULL,
    "category" VARCHAR(30),
    "space_id" UUID,
    "quantity" INTEGER NOT NULL DEFAULT 0,
    "unit" VARCHAR(10) NOT NULL DEFAULT '개',
    "min_quantity" INTEGER,
    "purchased_on" DATE,
    "purchase_price" BIGINT,
    "currency" CHAR(3),
    "warranty_until" DATE,
    "memo" VARCHAR(500),
    "image_file_id" UUID,
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "inventory_movements" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "item_id" UUID NOT NULL,
    "delta" INTEGER NOT NULL,
    "quantity_after" INTEGER NOT NULL,
    "reason" "MovementReason" NOT NULL,
    "note" VARCHAR(200),
    "source_type" VARCHAR(32),
    "source_id" UUID,
    "actor_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "inventory_movements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "food_batches" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "item_id" UUID NOT NULL,
    "initial_quantity" INTEGER NOT NULL,
    "quantity" INTEGER NOT NULL,
    "discarded_quantity" INTEGER NOT NULL DEFAULT 0,
    "storage" "FoodStorage" NOT NULL,
    "expires_on" DATE,
    "opened_on" DATE,
    "status" "FoodBatchStatus" NOT NULL DEFAULT 'ACTIVE',
    "source_type" VARCHAR(32),
    "source_id" UUID,
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "food_batches_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "shopping_items" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "name" VARCHAR(60) NOT NULL,
    "quantity" INTEGER NOT NULL DEFAULT 1,
    "unit" VARCHAR(10) NOT NULL DEFAULT '개',
    "item_id" UUID,
    "note" VARCHAR(200),
    "status" "ShoppingStatus" NOT NULL DEFAULT 'OPEN',
    "purchased_at" TIMESTAMPTZ(3),
    "purchased_by_id" UUID,
    "purchase_amount" BIGINT,
    "currency" CHAR(3),
    "transaction_id" UUID,
    "food_batch_id" UUID,
    "stocked_quantity" INTEGER,
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "shopping_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "files" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "storage_key" VARCHAR(200) NOT NULL,
    "original_name" VARCHAR(200) NOT NULL,
    "mime_type" VARCHAR(100) NOT NULL,
    "size" INTEGER NOT NULL,
    "purpose" VARCHAR(32) NOT NULL,
    "uploaded_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "files_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "financial_accounts_workspace_id_name_key" ON "financial_accounts"("workspace_id", "name");

-- CreateIndex
CREATE UNIQUE INDEX "transaction_categories_workspace_id_kind_name_key" ON "transaction_categories"("workspace_id", "kind", "name");

-- CreateIndex
CREATE INDEX "transactions_workspace_id_occurred_on_idx" ON "transactions"("workspace_id", "occurred_on" DESC);

-- CreateIndex
CREATE INDEX "transactions_workspace_id_source_type_source_id_idx" ON "transactions"("workspace_id", "source_type", "source_id");

-- CreateIndex
CREATE UNIQUE INDEX "budgets_category_id_key" ON "budgets"("category_id");

-- CreateIndex
CREATE INDEX "budgets_workspace_id_idx" ON "budgets"("workspace_id");

-- CreateIndex
CREATE INDEX "spaces_workspace_id_parent_id_idx" ON "spaces"("workspace_id", "parent_id");

-- CreateIndex
CREATE INDEX "items_workspace_id_name_idx" ON "items"("workspace_id", "name");

-- CreateIndex
CREATE INDEX "items_workspace_id_space_id_idx" ON "items"("workspace_id", "space_id");

-- CreateIndex
CREATE INDEX "inventory_movements_item_id_created_at_idx" ON "inventory_movements"("item_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "inventory_movements_workspace_id_created_at_idx" ON "inventory_movements"("workspace_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "food_batches_workspace_id_status_expires_on_idx" ON "food_batches"("workspace_id", "status", "expires_on");

-- CreateIndex
CREATE INDEX "food_batches_item_id_idx" ON "food_batches"("item_id");

-- CreateIndex
CREATE INDEX "shopping_items_workspace_id_status_created_at_idx" ON "shopping_items"("workspace_id", "status", "created_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "files_storage_key_key" ON "files"("storage_key");

-- CreateIndex
CREATE INDEX "files_workspace_id_idx" ON "files"("workspace_id");

-- AddForeignKey
ALTER TABLE "financial_accounts" ADD CONSTRAINT "financial_accounts_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transaction_categories" ADD CONSTRAINT "transaction_categories_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "financial_accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "transaction_categories"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "budgets" ADD CONSTRAINT "budgets_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "budgets" ADD CONSTRAINT "budgets_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "transaction_categories"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "spaces" ADD CONSTRAINT "spaces_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "spaces" ADD CONSTRAINT "spaces_parent_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "spaces"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "items" ADD CONSTRAINT "items_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "items" ADD CONSTRAINT "items_space_id_fkey" FOREIGN KEY ("space_id") REFERENCES "spaces"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "items" ADD CONSTRAINT "items_image_file_id_fkey" FOREIGN KEY ("image_file_id") REFERENCES "files"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_movements" ADD CONSTRAINT "inventory_movements_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_movements" ADD CONSTRAINT "inventory_movements_item_id_fkey" FOREIGN KEY ("item_id") REFERENCES "items"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "food_batches" ADD CONSTRAINT "food_batches_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "food_batches" ADD CONSTRAINT "food_batches_item_id_fkey" FOREIGN KEY ("item_id") REFERENCES "items"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shopping_items" ADD CONSTRAINT "shopping_items_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shopping_items" ADD CONSTRAINT "shopping_items_item_id_fkey" FOREIGN KEY ("item_id") REFERENCES "items"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "files" ADD CONSTRAINT "files_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- 불변식 최후 방어선 (애플리케이션 검증과 별개로 DB가 보장)
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_amount_positive" CHECK ("amount" > 0);
ALTER TABLE "budgets" ADD CONSTRAINT "budgets_amount_positive" CHECK ("amount" > 0);
ALTER TABLE "items" ADD CONSTRAINT "items_quantity_non_negative" CHECK ("quantity" >= 0);
ALTER TABLE "items" ADD CONSTRAINT "items_min_quantity_non_negative" CHECK ("min_quantity" IS NULL OR "min_quantity" >= 0);
ALTER TABLE "inventory_movements" ADD CONSTRAINT "inventory_movements_delta_non_zero" CHECK ("delta" <> 0);
ALTER TABLE "inventory_movements" ADD CONSTRAINT "inventory_movements_quantity_after_non_negative" CHECK ("quantity_after" >= 0);
ALTER TABLE "food_batches" ADD CONSTRAINT "food_batches_quantity_range" CHECK ("quantity" >= 0 AND "quantity" <= "initial_quantity" AND "discarded_quantity" >= 0);
ALTER TABLE "shopping_items" ADD CONSTRAINT "shopping_items_quantity_positive" CHECK ("quantity" > 0);
ALTER TABLE "spaces" ADD CONSTRAINT "spaces_not_self_parent" CHECK ("parent_id" IS NULL OR "parent_id" <> "id");

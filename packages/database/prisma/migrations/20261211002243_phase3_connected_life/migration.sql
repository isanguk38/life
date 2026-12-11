-- CreateEnum
CREATE TYPE "OutboxStatus" AS ENUM ('PENDING', 'PROCESSING', 'PROCESSED', 'DEAD');

-- CreateEnum
CREATE TYPE "TaskStatus" AS ENUM ('OPEN', 'DONE');

-- CreateEnum
CREATE TYPE "TaskPriority" AS ENUM ('LOW', 'NORMAL', 'HIGH');

-- CreateEnum
CREATE TYPE "Recurrence" AS ENUM ('NONE', 'DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY');

-- CreateEnum
CREATE TYPE "IntervalUnit" AS ENUM ('DAY', 'WEEK', 'MONTH', 'YEAR');

-- CreateEnum
CREATE TYPE "MaintenanceBasis" AS ENUM ('COMPLETION', 'FIXED');

-- CreateEnum
CREATE TYPE "BillingCycle" AS ENUM ('MONTHLY', 'YEARLY');

-- CreateEnum
CREATE TYPE "SubscriptionStatus" AS ENUM ('ACTIVE', 'PAUSED', 'CANCELLED');

-- CreateTable
CREATE TABLE "outbox_events" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "type" VARCHAR(64) NOT NULL,
    "schema_version" INTEGER NOT NULL DEFAULT 1,
    "aggregate_type" VARCHAR(32) NOT NULL,
    "aggregate_id" UUID NOT NULL,
    "actor_type" VARCHAR(16) NOT NULL,
    "actor_id" UUID,
    "correlation_id" UUID NOT NULL,
    "causation_id" UUID,
    "payload" JSONB NOT NULL,
    "status" "OutboxStatus" NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "next_attempt_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "locked_at" TIMESTAMPTZ(3),
    "last_error" VARCHAR(1000),
    "occurred_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "processed_at" TIMESTAMPTZ(3),

    CONSTRAINT "outbox_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "processed_events" (
    "consumer" VARCHAR(64) NOT NULL,
    "event_id" UUID NOT NULL,
    "processed_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "processed_events_pkey" PRIMARY KEY ("consumer","event_id")
);

-- CreateTable
CREATE TABLE "entity_links" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "source_type" VARCHAR(32) NOT NULL,
    "source_id" UUID NOT NULL,
    "target_type" VARCHAR(32) NOT NULL,
    "target_id" UUID NOT NULL,
    "relation" VARCHAR(32) NOT NULL,
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "entity_links_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tasks" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "title" VARCHAR(120) NOT NULL,
    "notes" VARCHAR(1000),
    "due_on" DATE,
    "priority" "TaskPriority" NOT NULL DEFAULT 'NORMAL',
    "assignee_id" UUID,
    "status" "TaskStatus" NOT NULL DEFAULT 'OPEN',
    "recurrence" "Recurrence" NOT NULL DEFAULT 'NONE',
    "completed_at" TIMESTAMPTZ(3),
    "completed_by_id" UUID,
    "previous_id" UUID,
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "tasks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "calendar_events" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "title" VARCHAR(120) NOT NULL,
    "notes" VARCHAR(1000),
    "location" VARCHAR(120),
    "starts_on" DATE NOT NULL,
    "ends_on" DATE NOT NULL,
    "start_time" CHAR(5),
    "end_time" CHAR(5),
    "recurrence" "Recurrence" NOT NULL DEFAULT 'NONE',
    "recurrence_until" DATE,
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "calendar_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "maintenance_rules" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "name" VARCHAR(80) NOT NULL,
    "notes" VARCHAR(1000),
    "interval_unit" "IntervalUnit" NOT NULL,
    "interval_count" INTEGER NOT NULL,
    "basis" "MaintenanceBasis" NOT NULL DEFAULT 'COMPLETION',
    "next_due_on" DATE NOT NULL,
    "last_done_on" DATE,
    "assignee_id" UUID,
    "archived_at" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "maintenance_rules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "maintenance_histories" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "rule_id" UUID NOT NULL,
    "done_on" DATE NOT NULL,
    "note" VARCHAR(200),
    "cost" BIGINT,
    "currency" CHAR(3),
    "transaction_id" UUID,
    "done_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "maintenance_histories_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "subscriptions" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "name" VARCHAR(60) NOT NULL,
    "merchant" VARCHAR(60),
    "amount" BIGINT NOT NULL,
    "currency" CHAR(3) NOT NULL,
    "cycle" "BillingCycle" NOT NULL DEFAULT 'MONTHLY',
    "billing_day" INTEGER NOT NULL,
    "billing_month" INTEGER,
    "category_id" UUID,
    "status" "SubscriptionStatus" NOT NULL DEFAULT 'ACTIVE',
    "memo" VARCHAR(200),
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "subscriptions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "subscription_payments" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "subscription_id" UUID NOT NULL,
    "transaction_id" UUID NOT NULL,
    "paid_on" DATE NOT NULL,
    "amount" BIGINT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "subscription_payments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "outbox_events_status_next_attempt_at_idx" ON "outbox_events"("status", "next_attempt_at");

-- CreateIndex
CREATE INDEX "outbox_events_workspace_id_occurred_at_idx" ON "outbox_events"("workspace_id", "occurred_at" DESC);

-- CreateIndex
CREATE INDEX "entity_links_workspace_id_source_type_source_id_idx" ON "entity_links"("workspace_id", "source_type", "source_id");

-- CreateIndex
CREATE INDEX "entity_links_workspace_id_target_type_target_id_idx" ON "entity_links"("workspace_id", "target_type", "target_id");

-- CreateIndex
CREATE UNIQUE INDEX "entity_links_workspace_id_source_type_source_id_relation_ta_key" ON "entity_links"("workspace_id", "source_type", "source_id", "relation", "target_type", "target_id");

-- CreateIndex
CREATE UNIQUE INDEX "tasks_previous_id_key" ON "tasks"("previous_id");

-- CreateIndex
CREATE INDEX "tasks_workspace_id_status_due_on_idx" ON "tasks"("workspace_id", "status", "due_on");

-- CreateIndex
CREATE INDEX "calendar_events_workspace_id_starts_on_idx" ON "calendar_events"("workspace_id", "starts_on");

-- CreateIndex
CREATE INDEX "maintenance_rules_workspace_id_next_due_on_idx" ON "maintenance_rules"("workspace_id", "next_due_on");

-- CreateIndex
CREATE UNIQUE INDEX "maintenance_rules_workspace_id_name_key" ON "maintenance_rules"("workspace_id", "name");

-- CreateIndex
CREATE INDEX "maintenance_histories_rule_id_done_on_idx" ON "maintenance_histories"("rule_id", "done_on" DESC);

-- CreateIndex
CREATE INDEX "subscriptions_workspace_id_status_idx" ON "subscriptions"("workspace_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "subscriptions_workspace_id_name_key" ON "subscriptions"("workspace_id", "name");

-- CreateIndex
CREATE UNIQUE INDEX "subscription_payments_transaction_id_key" ON "subscription_payments"("transaction_id");

-- CreateIndex
CREATE INDEX "subscription_payments_subscription_id_paid_on_idx" ON "subscription_payments"("subscription_id", "paid_on" DESC);

-- AddForeignKey
ALTER TABLE "outbox_events" ADD CONSTRAINT "outbox_events_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "entity_links" ADD CONSTRAINT "entity_links_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "calendar_events" ADD CONSTRAINT "calendar_events_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "maintenance_rules" ADD CONSTRAINT "maintenance_rules_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "maintenance_histories" ADD CONSTRAINT "maintenance_histories_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "maintenance_histories" ADD CONSTRAINT "maintenance_histories_rule_id_fkey" FOREIGN KEY ("rule_id") REFERENCES "maintenance_rules"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "transaction_categories"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "subscription_payments" ADD CONSTRAINT "subscription_payments_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "subscription_payments" ADD CONSTRAINT "subscription_payments_subscription_id_fkey" FOREIGN KEY ("subscription_id") REFERENCES "subscriptions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Phase 3 도메인 제약
ALTER TABLE "maintenance_rules" ADD CONSTRAINT "maintenance_rules_interval_positive" CHECK ("interval_count" BETWEEN 1 AND 365);
ALTER TABLE "maintenance_histories" ADD CONSTRAINT "maintenance_histories_cost_positive" CHECK ("cost" IS NULL OR "cost" > 0);
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_amount_positive" CHECK ("amount" > 0);
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_billing_day_range" CHECK ("billing_day" BETWEEN 1 AND 31);
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_billing_month_range" CHECK (
  ("cycle" = 'MONTHLY' AND "billing_month" IS NULL) OR ("cycle" = 'YEARLY' AND "billing_month" BETWEEN 1 AND 12)
);
ALTER TABLE "subscription_payments" ADD CONSTRAINT "subscription_payments_amount_positive" CHECK ("amount" > 0);
ALTER TABLE "calendar_events" ADD CONSTRAINT "calendar_events_range" CHECK ("ends_on" >= "starts_on");
ALTER TABLE "calendar_events" ADD CONSTRAINT "calendar_events_time_format" CHECK (
  ("start_time" IS NULL OR "start_time" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$') AND ("end_time" IS NULL OR "end_time" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$')
);
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_done_has_completed_at" CHECK (("status" = 'DONE') = ("completed_at" IS NOT NULL));
ALTER TABLE "outbox_events" ADD CONSTRAINT "outbox_events_attempts_nonnegative" CHECK ("attempts" >= 0);

-- CreateEnum
CREATE TYPE "AutomationTriggerType" AS ENUM ('EVENT', 'SCHEDULE', 'MANUAL');

-- CreateEnum
CREATE TYPE "AutomationRunStatus" AS ENUM ('PENDING', 'RUNNING', 'SUCCEEDED', 'FAILED', 'SKIPPED');

-- CreateEnum
CREATE TYPE "AutomationStepStatus" AS ENUM ('PENDING', 'SUCCEEDED', 'FAILED');

-- CreateTable
CREATE TABLE "automation_rules" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "name" VARCHAR(60) NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "trigger_type" "AutomationTriggerType" NOT NULL,
    "trigger_event" VARCHAR(64),
    "definition" JSONB NOT NULL,
    "next_run_at" TIMESTAMPTZ(3),
    "owner_id" UUID,
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "automation_rules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "automation_runs" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "rule_id" UUID NOT NULL,
    "rule_name" VARCHAR(60) NOT NULL,
    "trigger_type" "AutomationTriggerType" NOT NULL,
    "trigger_key" VARCHAR(120) NOT NULL,
    "event_id" UUID,
    "correlation_id" UUID,
    "context" JSONB NOT NULL,
    "status" "AutomationRunStatus" NOT NULL DEFAULT 'PENDING',
    "skip_reason" VARCHAR(32),
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "next_attempt_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "locked_at" TIMESTAMPTZ(3),
    "last_error" VARCHAR(1000),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finished_at" TIMESTAMPTZ(3),

    CONSTRAINT "automation_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "automation_run_steps" (
    "id" UUID NOT NULL,
    "run_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "action_type" VARCHAR(40) NOT NULL,
    "params" JSONB NOT NULL,
    "status" "AutomationStepStatus" NOT NULL DEFAULT 'PENDING',
    "result" JSONB,
    "error" VARCHAR(1000),
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "finished_at" TIMESTAMPTZ(3),

    CONSTRAINT "automation_run_steps_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notifications" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "title" VARCHAR(120) NOT NULL,
    "body" VARCHAR(500),
    "link" VARCHAR(300),
    "source_type" VARCHAR(32),
    "source_id" UUID,
    "dedupe_key" VARCHAR(80),
    "read_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notifications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "scheduler_runs" (
    "job" VARCHAR(64) NOT NULL,
    "workspace_id" UUID NOT NULL,
    "slot" VARCHAR(32) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "scheduler_runs_pkey" PRIMARY KEY ("job","workspace_id","slot")
);

-- CreateIndex
CREATE INDEX "automation_rules_workspace_id_trigger_type_trigger_event_idx" ON "automation_rules"("workspace_id", "trigger_type", "trigger_event");

-- CreateIndex
CREATE INDEX "automation_rules_trigger_type_enabled_next_run_at_idx" ON "automation_rules"("trigger_type", "enabled", "next_run_at");

-- CreateIndex
CREATE UNIQUE INDEX "automation_rules_workspace_id_name_key" ON "automation_rules"("workspace_id", "name");

-- CreateIndex
CREATE INDEX "automation_runs_status_next_attempt_at_idx" ON "automation_runs"("status", "next_attempt_at");

-- CreateIndex
CREATE INDEX "automation_runs_workspace_id_created_at_idx" ON "automation_runs"("workspace_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "automation_runs_rule_id_created_at_idx" ON "automation_runs"("rule_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "automation_runs_rule_id_correlation_id_idx" ON "automation_runs"("rule_id", "correlation_id");

-- CreateIndex
CREATE UNIQUE INDEX "automation_runs_rule_id_trigger_key_key" ON "automation_runs"("rule_id", "trigger_key");

-- CreateIndex
CREATE UNIQUE INDEX "automation_run_steps_run_id_position_key" ON "automation_run_steps"("run_id", "position");

-- CreateIndex
CREATE INDEX "notifications_user_id_workspace_id_created_at_idx" ON "notifications"("user_id", "workspace_id", "created_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "notifications_user_id_dedupe_key_key" ON "notifications"("user_id", "dedupe_key");

-- AddForeignKey
ALTER TABLE "automation_rules" ADD CONSTRAINT "automation_rules_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "automation_runs" ADD CONSTRAINT "automation_runs_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "automation_runs" ADD CONSTRAINT "automation_runs_rule_id_fkey" FOREIGN KEY ("rule_id") REFERENCES "automation_rules"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "automation_run_steps" ADD CONSTRAINT "automation_run_steps_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "automation_runs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "scheduler_runs" ADD CONSTRAINT "scheduler_runs_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- 정합성 CHECK 제약 (Prisma 스키마로 표현할 수 없는 규칙)
ALTER TABLE "automation_rules" ADD CONSTRAINT "automation_rules_trigger_event_chk"
  CHECK (("trigger_type" = 'EVENT') = ("trigger_event" IS NOT NULL));
ALTER TABLE "automation_rules" ADD CONSTRAINT "automation_rules_next_run_chk"
  CHECK ("trigger_type" = 'SCHEDULE' OR "next_run_at" IS NULL);
ALTER TABLE "automation_runs" ADD CONSTRAINT "automation_runs_attempts_chk" CHECK ("attempts" >= 0);
ALTER TABLE "automation_runs" ADD CONSTRAINT "automation_runs_skip_reason_chk"
  CHECK (("status" = 'SKIPPED') = ("skip_reason" IS NOT NULL));
ALTER TABLE "automation_run_steps" ADD CONSTRAINT "automation_run_steps_position_chk" CHECK ("position" >= 0);
ALTER TABLE "automation_run_steps" ADD CONSTRAINT "automation_run_steps_attempts_chk" CHECK ("attempts" >= 0);

CREATE TABLE "module_app_data" (
	"tenant_id" text DEFAULT 'local' NOT NULL,
	"module_id" text NOT NULL,
	"key" text NOT NULL,
	"data" jsonb NOT NULL,
	"schema_version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "module_app_data_tenant_module_key_idx" ON "module_app_data" USING btree ("tenant_id","module_id","key");
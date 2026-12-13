CREATE TABLE "app_settings" (
	"tenant_id" text DEFAULT 'local' NOT NULL,
	"key" text NOT NULL,
	"data" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "app_settings_tenant_key_idx" ON "app_settings" USING btree ("tenant_id","key");
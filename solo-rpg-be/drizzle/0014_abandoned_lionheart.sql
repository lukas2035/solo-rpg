CREATE TABLE "module_data" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "module_data_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"tenant_id" text DEFAULT 'local' NOT NULL,
	"game_id" text NOT NULL,
	"module_id" text NOT NULL,
	"entity_id" text,
	"key" text NOT NULL,
	"data" jsonb NOT NULL,
	"schema_version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "games" ADD COLUMN "modules" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "module_data" ADD CONSTRAINT "module_data_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "module_data" ADD CONSTRAINT "module_data_entity_id_entities_id_fk" FOREIGN KEY ("entity_id") REFERENCES "public"."entities"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "module_data_game_module_entity_key_idx" ON "module_data" USING btree ("game_id","module_id",coalesce("entity_id", ''),"key");--> statement-breakpoint
CREATE INDEX "module_data_game_module_key_idx" ON "module_data" USING btree ("game_id","module_id","key");
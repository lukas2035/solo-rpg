CREATE TABLE "generation_runs" (
	"id" text PRIMARY KEY NOT NULL,
	"tenant_id" text DEFAULT 'local' NOT NULL,
	"game_id" text NOT NULL,
	"scene_id" text NOT NULL,
	"module_id" text NOT NULL,
	"generator_id" text NOT NULL,
	"parent_run_id" text,
	"status" text NOT NULL,
	"error" text,
	"secret" boolean DEFAULT false NOT NULL,
	"input" jsonb NOT NULL,
	"output" jsonb,
	"trace" jsonb NOT NULL,
	"duration_ms" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "scene_memory" (
	"id" text PRIMARY KEY NOT NULL,
	"tenant_id" text DEFAULT 'local' NOT NULL,
	"game_id" text NOT NULL,
	"scene_id" text NOT NULL,
	"module_id" text NOT NULL,
	"generator_id" text NOT NULL,
	"run_id" text,
	"title" text NOT NULL,
	"markdown" text NOT NULL,
	"data" jsonb,
	"revealed" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "ai_requests" ADD COLUMN "generation_run_id" text;--> statement-breakpoint
ALTER TABLE "generation_runs" ADD CONSTRAINT "generation_runs_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "generation_runs" ADD CONSTRAINT "generation_runs_scene_id_entities_id_fk" FOREIGN KEY ("scene_id") REFERENCES "public"."entities"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scene_memory" ADD CONSTRAINT "scene_memory_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scene_memory" ADD CONSTRAINT "scene_memory_scene_id_entities_id_fk" FOREIGN KEY ("scene_id") REFERENCES "public"."entities"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "generation_runs_game_created_idx" ON "generation_runs" USING btree ("game_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "generation_runs_scene_created_idx" ON "generation_runs" USING btree ("scene_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "scene_memory_scene_created_idx" ON "scene_memory" USING btree ("scene_id","created_at");
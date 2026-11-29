ALTER TABLE "wedding" ADD COLUMN "handle" text;--> statement-breakpoint
ALTER TABLE "wedding" ADD CONSTRAINT "wedding_handle_uq" UNIQUE("handle");
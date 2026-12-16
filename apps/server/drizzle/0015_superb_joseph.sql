CREATE TABLE "user_guide" (
	"user_id" text PRIMARY KEY NOT NULL,
	"off" boolean DEFAULT false NOT NULL,
	"seen" text[] DEFAULT '{}'::text[] NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "client_document" ADD COLUMN "client_address" text;--> statement-breakpoint
ALTER TABLE "client_document" ADD COLUMN "client_id_number" text;--> statement-breakpoint
ALTER TABLE "client_document" ADD COLUMN "lead_payment_id" uuid;--> statement-breakpoint
ALTER TABLE "client_document" ADD COLUMN "cancelled_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "client_document" ADD COLUMN "cancel_reason" text;--> statement-breakpoint
ALTER TABLE "client_document" ADD COLUMN "emailed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "lead" ADD COLUMN "client_address" text;--> statement-breakpoint
ALTER TABLE "lead" ADD COLUMN "client_id_number" text;--> statement-breakpoint
ALTER TABLE "lead" ADD COLUMN "receipt_nudge_dismissed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "lead_payment" ADD COLUMN "method" text;--> statement-breakpoint
ALTER TABLE "vendor" ADD COLUMN "custom_category" text;--> statement-breakpoint
ALTER TABLE "vendor_expense" ADD COLUMN "emailed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "user_guide" ADD CONSTRAINT "user_guide_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "client_document" ADD CONSTRAINT "client_document_lead_payment_id_lead_payment_id_fk" FOREIGN KEY ("lead_payment_id") REFERENCES "public"."lead_payment"("id") ON DELETE set null ON UPDATE no action;
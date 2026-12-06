CREATE TABLE "premium_site_purchase" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"wedding_id" uuid NOT NULL,
	"template_id" text,
	"amount_agorot" integer NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"provider" text NOT NULL,
	"provider_ref" text,
	"paid_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "premium_site_purchase_amount_ck" CHECK ("premium_site_purchase"."amount_agorot" > 0)
);
--> statement-breakpoint
ALTER TABLE "wedding_site" ADD COLUMN "premium_template" text;--> statement-breakpoint
ALTER TABLE "premium_site_purchase" ADD CONSTRAINT "premium_site_purchase_wedding_id_wedding_id_fk" FOREIGN KEY ("wedding_id") REFERENCES "public"."wedding"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "premium_site_purchase_wedding_idx" ON "premium_site_purchase" USING btree ("wedding_id","created_at");--> statement-breakpoint
CREATE INDEX "premium_site_purchase_paid_idx" ON "premium_site_purchase" USING btree ("status","paid_at");
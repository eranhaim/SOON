CREATE TYPE "public"."contract_status" AS ENUM('draft', 'sent', 'signed', 'cancelled');--> statement-breakpoint
CREATE TABLE "contract" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"vendor_id" uuid NOT NULL,
	"lead_id" uuid,
	"wedding_id" uuid,
	"template_id" uuid,
	"title" text NOT NULL,
	"client_name" text NOT NULL,
	"client_phone" text,
	"client_email" text,
	"event_date" date,
	"body" text NOT NULL,
	"status" "contract_status" DEFAULT 'draft' NOT NULL,
	"share_token" text,
	"vendor_signature" jsonb,
	"sent_at" timestamp with time zone,
	"viewed_at" timestamp with time zone,
	"signed_at" timestamp with time zone,
	"cancelled_at" timestamp with time zone,
	"signer_name" text,
	"signer_id_number" text,
	"signer_user_id" text,
	"signer_ip" text,
	"signer_user_agent" text,
	"signer_signature" jsonb,
	"signed_body" text,
	"signed_hash" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "contract_share_token_unique" UNIQUE("share_token"),
	CONSTRAINT "contract_signed_ck" CHECK ("contract"."status" <> 'signed' OR ("contract"."signed_at" IS NOT NULL AND "contract"."signed_body" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "contract_template" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"vendor_id" uuid NOT NULL,
	"name" text NOT NULL,
	"body" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "message" ADD COLUMN "contract_id" uuid;--> statement-breakpoint
ALTER TABLE "vendor" ADD COLUMN "signature" jsonb;--> statement-breakpoint
ALTER TABLE "contract" ADD CONSTRAINT "contract_vendor_id_vendor_id_fk" FOREIGN KEY ("vendor_id") REFERENCES "public"."vendor"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contract" ADD CONSTRAINT "contract_lead_id_lead_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."lead"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contract" ADD CONSTRAINT "contract_wedding_id_wedding_id_fk" FOREIGN KEY ("wedding_id") REFERENCES "public"."wedding"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contract" ADD CONSTRAINT "contract_template_id_contract_template_id_fk" FOREIGN KEY ("template_id") REFERENCES "public"."contract_template"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contract" ADD CONSTRAINT "contract_signer_user_id_user_id_fk" FOREIGN KEY ("signer_user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contract_template" ADD CONSTRAINT "contract_template_vendor_id_vendor_id_fk" FOREIGN KEY ("vendor_id") REFERENCES "public"."vendor"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "contract_vendor_idx" ON "contract" USING btree ("vendor_id","created_at");--> statement-breakpoint
CREATE INDEX "contract_lead_idx" ON "contract" USING btree ("lead_id");--> statement-breakpoint
CREATE INDEX "contract_wedding_idx" ON "contract" USING btree ("wedding_id");--> statement-breakpoint
CREATE INDEX "contract_template_vendor_idx" ON "contract_template" USING btree ("vendor_id","updated_at");--> statement-breakpoint
ALTER TABLE "message" ADD CONSTRAINT "message_contract_id_contract_id_fk" FOREIGN KEY ("contract_id") REFERENCES "public"."contract"("id") ON DELETE set null ON UPDATE no action;
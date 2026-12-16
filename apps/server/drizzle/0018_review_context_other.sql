ALTER TABLE "review" ADD COLUMN "context" text DEFAULT 'contact' NOT NULL;--> statement-breakpoint
-- Backfill (SOON-005): booked together -> 'worked'; the couple wrote but the vendor never answered -> 'no_reply'.
UPDATE "review" SET "context" = 'worked' WHERE "verified" = true;--> statement-breakpoint
UPDATE "review" r SET "context" = 'no_reply'
WHERE r."verified" = false
  AND NOT EXISTS (
    SELECT 1 FROM "lead" l
    WHERE l."vendor_id" = r."vendor_id" AND l."wedding_id" = r."wedding_id"
      AND (l."source" = 'manual' OR l."status" IN ('contacted', 'meeting', 'proposal', 'pending', 'booked', 'completed')))
  AND NOT EXISTS (
    SELECT 1 FROM "conversation" c
    JOIN "vendor" v ON v."id" = c."vendor_id"
    JOIN "message" m ON m."conversation_id" = c."id"
    WHERE c."vendor_id" = r."vendor_id" AND c."wedding_id" = r."wedding_id" AND m."sender_user_id" = v."owner_user_id")
  AND EXISTS (
    SELECT 1 FROM "conversation" c
    JOIN "vendor" v ON v."id" = c."vendor_id"
    JOIN "message" m ON m."conversation_id" = c."id"
    WHERE c."vendor_id" = r."vendor_id" AND c."wedding_id" = r."wedding_id"
      AND m."sender_user_id" <> v."owner_user_id" AND m."kind" IS NULL);--> statement-breakpoint
-- The "other" category (free text in vendor.custom_category). migrate.js also upserts the full list.
INSERT INTO "category" ("slug", "label_he", "sort_order") VALUES ('other', 'אחר', 24) ON CONFLICT DO NOTHING;

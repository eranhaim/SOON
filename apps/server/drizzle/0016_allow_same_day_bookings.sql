-- Vendors may save more than one booked entry at the same time (two events on one day, a team
-- that works in parallel). The app shows a soft "there is a booked event on this day" notice
-- instead of a hard block. Couples' availability search still treats the day as busy.
-- Couple-booked match calls keep their own race guard (advisory lock in match-calls.ts).
ALTER TABLE "availability_entry" DROP CONSTRAINT IF EXISTS "availability_no_double_booking";

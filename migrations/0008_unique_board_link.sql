-- 0005 could not create this unique index where the plain index from 0003 still
-- held its name. Safe to run more than once. If it reports duplicate board_id
-- values, remove the extra links first; a board has one link.
DROP INDEX IF EXISTS "shared_board_links_board_id_idx";--> statement-breakpoint
CREATE UNIQUE INDEX "shared_board_links_board_id_idx" ON "shared_board_links" USING btree ("board_id");

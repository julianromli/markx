-- Custom share link names stay with the owner who used them first, so an old
-- link can never open another owner's board. Safe to run more than once.
CREATE TABLE IF NOT EXISTS "shared_board_slugs" (
	"slug" text PRIMARY KEY NOT NULL,
	"owner_user_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
-- Reserve names already in use (for example from a preview deployment).
INSERT INTO "shared_board_slugs" ("slug", "owner_user_id")
SELECT l."token", b."owner_user_id"
FROM "shared_board_links" l
JOIN "shared_boards" b ON b."id" = l."board_id"
WHERE l."token" ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND length(l."token") BETWEEN 3 AND 48
ON CONFLICT ("slug") DO NOTHING;

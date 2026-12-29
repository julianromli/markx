CREATE TABLE "code_requests" (
	"key" text PRIMARY KEY NOT NULL,
	"count" integer NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE INDEX "code_requests_expires_at_idx" ON "code_requests" USING btree ("expires_at");
-- One stuck query must not hold a connection, or block saves of a board, for
-- long. Applies to new connections of the role that runs this migration, which
-- is the one the app uses.
--
-- Idle transactions keep Neon's limit of 5 minutes: an image upload waits for R2
-- inside its transaction, and ending that early could lose the file of a retry.
DO $$
DECLARE
  target text := format('ALTER ROLE %I IN DATABASE %I SET ', current_user, current_database());
BEGIN
  EXECUTE target || 'statement_timeout = ''30s''';
  EXECUTE target || 'lock_timeout = ''10s''';
END $$;

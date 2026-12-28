-- One stuck query must not hold a connection, or block saves of a board, for
-- long. Applies to new connections of the role that runs this migration, which
-- is the one the app uses. Uploads keep a transaction open while the file goes
-- to R2, so an idle transaction gets more time.
DO $$
DECLARE
  target text := format('ALTER ROLE %I IN DATABASE %I SET ', current_user, current_database());
BEGIN
  EXECUTE target || 'statement_timeout = ''30s''';
  EXECUTE target || 'lock_timeout = ''10s''';
  EXECUTE target || 'idle_in_transaction_session_timeout = ''60s''';
END $$;

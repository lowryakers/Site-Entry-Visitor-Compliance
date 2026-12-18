-- Forward only, like every migration here.
--
-- The app's role cannot update or delete a sealed table (decision 0082,
-- addendum of December 15, 2026, "Sealed tables: no UPDATE or DELETE for the app").
--
-- Every table in the nightly seal is append-only: its append_only_rows trigger
-- refuses UPDATE and DELETE. Until now that trigger was the only guard, because
-- 0001's default privileges gave app_runtime (the role the API's login, se_api,
-- is a member of) SELECT, INSERT, UPDATE and DELETE on every table. A trigger
-- dropped, disabled or rewritten by a later migration would have left the app
-- free to change sealed evidence. With the privilege gone it needs both.
--
-- The tables are the append-only ones in the seal (record-seals.test.ts lists
-- the ones reviewed out). A sealed table added later fails that test until
-- its migration revokes the same.
--
-- Nothing in the API updates or deletes these rows. Retention (purge_expired_records,
-- delete_ended_organizations, the demo reset) and the move of document bytes to
-- storage run as SECURITY DEFINER functions owned by app_resolver, which keeps
-- its own grants (0011: SELECT, DELETE; 0027: UPDATE of three columns of
-- documents). app_runtime keeps SELECT and INSERT.
--
-- To undo it: GRANT UPDATE, DELETE ON <the same tables> TO app_runtime.

REVOKE UPDATE, DELETE ON
  agreement_revisions,
  audit_log,
  documents,
  signature_reuses,
  signatures,
  visit_documents
FROM app_runtime;

# 0005 Finding the customer from a QR code

**Decided:** A QR poster's URL carries a random token; only its SHA-256 is
stored. The API resolves a token to its organization, location and entry point
through one `SECURITY DEFINER` function, `app.resolve_entry_point`, owned by
`app_resolver`: a role that cannot log in and has `BYPASSRLS`. Everything after
that lookup runs inside `withTenant`, under row-level security, like any other
request.

**Why:** A visitor has no session, so the customer is unknown until the token is
read, and RLS correctly hides every row until it is. The alternatives all widen
access more: a policy exception the API could trigger, a non-tenant lookup
table, or a privileged connection. One narrow function answering one question is
the smallest possible hole, and it is reviewed: the definer-function invariant
fails if a new one appears, or if one is executable by PUBLIC or lacks a fixed
search_path.

**Also:** a visitor's pass works only through a QR code of the same customer;
every public route is rate-limited per IP (in memory, per instance, until we run
more than one instance, at which point the limiter needs a shared store).

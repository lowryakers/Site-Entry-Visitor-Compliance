# 0008 QR tokens are kept, so posters can be reprinted

**Decided:** An entry point stores its QR token as well as the token's hash
(migration 0003). The database checks the two match. Lookups still go by hash.
Staff can always see their QR link; a lost poster is solved by revoking the
entry point and issuing a new one.

**Why:** A QR token is printed on a wall: it is a capability anyone at the gate
can read, not a secret like a password or session. Storing only its hash meant
a site could never reprint a poster without breaking every copy already up.
The impact of a leaked token is limited (someone could sign in fake visitors at
that site) and is fixed by revocation.

**Supersedes:** the "shown once" handling of entry tokens in 0005.

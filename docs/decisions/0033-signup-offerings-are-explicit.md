# 0033 Sign-up offerings are explicit; the food plant pack is reviewed

**Decided:** what sign-up offers in production is set by each pack, not by a
deployment flag. A pack is offered when it is `"status": "reviewed"` or when it
says `"signUp": "offer"`. `ALLOW_DRAFT_PACKS` is only a development and staging
switch that offers every pack. In production (flag unset) sign-up offers
exactly two:

- **Food, beverage or supplement plant** (`food_plant`), because it is now
  reviewed.
- **Other site (general rules)** (`starter`, decision 0032), because it says
  `"signUp": "offer"`. It stays `"status": "draft"`.

The same list goes to `GET /api/packs` and `POST /api/signup`, so a hidden pack
cannot be signed up for directly. Industry packs come first and the general
option last (0032).

- **`signUp` defaults to `"hide"`.** A new pack is offered only when someone
  marks it reviewed or offered. Forgetting is safe.
- **Food plant marked reviewed:** the owner judged it ready for launch. A legal
  review of its agreements, if one is ever done, is optional. It has **not**
  been done as part of this change, and "reviewed" here does not claim it.
  Its name, description, version and agreements are unchanged.
- **Nothing offered:** the server logs `no packs offered at sign-up` at error
  level when it starts. The sign-up screen says sign-up is unavailable, gives
  the support address and cannot be submitted, rather than asking a required
  question with no answers. The same happens when the list fails to load. With
  one pack offered, it is chosen for the customer and shown, not asked.
- **One address, one site and one trial.** A sign-up with an address that
  already owns a site creates nothing. That address is sent a sign-in link to
  the site it has, and the response is the same as for a new sign-up, so
  nothing tells a stranger which addresses have accounts. Someone who is only
  staff or admin at another site can still sign up a site of their own.

**Supersedes** the "Not decided here" note in 0032, which said a production
server offers no pack until packs are marked reviewed.

**Rejected:** marking `starter` reviewed to get it offered. "Reviewed" means
someone checked the content, and nobody has; `signUp: "offer"` says only that
it is offered.

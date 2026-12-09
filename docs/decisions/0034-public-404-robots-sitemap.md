# 0034 Unknown public addresses are a real 404; robots.txt and a sitemap

**Decided:** an address that is neither a built file nor one of the app's own
pages gets a real 404 status. The 404 page uses the public site's layout and
links home. Before this, the web app's shell answered every such address with a
200 and a blank "Page not found" screen.

- **The app's own pages** are `/app`, `/signup`, `/login`, `/auth` and `/e`, the
  same list the redirect to the app's address already uses (`APP_PATHS` in
  `routes/web.ts`). They still get the app shell. Unknown `/api` paths are
  still JSON 404s.
- **`/robots.txt`** (plain text) allows everything and names the sitemap.
  **`/sitemap.xml`** lists the front page and each legal document. Both are
  public routes, listed in the routes invariant.
- **No new script.** The 404 page loads only `/site/menu-v1.js`, like every
  public page (0020, 0030). The Stripe-reviewed pages are unchanged.
- **Addresses in the sitemap and robots.txt** use the public website's
  address, `COMPANY.website` (`https://entrisa.com`), not `PUBLIC_URL` (the
  app's address). Decided: search engines index the public website. The pages
  are also served at the app's address, but that is not the one listed.

**In the staff app:** an address no staff route knows shows "Page not found"
with a link to On site, instead of a blank screen. A visit that is not on this
site (404) says so and links back to Visits. A visit that fails to load for any
other reason still says it could not load.

# Test fixtures

- `sitemap-0.9.xsd`: the published Sitemap 0.9 schema
  (https://www.sitemaps.org/schemas/sitemap/0.9/sitemap.xsd, "Last Modifed
  2008-03-26"), unchanged. Copied from `schema/sitemap.xsd` in the npm package
  `sitemap@8.0.0`, because sitemaps.org is not reachable from cloud sessions.
  sha256 `fbec77e84467050d5667394a57cc5cdfe1239d80aca1d61e9e0827173c3d9df9`.
  Check the served sitemap with it (decision 0054):

  ```bash
  curl -s localhost:3000/sitemap.xml | xmllint --noout --schema apps/api/test/fixtures/sitemap-0.9.xsd -
  ```

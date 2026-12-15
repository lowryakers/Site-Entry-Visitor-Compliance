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

- `safety-video.mp4`: a 3-second, 320×180 H.264 test pattern with no sound,
  `+faststart`, made for the safety video's tests (decision 0089) with
  `ffmpeg -f lavfi -i testsrc=size=320x180:rate=15 -t 3 -c:v libx264 -pix_fmt yuv420p -profile:v baseline -movflags +faststart`.
  The browser tests upload it too.

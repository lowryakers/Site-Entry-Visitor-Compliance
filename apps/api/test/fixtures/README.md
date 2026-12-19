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

- `gps-photo.jpg`, `gps-photo.png`, `gps-photo.webp`: a made-up 120×80 picture
  of two grey bars, each carrying metadata that must never reach an AI
  provider (decision 0108): EXIF with a camera make and model ("MadeUpCam",
  "TestModel-GPS"), Orientation 6 and GPS coordinates; XMP; a JPEG comment and
  bytes after the JPEG's end marker; a PNG text chunk. Made with Pillow 13
  (`Image.save(..., exif=..., xmp=..., comment=...)`); no real place or device.

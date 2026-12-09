# 0028 Font files are versioned by name and cached for a year

**Decided:** files in `/brand/fonts/` ending `.woff2` are served with
`Cache-Control: public, max-age=31536000, immutable`, like the app's hashed
build assets. A returning visitor's browser keeps the heading font and does
not ask for it again.

That is safe only if a file never changes under its name, so **each font file
carries a version**, `bricolage-grotesque-display-v1.woff2`. A new or changed
font is a new file (`-v2`), with every reference moved to it in the same
change. A test enforces both halves: every `.woff2` there has `-v<number>` in
its name and is served immutable, and every font the code refers to exists.

The README and licence beside the fonts, the logos and the favicons keep the
default (checked on each visit), since they can change under the same name.

**Rejected:** a content hash in the name (fonts change rarely, and a version
is easier to read in a diff); a short cache such as a day (still a request
per day per visitor, and a stale font for up to a day after a change).

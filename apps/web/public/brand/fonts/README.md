# Bricolage Grotesque, for headings on the public site and in the staff app

Served from our own address so no page makes a third-party request
(decisions 0024 and 0027). Licence: SIL Open Font License 1.1, in
`OFL-bricolagegrotesque.txt`; Bricolage Grotesque declares no Reserved Font
Name.

`bricolage-grotesque-display-v1.woff2`, 32.9 KB, built from the variable
font in the google/fonts repository with fontTools:

1. `fonttools varLib.instancer` with `opsz=96 wdth=100`: optical size and width
   fixed for display use; weight stays variable, `wght` 200 to 800.
2. `pyftsubset --flavor=woff2` to the same character set as the previous
   heading font:
   Basic Latin, Latin-1, en/em dashes, curly quotes, bullet, ellipsis, arrow
   and minus (`U+0020-007E,U+00A0-00FF,U+2013-2014,U+2018-201D,U+2022,U+2026,U+2192,U+2212`).
   This file has no glyph for `U+00A4` (¤) or the soft hyphen (`U+00AD`);
   neither appears in our headings.

There is no italic: emphasis is upright, in colour, with
`font-synthesis: none` so no browser slants it.

## Changing a font: give it a new name

Font files here are served as `public, max-age=31536000, immutable`
(decision 0028): browsers keep them for a year without asking again. A file
is never replaced under the same name. A changed or new font gets a new
version, `…-v2.woff2`, and every reference moves to it. `brand-files.test.ts`
refuses a font without `-v<number>` in its name, and any reference to a file
that is not here.

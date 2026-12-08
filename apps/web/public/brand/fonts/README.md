# Fraunces, for the public site's headings

Served from our own address so the site makes no third-party requests
(decision 0024). Licence: SIL Open Font License 1.1, in `OFL.txt`; Fraunces
declares no Reserved Font Name.

Built from `@fontsource-variable/fraunces` 5.3.1 (`fraunces-latin-opsz-normal`
and `-italic`) with fontTools:

1. `pyftsubset` to Basic Latin, Latin-1, en/em dashes, curly quotes, bullet,
   ellipsis, arrow and minus (`U+0020-007E,U+00A0-00FF,U+2013-2014,U+2018-201D,U+2022,U+2026,U+2192,U+2212`).
2. `fonttools varLib.instancer` with `opsz=120 wght=300:800`: the optical size
   is fixed for display use, the weight stays variable.
3. `pyftsubset --flavor=woff2` again.

Roman 30 KB, italic 37 KB. At 72 the headings ran about 10% wider than the
mockup's display cut. Keeping the optical-size axis took each file to
134–149 KB.

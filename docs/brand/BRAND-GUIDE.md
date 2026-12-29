# Entrisa brand guide: logo v2

Approved December 29, 2026 (Lowry).

The logo is a mark, an "E" of three bars with an orange arrowhead, beside the
wordmark: lowercase "entrisa" in Plus Jakarta Sans SemiBold, centred on the
middle of the symbol. Only the logo artwork is lowercase. In text (copy, legal
pages, emails, alt text, PDF text) the product name is still "Entrisa".

The files are in `apps/web/public/brand/`, drawn by
`apps/web/scripts/make-logo-v2.ts`. Each is plain path data (no transforms,
rects or strokes). Files whose names end in `-vN` are never changed in place:
a new picture gets a new version.

## Colours

| Name               | Hex       | Use                                                    |
| ------------------ | --------- | ------------------------------------------------------ |
| Deep Teal          | `#0B3B3C` | The tile; bars and wordmark on light backgrounds       |
| White              | `#FFFFFF` | Bars on the tile; bars and wordmark on dark            |
| Sunset Orange      | `#FF6B35` | The arrowhead on the teal tile and on dark backgrounds |
| Dark Sunset Orange | `#C84314` | The arrowhead on light backgrounds                     |
| Warm white         | `#F6F4EF` | The public site's background                           |

## Versions

### Teal tile (the main logo)

`entrisa-mark-teal-v2.svg`, `entrisa-logo-horizontal-teal-v2.svg` (and its
2176×512 PNG for emails and search engines).

- **Use** on white, warm white and other light backgrounds: the site header,
  the staff app, the account screens, the demo, emails, the favicon, app
  icons, Stripe and directory listings.
- **Don't use** on Deep Teal or other dark backgrounds, where the tile
  disappears.

### No tile, on light

`entrisa-mark-none-v2.svg`, `entrisa-logo-horizontal-none-v2.svg`: Deep Teal
bars and wordmark, Dark Sunset Orange arrowhead.

- **Use** on white or light backgrounds, mainly PDFs, printed posters and
  documents (and the site footer when printed).
- **Don't use** on dark backgrounds or busy photos.

### No tile, on dark

`entrisa-mark-none-dark-v2.svg`, `entrisa-logo-horizontal-none-dark-v2.svg`:
white bars and wordmark, Sunset Orange arrowhead.

- **Use** on Deep Teal and other dark backgrounds, such as the site's dark
  footer.
- **Don't use** on light backgrounds.

### One colour

`entrisa-logo-horizontal-one-color-v2.svg`: every shape Deep Teal.

- **Use** for one-ink print, stamps, engraving, and embroidery on shirts and
  hats: Deep Teal on light, or all white on dark fabric.
- **No other colours.**

There is no white-tile version.

### Simplified 16 px favicon

A simplified teal tile drawn on the 16 px grid, used only at 16 px (the 16 px
entry of `favicon.ico` and `favicon-16x16-v2.png`). At 32 px and up, use the
full teal mark.

## Minimum sizes

| Logo              | On screen  | In print                  |
| ----------------- | ---------- | ------------------------- |
| Mark              | 16 px      | 6 mm (no-tile mark: 5 mm) |
| Horizontal lockup | 24 px tall | 8 mm tall                 |

## Clear space

Keep clear, on every side, a space as tall as one bar of the mark.

## Don't

- Stretch, rotate, skew, outline or shadow the logo.
- Change its colours.
- Rearrange the mark and the wordmark.
- Change the font.
- Set the wordmark in capitals or title case.

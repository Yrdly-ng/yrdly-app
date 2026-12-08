# Bundled YRDLY brand fonts

These Latin WOFF2 variable fonts remove the build-time and runtime dependency on Google Fonts for the app's primary typography.

| Role | Family | File | Weights |
|---|---|---|---|
| Display / headings | Outfit | `outfit.woff2` | 100–900 |
| Body / interface | Inter | `inter.woff2` | 100–900 |
| Wordmark | Unbounded | `unbounded.woff2` | 200–900 |

The legacy Tailwind utility names `font-raleway`, `font-pacifico`, and `font-jersey25` remain as compatibility aliases to the current Outfit display face. They do not bundle or reproduce the original Raleway, Pacifico, or Jersey 25 typefaces.

Each bundled font is distributed under the SIL Open Font License 1.1. The corresponding copyright notices and complete licenses are included in the adjacent `.OFL.txt` files.

Outfit and Inter match the native app, so both platforms share one type pair. Outfit comes from `@fontsource-variable/outfit` 5.3.1 (latin, wght axis).

Source of the other files: `fontsource/font-files`, pinned revision `5a72889057f592bb0659629e38337359f94d53b2`.

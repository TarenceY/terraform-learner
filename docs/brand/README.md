# CloudVane logo

A weather vane under a cloud: the cloud is the product, the cyan vane arrow
shows which way traffic goes. Made for dark backgrounds.

| File | Use |
|---|---|
| `cloudvane-logo.svg` | Symbol and name together: the site header, the home page, social cards. |
| `cloudvane-symbol.svg` | Symbol alone: anywhere the name is already shown, or below the minimum size. |
| `favicon.svg` | Browser tab icon: the symbol on a rounded navy square, so it shows on light and dark browser bars. |
| `preview.html` | Open in a browser to see every file at real sizes, with alignment guides. |
| `source/make_logo.py` | Rebuilds the SVGs from the Outfit font file. |

The name is converted to outlines, so the files need no font.

## Colours

| | Hex |
|---|---|
| Cloud, pole, name | `#F1F5F9` off-white |
| Vane arrow | `#22D3EE` cyan |
| Background | `#0F172A` dark navy |

## Typeface

Outfit SemiBold (600), [SIL Open Font License](https://openfontlicense.org).
Spacing is tightened by 10 units per letter, with the font's own kerning for
"Va" and an extra -15 units for "dV".

## How the logo is built

- **Gap:** the space between the symbol and the name is a quarter of the
  symbol's height.
- **Baseline:** the letters stand exactly on the top edge of the arrow.
- **Cap height:** the capitals are 0.58 times the symbol's height.

## Rules

- **Clear space:** keep empty space around the logo at least the height of
  the capital C. No text or edges inside it.
- **Minimum size:** use `cloudvane-logo.svg` only when the symbol is at
  least 20px tall. Below that, use the symbol alone.
- **Don't:** stretch it, recolour it, add effects, or rearrange the symbol
  and name. On a light background, use a dark version (not made yet) rather
  than this one.

"""Build the CloudVane logo SVGs: the name is set in Outfit SemiBold and
converted to outlines, so the files need no font."""
import sys
from pathlib import Path
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.boundsPen import BoundsPen
from fontTools.pens.transformPen import TransformPen

FONT, OUT = Path(sys.argv[1]), Path(sys.argv[2])
OUT.mkdir(parents=True, exist_ok=True)

WHITE, CYAN, NAVY = "#F1F5F9", "#22D3EE", "#0F172A"
TEXT = "CloudVane"
TRACKING = -10          # font units added between letters (slightly tight)
EXTRA_KERN = {"dV": -15}  # the V's slant leaves a gap after the d

# --- symbol, in its own units (ink box x 16.9..47.2, y 15.3..44.5) ---
SYMBOL = f"""<g fill="{WHITE}"><circle cx="32" cy="23.3" r="8"/><circle cx="22.2" cy="27.7" r="5.3"/><circle cx="41.9" cy="27.7" r="5.3"/><rect x="22.2" y="25" width="19.7" height="8"/><rect x="30.75" y="31" width="2.5" height="13.5" rx="1.25"/></g><g fill="{CYAN}"><path d="M19.6 37.7H21.3L23.6 40L21.3 42.3H19.6L21.6 40Z" stroke="{CYAN}" stroke-width=".8" stroke-linejoin="round"/><rect x="22.6" y="38.75" width="6.5" height="2.5"/><rect x="34.9" y="38.75" width="8.4" height="2.5"/></g><path d="M40.2 36.8L43.4 40L40.2 43.2" fill="none" stroke="{CYAN}" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>"""
INK = dict(x0=16.9, x1=47.2, y0=15.3, y1=44.5)
ARROW_TOP = 38.75
SYM_H = INK["y1"] - INK["y0"]

# --- font: SemiBold instance, kerning from GPOS ---
font = instancer.instantiateVariableFont(TTFont(FONT), {"wght": 600})
upm, cap = font["head"].unitsPerEm, font["OS/2"].sCapHeight
cmap, hmtx, gs = font.getBestCmap(), font["hmtx"], font.getGlyphSet()


def pair_kern(left, right):
    total = 0
    gpos = font["GPOS"].table
    kern_idx = {i for fr in gpos.FeatureList.FeatureRecord if fr.FeatureTag == "kern" for i in fr.Feature.LookupListIndex}
    for i in sorted(kern_idx):
        lk = gpos.LookupList.Lookup[i]
        for st in lk.SubTable:
            if lk.LookupType == 9:
                st = st.ExtSubTable
            if getattr(st, "LookupType", 2) != 2 or left not in st.Coverage.glyphs:
                continue
            if st.Format == 1:
                ps = st.PairSet[st.Coverage.glyphs.index(left)]
                for pv in ps.PairValueRecord:
                    if pv.SecondGlyph == right and pv.Value1 and getattr(pv.Value1, "XAdvance", 0):
                        return pv.Value1.XAdvance
            else:
                c1 = st.ClassDef1.classDefs.get(left, 0)
                c2 = st.ClassDef2.classDefs.get(right, 0)
                v = st.Class1Record[c1].Class2Record[c2].Value1
                if v and getattr(v, "XAdvance", 0):
                    return v.XAdvance
    return total


names = [cmap[ord(c)] for c in TEXT]
pens, x, kerns = [], 0, []
for i, g in enumerate(names):
    pens.append((g, x))
    if i + 1 < len(names):
        k = pair_kern(g, names[i + 1]) + EXTRA_KERN.get(TEXT[i:i + 2], 0)
        kerns.append((TEXT[i:i + 2], k))
        x += hmtx[g][0] + k + TRACKING

s = cap / upm  # placeholder, replaced below
CAP_UNITS = 0.584 * SYM_H          # cap height relative to the symbol's ink height
s = CAP_UNITS / cap                # font units -> symbol units
GAP = 0.25 * SYM_H


def text_paths(scale, ox, baseline):
    """Outline path for the name; returns (d, ink bounds in output units)."""
    svgpen = SVGPathPen(gs)
    bp = BoundsPen(gs)
    for g, gx in pens:
        t = (scale, 0, 0, -scale, ox + gx * scale, baseline)
        gs[g].draw(TransformPen(svgpen, t))
        gs[g].draw(TransformPen(bp, t))
    return svgpen.getCommands(), bp.bounds


# first pass to find the C's left ink, then place the name a quarter-height gap after the symbol
_, b0 = text_paths(s, 0, ARROW_TOP)
ox = INK["x1"] + GAP - b0[0]
d, b = text_paths(s, ox, ARROW_TOP)

pad = 0  # tight box; clear space is a usage rule, not baked in
vx0, vy0 = INK["x0"], min(INK["y0"], b[1])
vx1, vy1 = b[2], max(INK["y1"], b[3])
vb = f"{vx0:.2f} {vy0:.2f} {vx1 - vx0:.2f} {vy1 - vy0:.2f}"


def svg(viewbox, body, w, h, title):
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{viewbox}" width="{w}" height="{h}" role="img" aria-label="{title}">'
            f'<title>{title}</title>{body}</svg>\n')


H = 64
lw = H * (vx1 - vx0) / (vy1 - vy0)
(OUT / "cloudvane-logo.svg").write_text(svg(vb, SYMBOL + f'<path fill="{WHITE}" d="{d}"/>', f"{lw:.0f}", H, "CloudVane"), encoding="utf-8")

svb = f'{INK["x0"]:.2f} {INK["y0"]:.2f} {INK["x1"] - INK["x0"]:.2f} {SYM_H:.2f}'
(OUT / "cloudvane-symbol.svg").write_text(svg(svb, SYMBOL, 64, f"{64 * SYM_H / (INK['x1'] - INK['x0']):.0f}", "CloudVane"), encoding="utf-8")

cx, cy = (INK["x0"] + INK["x1"]) / 2, (INK["y0"] + INK["y1"]) / 2
k = 27 / max(INK["x1"] - INK["x0"], SYM_H)
fav = f'<rect width="32" height="32" rx="7" fill="{NAVY}"/><g transform="translate(16 16) scale({k:.4f}) translate({-cx:.2f} {-cy:.2f})">{SYMBOL}</g>'
(OUT / "favicon.svg").write_text(svg("0 0 32 32", fav, 32, 32, "CloudVane"), encoding="utf-8")

print("cap/sym", round(CAP_UNITS / SYM_H, 3), "scale", round(s, 5))
print("kerning (font units):", kerns)
print("text ink", [round(v, 2) for v in b], "baseline", ARROW_TOP, "cap top", round(ARROW_TOP - CAP_UNITS, 2))
print("gap", round(b[0] - INK["x1"], 2), "= 0.25 x", round(SYM_H, 2))
print("logo viewBox", vb, "width", round(lw))

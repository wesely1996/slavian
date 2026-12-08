#!/usr/bin/env python3
"""Makes the ink the front maps are drawn in (client/art/ui/front_ink.svg):
one sheet of pen drawings in a grid of 64-unit cells, the way an old
campaign map is inked: the enemy's places, the marks of a march (rings,
fire, a flag, crossed swords, a ford) and the land (mountains, hills,
woods, marsh, mounds). FrontMapView draws pieces of the sheet by their cell
(FrontMapView.INK), so the whole map is one texture and batches into a few
draw calls. Pieces drawn in white are tinted in the game.

    python3 tools/art/front_ink.py
"""
import math
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "client" / "art" / "ui" / "front_ink.svg"
C = 64
COLS = 8
ROWS = 5
INK = "#3a2716"
RED = "#8e2a1c"
WATER = "#2f5d7c"
WHITE = "#ffffff"
PAPER = "#efe2c4"

# Each piece's cell, as FrontMapView.INK names them.
LAYOUT = [
    ["camp", "watch", "fort", "town", "muster", "seat", "lair", "ruin"],
    ["open", "fog", "fire", "ring", "flag", "patrol", "ford", "dot"],
    ["mountain", "peaks", "hill", "tree", "pine", "forest", "marsh", "rocks"],
    ["grass", "lake", "mound", "bones", "deadtree", "pines", "compass", None],
    ["birch", "field", "stones", "reeds", "hills", "cross", None, None],
]


def stroke(d, color=INK, w=2.4, fill="none", cap="round", opacity=1.0, dash=None):
    extra = f' stroke-dasharray="{dash}"' if dash else ""
    return (f'<path d="{d}" fill="{fill}" stroke="{color}" stroke-width="{w}" stroke-linecap="{cap}" '
            f'stroke-linejoin="round" opacity="{opacity}"{extra}/>')


def fill(d, color=INK, opacity=1.0):
    return f'<path d="{d}" fill="{color}" stroke="none" opacity="{opacity}"/>'


def circle(cx, cy, r, color=INK, w=2.4, fill_color="none", dash=None):
    extra = f' stroke-dasharray="{dash}"' if dash else ""
    return f'<circle cx="{cx}" cy="{cy}" r="{r}" fill="{fill_color}" stroke="{color}" stroke-width="{w}"{extra}/>'


def hatch(x0, y0, x1, y1, n, dx=-3.0, dy=4.0, w=1.3, color=INK):
    """Short parallel strokes along the line from (x0, y0) to (x1, y1)."""
    out = []
    for i in range(n):
        t = (i + 0.5) / n
        x, y = x0 + (x1 - x0) * t, y0 + (y1 - y0) * t
        out.append(f"M{x:.1f} {y:.1f} l{dx} {dy}")
    return stroke(" ".join(out), color, w)


def tent(x, foot, w, h):
    top = foot - h
    return (fill(f"M{x - w / 2} {foot} L{x} {top} L{x + w / 2} {foot} Z", PAPER)
            + stroke(f"M{x - w / 2 - 2} {foot} L{x} {top - 3} L{x + w / 2 + 2} {foot}")
            + fill(f"M{x - w * 0.16} {foot} L{x} {foot - h * 0.55} L{x + w * 0.16} {foot} Z")
            + hatch(x + w * 0.12, top + h * 0.35, x + w * 0.42, foot - 2, 3, -2.5, 3.5))


def house(x, foot, w, h, roof):
    top = foot - h
    return (fill(f"M{x} {foot} V{top} L{x + w / 2} {top - roof} L{x + w} {top} V{foot} Z", PAPER)
            + stroke(f"M{x} {foot} V{top} L{x + w / 2} {top - roof} L{x + w} {top} V{foot}")
            + stroke(f"M{x - 1.5} {top + 1} L{x + w / 2} {top - roof - 1.5} L{x + w + 1.5} {top + 1}", w=2.2)
            + stroke(f"M{x + w / 2 - 2} {foot} v-5 h4 v5", w=1.6))


def tower(x, foot, w, h, flag=False):
    top = foot - h
    merlons = " ".join(f"M{x + i * w / 3 + 1} {top} v-4 h{w / 3 - 2} v4" for i in range(3))
    out = (fill(f"M{x} {foot} V{top} H{x + w} V{foot} Z", PAPER)
           + stroke(f"M{x} {foot} V{top} H{x + w} V{foot}")
           + stroke(merlons, w=1.8)
           + stroke(f"M{x + w / 2} {top + 7} v5", w=1.8)
           + hatch(x + w - 3, top + 4, x + w - 3, foot - 2, 4, -3, 3, 1.1))
    if flag:
        out += stroke(f"M{x + w / 2} {top - 4} v-12", w=1.8) + fill(f"M{x + w / 2} {top - 16} l10 3 l-10 4 Z", RED)
    return out


def peak(x, foot, w, h, hatched=True):
    top = foot - h
    out = (fill(f"M{x - w / 2} {foot} L{x} {top} L{x + w / 2} {foot} Z", PAPER)
           + stroke(f"M{x - w / 2} {foot} L{x - w * 0.12} {top + h * 0.12} L{x} {top} L{x + w * 0.2} {top + h * 0.2} L{x + w / 2} {foot}")
           + stroke(f"M{x} {top} L{x + w * 0.04} {top + h * 0.35} L{x - w * 0.06} {top + h * 0.55}", w=1.4))
    if hatched:
        out += hatch(x + w * 0.1, top + h * 0.3, x + w * 0.42, foot - 2, 5, -4, 3, 1.2)
    return out


def leafy(x, foot, r, trunk=6):
    cy = foot - trunk - r
    bumps = (f"M{x - r} {cy + r * 0.3} q{-r * 0.3} {-r * 0.9} {r * 0.5} {-r * 1.0} q{r * 0.2} {-r * 0.7} {r} {-r * 0.4} "
             f"q{r * 0.8} {-r * 0.2} {r * 0.9} {r * 0.6} q{r * 0.5} {r * 0.7} {-r * 0.2} {r * 1.1} q{-r * 0.6} {r * 0.4} {-r * 1.2} {r * 0.1} "
             f"q{-r * 0.6} {r * 0.1} {-r * 0.8} {-r * 0.4} Z")
    return (fill(bumps, PAPER) + stroke(bumps, w=2.0)
            + stroke(f"M{x} {foot} v{-trunk - r * 0.3}", w=2.0)
            + hatch(x + r * 0.2, cy - r * 0.2, x + r * 0.6, cy + r * 0.6, 3, -2.5, 2.5, 1.1))


def conifer(x, foot, w, h):
    top = foot - h
    d = (f"M{x} {top} L{x - w * 0.3} {top + h * 0.35} L{x - w * 0.15} {top + h * 0.35} L{x - w * 0.42} {top + h * 0.68} "
         f"L{x - w * 0.2} {top + h * 0.68} L{x - w / 2} {foot - 4} L{x + w / 2} {foot - 4} L{x + w * 0.2} {top + h * 0.68} "
         f"L{x + w * 0.42} {top + h * 0.68} L{x + w * 0.15} {top + h * 0.35} L{x + w * 0.3} {top + h * 0.35} Z")
    return fill(d, PAPER) + stroke(d, w=1.9) + stroke(f"M{x} {foot - 4} v4", w=2.0) + hatch(x + 1, top + h * 0.4, x + w * 0.3, foot - 6, 3, 2.5, -1.5, 1.1)


def tuft(x, foot, h, color=INK, w=1.6):
    return stroke(f"M{x - 1} {foot} Q{x - 2} {foot - h * 0.5} {x - 6} {foot - h * 0.7} M{x} {foot} Q{x + 1} {foot - h * 0.6} {x} {foot - h} "
                  f"M{x + 1} {foot} Q{x + 2} {foot - h * 0.5} {x + 6} {foot - h * 0.7}", color, w)


def waves(x, y, w, n, color=WATER, sw=1.8, gap=5.0):
    out = []
    for i in range(n):
        yy = y + i * gap
        xx = x + (i % 2) * 3
        out.append(f"M{xx} {yy} q{w / 4} -3 {w / 2} 0 t{w / 2} 0")
    return stroke(" ".join(out), color, sw)


def skull(x, y, s, color=INK):
    return (fill(f"M{x - s} {y} a{s} {s} 0 1 1 {2 * s} 0 v{s * 0.6} h{-s * 0.4} v{s * 0.5} h{-s * 1.2} v{-s * 0.5} h{-s * 0.4} Z", PAPER)
            + stroke(f"M{x - s} {y} a{s} {s} 0 1 1 {2 * s} 0 v{s * 0.6} h{-s * 0.4} v{s * 0.5} h{-s * 1.2} v{-s * 0.5} h{-s * 0.4} Z", color, 1.8)
            + fill(f"M{x - s * 0.55} {y} a{s * 0.28} {s * 0.28} 0 1 0 0.1 0 Z M{x + s * 0.55} {y} a{s * 0.28} {s * 0.28} 0 1 0 0.1 0 Z", color))


def pieces():
    p = {}
    p["camp"] = tent(22, 52, 26, 26) + tent(44, 54, 20, 19) + stroke("M30 60 l8 -4 M30 56 l8 4", w=1.6) + fill("M34 55 c-3 -2 -2 -5 0 -8 c1 3 3 3 2 6 Z", RED) + stroke("M22 23 v-10", w=1.8) + fill("M22 13 l9 3 l-9 3 Z", RED) + stroke("M8 56 H58", w=1.5, opacity=0.6)
    p["watch"] = (stroke("M24 58 L28 22 M40 58 L36 22", w=2.6) + stroke("M25 50 L39 38 M25 38 L39 50 M26 30 L38 30", w=1.6)
                  + fill("M20 22 H44 V16 H20 Z", PAPER) + stroke("M20 22 H44 V16 H20 Z", w=2.2)
                  + fill("M18 16 L32 4 L46 16 Z", PAPER) + stroke("M17 16 L32 3 L47 16 Z", w=2.2) + hatch(34, 7, 44, 15, 3, -2, 3, 1.1))
    stakes = " ".join(f"M{x} 56 V40 l2 -4 l2 4 V56" for x in range(6, 58, 6))
    p["fort"] = fill("M6 56 V40 H58 V56 Z", PAPER) + stroke(stakes, w=1.6) + stroke("M5 56 H59", w=2.2) + tower(24, 56, 16, 36, flag=True)
    p["town"] = house(6, 56, 16, 14, 9) + house(40, 56, 18, 16, 10) + tower(23, 56, 14, 30) + stroke("M30 22 v-6 M27 19 h6", w=1.6)
    p["muster"] = (tent(20, 56, 22, 20) + tent(46, 56, 18, 16)
                   + stroke("M10 50 L40 6 M54 50 L24 6", w=2.0) + stroke("M37 6 l6 -4 l-1 7 Z M27 6 l-6 -4 l1 7 Z", w=1.6, fill=INK)
                   + stroke("M32 30 V4", w=1.8) + fill("M32 4 h14 l-4 5 l4 5 h-14 Z", RED) + stroke("M32 4 h14 l-4 5 l4 5 h-14", w=1.4))
    crown = "M20 14 L22 4 L27 10 L32 2 L37 10 L42 4 L44 14 Z"
    p["seat"] = (fill("M10 60 V30 H54 V60 Z", PAPER) + stroke("M10 60 V30 H54 V60", w=2.6)
                 + stroke(" ".join(f"M{10 + i * 6} 30 v-4 h4 v4" for i in range(8)), w=1.8)
                 + tower(4, 60, 13, 40) + tower(47, 60, 13, 40)
                 + fill("M26 60 V48 a6 6 0 0 1 12 0 V60 Z", INK) + stroke("M32 30 V18", w=1.8)
                 + fill(crown, RED) + stroke(crown, w=1.8) + hatch(44, 34, 44, 58, 5, -3, 3, 1.1))
    p["lair"] = (fill("M4 58 Q14 12 32 10 Q52 12 60 58 Z", PAPER) + stroke("M4 58 Q14 12 32 10 Q52 12 60 58")
                 + fill("M18 58 Q20 30 32 28 Q44 30 46 58 Z", INK) + hatch(44, 18, 56, 52, 6, -3, 3, 1.2)
                 + skull(32, 46, 6, PAPER) + stroke("M10 60 l8 -4 M50 56 l6 4", w=1.6))
    p["ruin"] = (fill("M8 58 V30 l6 -6 l4 8 l5 -10 V58 Z M34 58 V36 l5 4 l4 -8 l6 6 l4 -2 V58 Z", PAPER)
                 + stroke("M8 58 V30 l6 -6 l4 8 l5 -10 V58 M34 58 V36 l5 4 l4 -8 l6 6 l4 -2 V58")
                 + stroke("M12 40 h6 M12 48 h6 M38 46 h8 M27 58 l3 -4 l3 4", w=1.4) + stroke("M4 60 H60", w=1.6))
    p["open"] = circle(32, 32, 7, w=2.6) + fill("M30 32 a2 2 0 1 0 4 0 a2 2 0 1 0 -4 0 Z")
    p["fog"] = (circle(32, 32, 20, w=2.0, dash="4 4", fill_color=PAPER)
                + stroke("M25 25 q0 -8 7 -8 q8 0 8 7 q0 5 -6 7 q-2 1 -2 5 v2", w=3.0) + fill("M30 45 a2.2 2.2 0 1 0 4.4 0 a2.2 2.2 0 1 0 -4.4 0 Z"))
    flame = "M32 58 C16 56 14 40 24 30 C24 38 28 40 30 38 C26 28 32 16 40 8 C38 20 50 26 50 40 C50 52 42 58 32 58 Z"
    p["fire"] = fill(flame, RED) + stroke(flame, w=2.0) + fill("M32 56 C26 54 25 46 30 42 C31 46 34 46 36 44 C40 48 40 55 32 56 Z", "#d9893a")
    p["ring"] = stroke("M44 8 C60 14 62 40 48 54 C34 64 12 58 7 40 C3 24 16 6 34 5 C40 5 46 8 50 12", WHITE, 3.4)
    p["flag"] = stroke("M18 60 V6", WHITE, 3.0) + fill("M19 7 C30 3 36 13 50 8 V30 C36 35 30 25 19 29 Z", WHITE) + stroke("M19 7 C30 3 36 13 50 8 V30 C36 35 30 25 19 29 Z", INK, 1.6) + stroke("M18 60 V6", INK, 1.2)
    p["patrol"] = (stroke("M12 52 L48 12 M52 52 L16 12", w=3.0) + stroke("M8 44 l12 12 M56 44 l-12 12", w=3.0)
                   + fill("M46 8 l8 -2 l-2 8 Z M18 8 l-8 -2 l2 8 Z", INK))
    p["ford"] = waves(14, 22, 36, 4, WATER, 2.4, 7.0)
    p["dot"] = fill("M2 32 a30 30 0 1 0 60 0 a30 30 0 1 0 -60 0 Z", WHITE)
    p["mountain"] = peak(32, 58, 52, 48)
    p["peaks"] = peak(18, 58, 30, 30) + peak(42, 58, 36, 46) + peak(24, 60, 22, 18, False)
    p["hill"] = fill("M4 54 Q32 20 60 54 Z", PAPER) + stroke("M4 54 Q32 20 60 54") + hatch(38, 34, 54, 50, 4, -4, 2.5, 1.2)
    p["tree"] = leafy(32, 58, 15, 9)
    p["pine"] = conifer(32, 60, 30, 52)
    p["forest"] = conifer(18, 52, 20, 34) + leafy(42, 54, 10, 6) + conifer(30, 62, 22, 36) + leafy(52, 62, 8, 5)
    p["marsh"] = waves(6, 46, 22, 2, WATER, 1.4, 5) + waves(34, 52, 22, 2, WATER, 1.4, 5) + tuft(20, 44, 14) + tuft(40, 48, 12) + tuft(30, 36, 10)
    p["rocks"] = (fill("M8 54 l4 -14 l10 -4 l8 10 l-2 8 Z M30 56 l4 -10 l8 -4 l10 6 l2 8 Z", PAPER)
                  + stroke("M8 54 l4 -14 l10 -4 l8 10 l-2 8 Z M30 56 l4 -10 l8 -4 l10 6 l2 8 Z", w=2.0) + hatch(24, 42, 28, 52, 3, -3, 2, 1.1))
    p["grass"] = tuft(20, 50, 14) + tuft(36, 54, 18) + tuft(48, 48, 10)
    lake = "M8 36 C8 20 30 14 44 18 C58 22 60 40 48 48 C36 56 10 52 8 36 Z"
    p["lake"] = fill(lake, PAPER) + stroke(lake, WATER, 2.2) + waves(20, 30, 20, 3, WATER, 1.3, 6)
    p["mound"] = fill("M4 56 Q32 34 60 56 Z", PAPER) + stroke("M4 56 Q32 34 60 56") + stroke("M29 45 V28 q3 -4 6 0 V45", w=2.0) + hatch(40, 48, 54, 55, 3, -3, 2, 1.1)
    p["bones"] = skull(32, 30, 10) + stroke("M14 56 L50 44 M14 44 L50 56", w=3.0)
    p["deadtree"] = stroke("M32 60 V28 M32 40 L20 26 M32 34 L44 20 M20 26 L14 22 M20 26 L20 16 M44 20 L50 18 M44 20 L42 10 M32 28 L30 12", w=2.2)
    p["pines"] = conifer(16, 58, 20, 36) + conifer(34, 56, 24, 46) + conifer(50, 60, 18, 30)
    rose = []
    for i in range(8):
        a = i * math.pi / 4 - math.pi / 2
        r = 58 if i % 2 == 0 else 34
        x, y = 64 + r * math.cos(a), 64 + r * math.sin(a)
        l = a - math.pi / 2
        lx, ly = 64 + 8 * math.cos(l), 64 + 8 * math.sin(l)
        rx, ry = 64 - 8 * math.cos(l), 64 - 8 * math.sin(l)
        rose.append(fill(f"M{lx:.1f} {ly:.1f} L{x:.1f} {y:.1f} L64 64 Z", INK))
        rose.append(fill(f"M64 64 L{x:.1f} {y:.1f} L{rx:.1f} {ry:.1f} Z", PAPER))
        rose.append(stroke(f"M{lx:.1f} {ly:.1f} L{x:.1f} {y:.1f} L{rx:.1f} {ry:.1f}", w=1.6))
    p["compass"] = (circle(64, 64, 40, w=1.6) + circle(64, 64, 44, w=1.0) + "".join(rose)
                    + fill("M58 64 a6 6 0 1 0 12 0 a6 6 0 1 0 -12 0 Z", RED))
    p["birch"] = stroke("M32 60 V18", w=3.0) + stroke("M30 26 h4 M30 36 h4 M30 46 h4", w=1.2) + leafy(32, 40, 11, 0)
    p["field"] = stroke("M6 30 L58 24 M6 38 L58 32 M6 46 L58 40 M6 54 L58 48", w=1.4) + stroke("M6 30 V54 M58 24 V48", w=1.8)
    p["stones"] = (stroke("M12 56 V40 q3 -4 6 0 V56 M28 56 V34 q3 -4 6 0 V56 M44 56 V40 q3 -4 6 0 V56", w=2.0)
                   + stroke("M8 34 H54", w=2.2) + stroke("M6 58 H58", w=1.4))
    p["reeds"] = (stroke("M20 58 V24 M28 58 V18 M36 58 V26 M44 58 V30", w=1.6)
                  + fill("M18 24 h4 v10 h-4 Z M26 18 h4 v10 h-4 Z M34 26 h4 v9 h-4 Z", INK) + waves(10, 56, 40, 1, WATER, 1.4))
    p["hills"] = (fill("M2 56 Q20 30 38 56 Z M26 56 Q44 26 62 56 Z", PAPER)
                  + stroke("M2 56 Q20 30 38 56 M26 56 Q44 26 62 56") + hatch(48, 40, 58, 54, 3, -3, 2, 1.1) + hatch(24, 44, 32, 54, 2, -3, 2, 1.1))
    p["cross"] = stroke("M14 14 L50 50 M50 14 L14 50", RED, 4.0)
    return p


def main() -> None:
    p = pieces()
    body = []
    for row, names in enumerate(LAYOUT):
        for col, name in enumerate(names):
            if name is None:
                continue
            body.append(f'<g transform="translate({col * C} {row * C})">{p[name]}</g>')
    svg = (f'<svg xmlns="http://www.w3.org/2000/svg" width="{COLS * C}" height="{ROWS * C}" viewBox="0 0 {COLS * C} {ROWS * C}">\n'
           + "\n".join(body) + "\n</svg>\n")
    OUT.write_text(svg)
    print(f"{OUT.relative_to(ROOT)}: {sum(n is not None for r in LAYOUT for n in r)} pieces")


if __name__ == "__main__":
    main()

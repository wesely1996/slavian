#!/usr/bin/env python3
"""Generates Slavian's first set of art as SVG (docs/art-style.md).

Every asset is built from the same palette and the same few rules (a dark
outline, flat fills with one highlight, a soft ground shadow), so the set
stays consistent. Files go to client/art/generated/; client/art/art.json maps
art ids to files. Entries that point somewhere else (your own art) are never
touched, so you can replace any asset by pointing its id at your file.

    python3 tools/art/generate.py
"""
import itertools
import math
import sys
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
OUT_DIR = ROOT / "client" / "art" / "generated"
MANIFEST = ROOT / "client" / "art" / "art.json"
RES = "res://art/generated"

# --- Palette ---------------------------------------------------------------
INK = "#2b2118"          # every outline
SHADOW = "#2b2118"
P = {
    "grass": ("#7fa04a", "#9dbb5f"),
    "meadow": ("#a7b25a", "#c2c977"),
    "forest": ("#3f6b35", "#5a8a45"),
    "dark_forest": ("#22392a", "#355640"),
    "hill": ("#9a8455", "#b7a06c"),
    "rock": ("#7c776f", "#a6a097"),
    "snow": ("#eef3f5", "#ffffff"),
    "ice": ("#cfdfe6", "#e9f2f5"),
    "water": ("#3f7f9e", "#6aa6c2"),
    "deep": ("#2a5873", "#3f7f9e"),
    "swamp": ("#5e6b45", "#76845a"),
    "mud": ("#5a6a55", "#6f8170"),
    "sand": ("#c8ad6a", "#dcc68a"),
    "hallow": ("#9e8a86", "#bba7a2"),
    "wood": ("#8b5a2b", "#b07a45"),
    "thatch": ("#c9a55a", "#e3c27a"),
    "roof": ("#b5452f", "#d26a4c"),
    "stone": ("#a39d93", "#c8c2b8"),
    "wall": ("#ede4cf", "#fbf6ea"),
    "gold": ("#e2b33c", "#f6d572"),
    "ember": ("#e8642c", "#ffb347"),
    "iron": ("#5d6672", "#8d98a6"),
    "cloth": ("#f4f1ea", "#ffffff"),
    "red": ("#a83a2c", "#cf5a44"),
    "night": ("#1f1a2a", "#3a3150"),
    "bone": ("#e6dcc2", "#f6efdc"),
}
STROKE = 4
# SVGs are imported at twice their size, so the map stays sharp when zoomed in.
IMPORT_SCALE = 2.0


def fmt(v):
    return f"{v:.1f}".rstrip("0").rstrip(".")


def pts(points):
    return " ".join(f"{fmt(x)},{fmt(y)}" for x, y in points)


# Gradient ids, unique across pieces so one can be drawn inside another.
GRADIENT_IDS = itertools.count()


class Svg:
    def __init__(self, w=128, h=128):
        self.w, self.h = w, h
        self.parts = []
        self.defs = []

    def lin(self, stops, x1=0, y1=0, x2=0, y2=1):
        """A linear gradient (in the shape's own box, 0-1) to fill with:
        stops are (offset, colour) or (offset, colour, opacity)."""
        gid = f"g{next(GRADIENT_IDS)}"
        self.defs.append(f'<linearGradient id="{gid}" x1="{x1}" y1="{y1}" x2="{x2}" y2="{y2}">{self._stops(stops)}</linearGradient>')
        return f"url(#{gid})"

    def rad(self, stops, cx=0.5, cy=0.5, r=0.5, fx=None, fy=None):
        gid = f"g{next(GRADIENT_IDS)}"
        focus = f' fx="{fx}" fy="{fy}"' if fx is not None else ""
        self.defs.append(f'<radialGradient id="{gid}" cx="{cx}" cy="{cy}" r="{r}"{focus}>{self._stops(stops)}</radialGradient>')
        return f"url(#{gid})"

    @staticmethod
    def _stops(stops):
        out = []
        for stop in stops:
            opacity = f' stop-opacity="{stop[2]}"' if len(stop) > 2 else ""
            out.append(f'<stop offset="{stop[0]}" stop-color="{stop[1]}"{opacity}/>')
        return "".join(out)

    def add(self, s):
        self.parts.append(s)
        return self

    def poly(self, points, fill, stroke=INK, sw=STROKE, opacity=1):
        return self.add(f'<polygon points="{pts(points)}" fill="{fill}" stroke="{stroke}" stroke-width="{sw}" stroke-linejoin="round" opacity="{opacity}"/>')

    def path(self, d, fill, stroke=INK, sw=STROKE, opacity=1, cap="round"):
        return self.add(f'<path d="{d}" fill="{fill}" stroke="{stroke}" stroke-width="{sw}" stroke-linejoin="round" stroke-linecap="{cap}" opacity="{opacity}"/>')

    def circle(self, cx, cy, r, fill, stroke=INK, sw=STROKE, opacity=1):
        return self.add(f'<circle cx="{fmt(cx)}" cy="{fmt(cy)}" r="{fmt(r)}" fill="{fill}" stroke="{stroke}" stroke-width="{sw}" opacity="{opacity}"/>')

    def ellipse(self, cx, cy, rx, ry, fill, stroke=INK, sw=STROKE, opacity=1):
        return self.add(f'<ellipse cx="{fmt(cx)}" cy="{fmt(cy)}" rx="{fmt(rx)}" ry="{fmt(ry)}" fill="{fill}" stroke="{stroke}" stroke-width="{sw}" opacity="{opacity}"/>')

    def rect(self, x, y, w, h, fill, stroke=INK, sw=STROKE, rx=0, opacity=1):
        return self.add(f'<rect x="{fmt(x)}" y="{fmt(y)}" width="{fmt(w)}" height="{fmt(h)}" rx="{fmt(rx)}" fill="{fill}" stroke="{stroke}" stroke-width="{sw}" stroke-linejoin="round" opacity="{opacity}"/>')

    def line(self, x1, y1, x2, y2, stroke=INK, sw=STROKE, opacity=1):
        # A gradient sized to the shape's box has nothing to span on a level
        # or upright line, and SVG then draws nothing: use its middle colour.
        if stroke.startswith("url(") and (x1 == x2 or y1 == y2):
            stroke = "#e6dcc2"
        return self.add(f'<line x1="{fmt(x1)}" y1="{fmt(y1)}" x2="{fmt(x2)}" y2="{fmt(y2)}" stroke="{stroke}" stroke-width="{sw}" stroke-linecap="round" opacity="{opacity}"/>')

    def shadow(self, cx, cy, rx, ry=None):
        return self.ellipse(cx, cy, rx, ry if ry is not None else rx * 0.28, SHADOW, stroke="none", sw=0, opacity=0.25)

    def embed(self, other, x, y, scale=1.0):
        """Draws another piece inside this one, its top left at (x, y)."""
        self.defs.extend(other.defs)
        body = "".join(other.parts)
        return self.add(f'<g transform="translate({fmt(x)},{fmt(y)}) scale({scale})">{body}</g>')

    def text(self):
        body = "\n  ".join(([f"<defs>{''.join(self.defs)}</defs>"] if self.defs else []) + self.parts)
        return f'<svg xmlns="http://www.w3.org/2000/svg" width="{self.w}" height="{self.h}" viewBox="0 0 {self.w} {self.h}">\n  {body}\n</svg>\n'


# --- Shared pieces -----------------------------------------------------------


def tuft(s, x, y, color=INK, size=8):
    s.path(f"M{fmt(x - size * 0.6)},{fmt(y)} L{fmt(x - size * 0.3)},{fmt(y - size)} M{fmt(x)},{fmt(y)} L{fmt(x)},{fmt(y - size * 1.2)} M{fmt(x + size * 0.6)},{fmt(y)} L{fmt(x + size * 0.3)},{fmt(y - size)}", "none", stroke=color, sw=2.5)


def icon(kind):
    """Line icons for buttons: white strokes the theme tints."""
    s = Svg(64, 64)
    W = "#ffffff"

    def stroke(d, sw=4.5):
        s.path(d, "none", stroke=W, sw=sw)

    if kind == "back":
        stroke("M38,14 L20,32 L38,50", 6)
    elif kind == "map":
        stroke("M8,16 L24,10 L40,16 L56,10 L56,48 L40,54 L24,48 L8,54 Z")
        stroke("M24,10 L24,48 M40,16 L40,54", 3)
    elif kind == "village":
        stroke("M10,30 L32,12 L54,30")
        stroke("M16,26 L16,52 L48,52 L48,26")
        stroke("M27,52 L27,38 L37,38 L37,52", 3.5)
    elif kind == "inbox":
        stroke("M8,16 L56,16 L56,48 L8,48 Z")
        stroke("M8,18 L32,36 L56,18", 3.5)
    elif kind == "chat":
        stroke("M10,14 L54,14 L54,42 L28,42 L16,54 L18,42 L10,42 Z")
        stroke("M20,24 L44,24 M20,32 L38,32", 3.5)
    elif kind == "threat":
        stroke("M14,50 L46,18 M40,14 L50,24 M18,40 L24,46")
        stroke("M50,50 L18,18 M24,14 L14,24 M46,40 L40,46")
    elif kind == "terraform":
        # A spade in the earth, a sapling beside it.
        stroke("M20,10 L20,36", 4.5)
        stroke("M12,36 L28,36 L26,50 Q20,56 14,50 Z", 4)
        stroke("M14,10 L26,10", 4)
        stroke("M8,56 L56,56", 3.5)
        stroke("M44,56 L44,30", 4)
        stroke("M44,40 Q34,36 36,26 Q44,28 44,36", 3.5)
        stroke("M44,34 Q54,30 54,20 Q46,22 44,30", 3.5)
    elif kind == "build":
        stroke("M12,52 L36,28", 6)
        stroke("M28,12 L46,8 L56,26 L40,34 Z", 4)
    elif kind == "troops":
        stroke("M14,12 L50,12 L50,30 Q50,48 32,56 Q14,48 14,30 Z")
        stroke("M32,20 L32,46 M22,30 L42,30", 3.5)
    elif kind == "caravan":
        stroke("M8,40 L50,40 L50,24 L8,24 Z")
        stroke("M50,32 L58,32", 3.5)
        s.circle(18, 46, 6, "none", stroke=W, sw=4)
        s.circle(40, 46, 6, "none", stroke=W, sw=4)
    elif kind == "research":
        stroke("M32,16 Q20,10 8,14 L8,50 Q20,46 32,52 Q44,46 56,50 L56,14 Q44,10 32,16 Z")
        stroke("M32,16 L32,52", 3)
    elif kind == "clock":
        s.circle(32, 32, 22, "none", stroke=W, sw=4.5)
        stroke("M32,18 L32,32 L42,38", 4)
    elif kind == "play":
        # Crossed spears: off to the fight.
        stroke("M12,52 L48,16 M40,14 L50,14 L50,24")
        stroke("M52,52 L16,16 M14,24 L14,14 L24,14")
    elif kind == "profile":
        s.circle(32, 22, 10, "none", stroke=W, sw=4.5)
        stroke("M12,54 Q14,36 32,36 Q50,36 52,54")
    elif kind == "settings":
        # Three sliders.
        stroke("M10,18 L54,18 M10,32 L54,32 M10,46 L54,46", 3.5)
        for x, y in ((22, 18), (42, 32), (28, 46)):
            s.circle(x, y, 5.5, "none", stroke=W, sw=4)
    elif kind == "help":
        s.circle(32, 32, 22, "none", stroke=W, sw=4.5)
        stroke("M25,25 Q25,17 32,17 Q40,17 40,25 Q40,31 32,34 L32,39", 4)
        s.circle(32, 46, 1.5, W, stroke=W, sw=3)
    elif kind == "info":
        # An "i" in a ring: hold it to read more.
        s.circle(32, 32, 22, "none", stroke=W, sw=4.5)
        s.circle(32, 20, 1.5, W, stroke=W, sw=3.5)
        stroke("M32,28 L32,44", 4.5)
    elif kind == "coin":
        # An old coin with a square hole: the server's costs, giving.
        s.circle(32, 32, 22, "none", stroke=W, sw=4.5)
        s.rect(26, 26, 12, 12, "none", stroke=W, sw=4)
    elif kind == "lock":
        # A padlock: privacy.
        s.rect(16, 28, 32, 24, "none", stroke=W, sw=4.5, rx=4)
        stroke("M22,28 L22,20 Q22,10 32,10 Q42,10 42,20 L42,28", 4.5)
        stroke("M32,37 L32,43", 4.5)
    elif kind == "music":
        # Two notes on a beam: music and sound.
        stroke("M24,44 L24,14 L48,10 L48,40", 4.5)
        s.circle(19, 45, 6, W, stroke="none", sw=0)
        s.circle(43, 41, 6, W, stroke="none", sw=0)
    elif kind == "credits":
        # A quill over the line it wrote: who made the game.
        stroke("M50,10 Q30,14 20,36 L16,48 L28,44 Q46,32 50,10 Z", 4)
        stroke("M16,48 L28,30", 3)
        stroke("M10,56 L54,56", 3.5)
    elif kind == "attack":
        # A sword: how hard a unit strikes.
        stroke("M46,8 L52,14 L26,40 L20,34 Z", 4)
        stroke("M14,34 L28,48", 4.5)
        stroke("M20,42 L10,52", 5)
    elif kind == "defense":
        # A plain shield: its armor.
        stroke("M14,12 L50,12 L50,30 Q50,48 32,56 Q14,48 14,30 Z")
    elif kind == "health":
        # A heart: how much it takes to fell one.
        stroke("M32,52 L12,32 Q4,22 12,14 Q22,6 32,18 Q42,6 52,14 Q60,22 52,32 Z")
    elif kind == "speed":
        # Two chevrons: how fast it marches.
        stroke("M12,14 L30,32 L12,50", 5)
        stroke("M32,14 L50,32 L32,50", 5)
    elif kind == "quit":
        # An open door and the way out.
        stroke("M30,10 L12,10 L12,54 L30,54", 4.5)
        stroke("M24,32 L54,32 M44,22 L54,32 L44,42", 4.5)
    return s


UI_ICONS = ["back", "map", "village", "inbox", "chat", "threat", "terraform", "build", "troops", "caravan", "research", "clock", "play", "profile", "settings", "help", "credits", "quit", "info", "coin", "lock", "music", "attack", "defense", "health", "speed"]


# --- Map features: shaded, outline-free, lit from the upper left ------------------
# Drawn over the ground by MapFeatures (client/scripts/map/map_features.gd),
# several to a hex; each one's foot is at the bottom centre of its picture.

def soft_shadow(s, cx, cy, rx, ry, strength=0.38):
    s.ellipse(cx, cy, rx, ry, s.rad([(0, "#000000", strength), (1, "#000000", 0)]), stroke="none", sw=0)


def conifer(s, x, foot, w, h, colors, tiers=3):
    """A pine: tiers of needles, lit on the left."""
    soft_shadow(s, x + w * 0.1, foot - 2, w * 0.42, w * 0.12)
    s.rect(x - w * 0.06, foot - h * 0.22, w * 0.12, h * 0.2, s.lin([(0, "#7a5636"), (1, "#3b2817")], 0, 0, 1, 0), stroke="none", sw=0)
    light, mid, dark = colors
    for i in range(tiers):
        top = foot - h + i * h * 0.24
        bottom = foot - h * 0.18 - (tiers - 1 - i) * h * 0.16
        half = w * (0.26 + 0.12 * i)
        fill = s.lin([(0, light), (0.45, mid), (1, dark)], 0, 0, 1, 0)
        s.path(f"M{fmt(x)},{fmt(top)} Q{fmt(x - half * 0.35)},{fmt((top + bottom) / 2)} {fmt(x - half)},{fmt(bottom)} "
               f"Q{fmt(x)},{fmt(bottom + h * 0.05)} {fmt(x + half)},{fmt(bottom)} Q{fmt(x + half * 0.35)},{fmt((top + bottom) / 2)} {fmt(x)},{fmt(top)} Z",
               fill, stroke="none", sw=0)
        s.path(f"M{fmt(x - half * 0.92)},{fmt(bottom - 1)} Q{fmt(x)},{fmt(bottom + h * 0.035)} {fmt(x + half * 0.92)},{fmt(bottom - 1)}",
               "none", stroke="#000000", sw=1.6, opacity=0.18)


def f_pine():
    s = Svg(64, 96)
    conifer(s, 32, 92, 56, 88, ("#7f9a52", "#4f6b37", "#2b3f24"))
    return s


def f_dark_pine():
    s = Svg(56, 100)
    conifer(s, 28, 96, 46, 94, ("#56705a", "#2f4634", "#18251c"), tiers=4)
    return s


def f_oak():
    s = Svg(72, 80)
    soft_shadow(s, 40, 74, 28, 7)
    s.path("M33,76 L35,52 L39,52 L41,76 Z", s.lin([(0, "#7a5636"), (1, "#3b2817")], 0, 0, 1, 0), stroke="none", sw=0)
    for cx, cy, r, depth in [(48, 34, 17, 0.35), (24, 36, 16, 0.3), (36, 22, 18, 0), (34, 44, 17, 0.1)]:
        fill = s.rad([(0, "#9cb468"), (0.55, "#5f7f3d"), (1, "#2f4526")], 0.36, 0.32, 0.75)
        s.circle(cx, cy, r, fill, stroke="none", sw=0)
        if depth:
            s.circle(cx, cy, r, "#000000", stroke="none", sw=0, opacity=depth * 0.35)
    return s


def mountain_body(s, x, foot, w, h, snowline=0.42):
    soft_shadow(s, x + w * 0.08, foot - 3, w * 0.5, w * 0.11, 0.42)
    top = (x - w * 0.04, foot - h)
    left, right = (x - w / 2, foot), (x + w / 2, foot)
    ridge = (x + w * 0.06, foot - h * 0.25)
    s.poly([left, top, ridge, (x, foot)], s.lin([(0, "#c4bdaf"), (1, "#8c867b")], 0, 0, 0, 1), stroke="none", sw=0)
    s.poly([top, right, (x, foot), ridge], s.lin([(0, "#6f6a61"), (1, "#4a4640")], 0, 0, 1, 1), stroke="none", sw=0)
    for f1, f2 in [(0.3, 0.7), (0.55, 0.45)]:
        a = (top[0] + (left[0] - top[0]) * f1, top[1] + (left[1] - top[1]) * f1)
        s.line(a[0], a[1], a[0] + w * 0.1, a[1] + h * 0.2 * f2, stroke="#5e5a52", sw=1.6, opacity=0.45)
    snow_left = (top[0] + (left[0] - top[0]) * snowline, top[1] + (left[1] - top[1]) * snowline)
    snow_right = (top[0] + (right[0] - top[0]) * snowline * 0.9, top[1] + (right[1] - top[1]) * snowline * 0.9)
    snow_mid = (top[0] + (ridge[0] - top[0]) * snowline * 1.1, top[1] + (ridge[1] - top[1]) * snowline * 1.1)
    s.poly([top, snow_left, (snow_left[0] + w * 0.07, snow_left[1] - h * 0.05), snow_mid], s.lin([(0, "#ffffff"), (1, "#dfe6ea")], 0, 0, 0, 1), stroke="none", sw=0)
    s.poly([top, snow_mid, (snow_mid[0] + w * 0.08, snow_mid[1] - h * 0.03), snow_right], s.lin([(0, "#c7d1d8"), (1, "#a3b0b9")], 0, 0, 1, 1), stroke="none", sw=0)
    # The foot fades into the ground.
    s.rect(left[0], foot - h * 0.16, w, h * 0.16, s.lin([(0, "#7b766c", 0), (1, "#7b766c", 0.85)], 0, 0, 0, 1), stroke="none", sw=0)


def f_mountain():
    s = Svg(160, 128)
    mountain_body(s, 76, 122, 150, 116)
    return s


def f_peak():
    s = Svg(100, 80)
    mountain_body(s, 50, 76, 92, 66, snowline=0.3)
    return s


def f_hill():
    s = Svg(128, 64)
    soft_shadow(s, 70, 56, 56, 8, 0.3)
    s.path("M6,60 Q30,14 64,10 Q100,12 122,60 Z", s.rad([(0, "#b8ae76"), (0.5, "#8f875a"), (1, "#5d583c")], 0.38, 0.3, 0.8), stroke="none", sw=0)
    s.path("M40,30 Q58,18 80,20", "none", stroke="#d6cd94", sw=2.5, opacity=0.35)
    s.rect(0, 46, 128, 18, s.lin([(0, "#8e8657", 0), (1, "#8e8657", 0.9)], 0, 0, 0, 1), stroke="none", sw=0)
    return s


def f_reeds():
    s = Svg(48, 48)
    s.ellipse(24, 42, 18, 4, "#9cc0cc", stroke="none", sw=0, opacity=0.35)
    for x0, lean, h, c in [(14, -6, 30, "#6e7b40"), (20, -2, 36, "#8a9a52"), (26, 3, 34, "#5c6a35"), (32, 7, 28, "#7d8a4a"), (23, 0, 24, "#9aa860")]:
        s.path(f"M{x0},{42} Q{x0 + lean * 0.3},{42 - h * 0.6} {x0 + lean},{42 - h}", "none", stroke=c, sw=2)
    for x0, y0 in [(19, 9), (28, 11)]:
        s.ellipse(x0, y0, 2, 5, "#6b4a2e", stroke="none", sw=0)
    return s


def f_grass():
    s = Svg(40, 28)
    for x0, lean, h, c in [(12, -5, 18, "#7f8f48"), (17, -1, 24, "#a3ad62"), (22, 3, 20, "#8c9a50"), (27, 6, 15, "#b2b56a")]:
        s.path(f"M{x0},26 Q{x0 + lean * 0.3},{26 - h * 0.6} {x0 + lean},{26 - h}", "none", stroke=c, sw=2.2)
    return s


def f_bush():
    s = Svg(44, 32)
    soft_shadow(s, 24, 28, 18, 4, 0.3)
    for cx, cy, r in [(15, 20, 9), (29, 19, 10), (22, 13, 9)]:
        s.circle(cx, cy, r, s.rad([(0, "#97ae63"), (0.6, "#5c7a3c"), (1, "#30462a")], 0.35, 0.3, 0.75), stroke="none", sw=0)
    return s


def f_ice():
    s = Svg(72, 60)
    soft_shadow(s, 38, 54, 28, 5, 0.25)
    s.poly([(10, 54), (22, 18), (34, 30), (40, 54)], s.lin([(0, "#ffffff"), (1, "#c9d8df")], 0, 0, 1, 1), stroke="none", sw=0)
    s.poly([(22, 18), (30, 6), (44, 28), (34, 30)], s.lin([(0, "#f4f8fa"), (1, "#b9cbd4")], 0, 0, 1, 1), stroke="none", sw=0)
    s.poly([(34, 30), (44, 28), (62, 54), (40, 54)], s.lin([(0, "#a8bcc7"), (1, "#7f96a3")], 0, 0, 1, 1), stroke="none", sw=0)
    return s


def f_blossom():
    """Hallowed meadow: pale grass starred with white and gold flowers (low,
    so it never passes for a stone idol or anything else to act on)."""
    s = Svg(48, 32)
    soft_shadow(s, 24, 28, 18, 3, 0.25)
    for x, h in ((10, 14), (18, 18), (26, 15), (34, 19), (40, 12)):
        s.path(f"M{x},28 Q{x - 2},{28 - h * 0.6} {x + 1},{28 - h}", "none", stroke="#8fa45a", sw=2)
    for x, y, c in ((12, 14, "#fbf6ea"), (24, 10, "#f6d572"), (35, 12, "#fbf6ea"), (30, 20, "#fbf6ea"), (18, 21, "#f6d572")):
        s.circle(x, y, 2.6, c, stroke="none", sw=0)
    return s


FEATURES = {
    "pine": f_pine, "dark_pine": f_dark_pine, "oak": f_oak, "mountain": f_mountain, "peak": f_peak,
    "hill": f_hill, "reeds": f_reeds, "grass": f_grass, "bush": f_bush, "ice": f_ice, "blossom": f_blossom,
}


# --- Shaded pieces: three-quarter view, lit from the upper left, no outlines ------

ROOFS = {
    "thatch": ("#d6b46e", "#a8854a", "#6b5229"),
    "red": ("#c9714f", "#9a4733", "#5e281c"),
    "slate": ("#7d8794", "#59626d", "#363d45"),
    "wood": ("#9a6d43", "#6e4b2c", "#432c19"),
}
WALLS = {
    "wood": ("#b78d5e", "#8c6640", "#594027"),
    "plaster": ("#f0e8d5", "#d0c5ae", "#958a76"),
    "stone": ("#c9c3b7", "#9d978c", "#6a655d"),
}
GLOW = "#f3c46a"
EDGE = "#1d1813"


def house(s, x, foot, w, h, roof="thatch", wall="wood", door=True, windows=1):
    """A gabled house facing the viewer, its right side going back."""
    d = w * 0.42
    gable = w * 0.52
    rl, rm, rd = ROOFS[roof]
    wl, wm, wd = WALLS[wall]
    soft_shadow(s, x + d * 0.6, foot - 1, w * 0.62 + d * 0.3, w * 0.16, 0.4)
    # Side wall going back, in shadow.
    s.poly([(x + w / 2, foot), (x + w / 2 + d, foot - d * 0.45), (x + w / 2 + d, foot - h - d * 0.45), (x + w / 2, foot - h)],
           s.lin([(0, wm), (1, wd)], 0, 0, 1, 0), stroke="none", sw=0)
    # Front wall and gable, lit.
    s.poly([(x - w / 2, foot), (x - w / 2, foot - h), (x, foot - h - gable), (x + w / 2, foot - h), (x + w / 2, foot)],
           s.lin([(0, wl), (1, wm)], 0, 0, 1, 0), stroke="none", sw=0)
    # Roof plane over the side, eaves overhanging.
    o = w * 0.06
    s.poly([(x - o * 0.3, foot - h - gable - o), (x + d - o * 0.3, foot - h - gable - d * 0.45 - o),
            (x + w / 2 + d + o, foot - h - d * 0.45 + o), (x + w / 2 + o, foot - h + o)],
           s.lin([(0, rl), (0.55, rm), (1, rd)], 0, 0, 0.3, 1), stroke="none", sw=0)
    # The roof's front edge along the gable.
    s.path(f"M{fmt(x - w / 2 - o)},{fmt(foot - h + o)} L{fmt(x - o * 0.3)},{fmt(foot - h - gable - o)} L{fmt(x + w / 2 + o)},{fmt(foot - h + o)}",
           "none", stroke=rm, sw=max(2.0, w * 0.08))
    if door:
        s.rect(x - w * 0.12, foot - h * 0.62, w * 0.24, h * 0.62, "#3a2a1c", stroke="none", sw=0)
    for i in range(windows):
        wx = x + (w * 0.26 if i == 0 else -w * 0.3)
        s.rect(wx - w * 0.07, foot - h * 0.72, w * 0.14, h * 0.24, GLOW, stroke="none", sw=0, opacity=0.9)
    s.line(x - w / 2, foot, x + w / 2 + d, foot - d * 0.45, stroke=EDGE, sw=1.2, opacity=0.35)


def stakes(s, x0, x1, foot, h, gap=5.0):
    """A palisade of pointed stakes."""
    x = x0
    while x < x1:
        s.poly([(x, foot), (x, foot - h), (x + gap * 0.45, foot - h - gap * 0.7), (x + gap * 0.9, foot - h), (x + gap * 0.9, foot)],
               s.lin([(0, "#a8794a"), (1, "#5b3f25")], 0, 0, 1, 0), stroke="none", sw=0)
        x += gap
    s.rect(x0, foot - h * 0.55, x1 - x0, h * 0.1, "#4a3320", stroke="none", sw=0, opacity=0.7)


def wall(s, x0, x1, foot, h):
    """A crenellated stone wall."""
    s.rect(x0, foot - h, x1 - x0, h, s.lin([(0, "#cfc9bd"), (1, "#8e887d")], 0, 0, 0, 1), stroke="none", sw=0)
    step = 8.0
    x = x0
    while x < x1 - 2:
        s.rect(x, foot - h - 5, step * 0.55, 5, "#c2bcb0", stroke="none", sw=0)
        x += step
    for row in (0.35, 0.7):
        s.line(x0, foot - h * row, x1, foot - h * row, stroke="#6f6a61", sw=1, opacity=0.4)
    s.rect(x0, foot - 3, x1 - x0, 3, "#000000", stroke="none", sw=0, opacity=0.18)


def round_tower(s, x, foot, w, h, roof="red", wall_kind="stone"):
    wl, wm, wd = WALLS[wall_kind]
    rl, rm, rd = ROOFS[roof]
    soft_shadow(s, x + w * 0.3, foot - 1, w * 0.8, w * 0.22, 0.4)
    s.rect(x - w / 2, foot - h, w, h, s.lin([(0, wl), (0.5, wm), (1, wd)], 0, 0, 1, 0), stroke="none", sw=0)
    s.ellipse(x, foot, w / 2, w * 0.14, wd, stroke="none", sw=0)
    s.rect(x - w * 0.08, foot - h * 0.7, w * 0.16, h * 0.18, "#2b211a", stroke="none", sw=0)
    s.poly([(x - w * 0.62, foot - h), (x, foot - h - w * 1.1), (x + w * 0.62, foot - h)], s.lin([(0, rl), (0.5, rm), (1, rd)], 0, 0, 1, 0), stroke="none", sw=0)


def dome(s, x, base, r):
    """A gilded onion dome with a cross."""
    s.path(f"M{fmt(x - r)},{fmt(base)} Q{fmt(x - r * 1.25)},{fmt(base - r * 0.9)} {fmt(x)},{fmt(base - r * 1.9)} "
           f"Q{fmt(x + r * 1.25)},{fmt(base - r * 0.9)} {fmt(x + r)},{fmt(base)} Z",
           s.rad([(0, "#fff3b8"), (0.45, "#e2b33c"), (1, "#8a6212")], 0.35, 0.35, 0.8), stroke="none", sw=0)
    s.line(x, base - r * 1.9, x, base - r * 2.6, stroke="#c99a2e", sw=1.6)
    s.line(x - r * 0.3, base - r * 2.35, x + r * 0.3, base - r * 2.35, stroke="#c99a2e", sw=1.6)


def settlement(tier):
    """Five looks as a village grows (Elder's Hall levels 1-2, 3-4, 5-6, 7-8, 9-10)."""
    s = Svg()
    soft_shadow(s, 66, 114, 56, 12, 0.3)
    if tier == 1:
        house(s, 44, 108, 30, 18)
        house(s, 82, 112, 24, 15)
        s.circle(64, 116, 3, GLOW, stroke="none", sw=0)
    elif tier == 2:
        house(s, 64, 92, 28, 17)
        house(s, 38, 104, 30, 18)
        house(s, 88, 108, 26, 16)
        stakes(s, 12, 116, 122, 10)
    elif tier == 3:
        house(s, 30, 96, 24, 15)
        house(s, 98, 98, 22, 14)
        house(s, 64, 98, 40, 24, roof="red", wall="wood", windows=2)
        stakes(s, 8, 120, 122, 14)
    elif tier == 4:
        round_tower(s, 16, 114, 14, 40, roof="wood", wall_kind="wood")
        round_tower(s, 112, 114, 14, 40, roof="wood", wall_kind="wood")
        house(s, 36, 98, 24, 15)
        house(s, 70, 96, 46, 26, roof="red", wall="plaster", windows=2)
        stakes(s, 8, 120, 122, 16)
    else:
        house(s, 34, 96, 26, 16, roof="red", wall="plaster")
        house(s, 94, 96, 26, 16, roof="red", wall="plaster")
        house(s, 64, 92, 44, 30, roof="slate", wall="plaster", windows=2)
        dome(s, 66, 44, 8)
        wall(s, 10, 118, 122, 16)
        round_tower(s, 12, 122, 16, 44)
        round_tower(s, 116, 122, 16, 44)
    return s


def ruins():
    s = Svg()
    soft_shadow(s, 64, 112, 52, 11, 0.35)
    s.poly([(26, 112), (26, 82), (34, 74), (40, 86), (40, 112)], s.lin([(0, "#6b5a48"), (1, "#3a3027")], 0, 0, 1, 0), stroke="none", sw=0)
    s.poly([(70, 112), (70, 90), (80, 80), (88, 96), (98, 90), (98, 112)], s.lin([(0, "#9d978c"), (1, "#5d5850")], 0, 0, 1, 0), stroke="none", sw=0)
    s.poly([(42, 112), (60, 96), (66, 100), (50, 114)], "#4a3a2c", stroke="none", sw=0)
    for x, y, r, o in [(52, 64, 11, 0.45), (60, 46, 14, 0.35), (70, 26, 17, 0.25)]:
        s.circle(x, y, r, s.rad([(0, "#4d4842", o), (1, "#4d4842", 0)]), stroke="none", sw=0)
    s.circle(54, 106, 4, "#e8642c", stroke="none", sw=0, opacity=0.8)
    return s


def holy_city():
    s = Svg(160, 160)
    soft_shadow(s, 82, 146, 74, 14, 0.35)
    house(s, 80, 104, 64, 34, roof="slate", wall="plaster", windows=2)
    for x, r in [(56, 9), (104, 9)]:
        s.rect(x - 7, 70, 14, 22, s.lin([(0, "#f5efe1"), (1, "#bfb6a1")], 0, 0, 1, 0), stroke="none", sw=0)
        dome(s, x, 72, r)
    s.rect(70, 46, 24, 30, s.lin([(0, "#f5efe1"), (1, "#bfb6a1")], 0, 0, 1, 0), stroke="none", sw=0)
    dome(s, 82, 48, 14)
    wall(s, 14, 148, 146, 20)
    round_tower(s, 16, 146, 20, 52, roof="red")
    round_tower(s, 146, 146, 20, 52, roof="red")
    s.path("M70,146 L70,132 Q80,120 90,132 L90,146 Z", "#3a2a1c", stroke="none", sw=0)
    return s


def tent(s, x, foot, w, color=("#c9a77a", "#8c6a45", "#5a4129")):
    light, mid, dark = color
    soft_shadow(s, x + w * 0.2, foot - 1, w * 0.62, w * 0.16, 0.35)
    s.poly([(x - w / 2, foot), (x, foot - w * 0.8), (x + w * 0.1, foot)], s.lin([(0, light), (1, mid)], 0, 0, 1, 0), stroke="none", sw=0)
    s.poly([(x + w * 0.1, foot), (x, foot - w * 0.8), (x + w / 2 + w * 0.15, foot - w * 0.05)], s.lin([(0, mid), (1, dark)], 0, 0, 1, 0), stroke="none", sw=0)
    s.poly([(x - w * 0.12, foot), (x, foot - w * 0.4), (x + w * 0.06, foot)], "#2b211a", stroke="none", sw=0)


def camp(kind):
    s = Svg()
    if kind == "cultists":
        # A ring of black stones round a fire, smoke rising: the ritual.
        soft_shadow(s, 64, 112, 52, 11, 0.35)
        s.ellipse(64, 104, 44, 12, s.rad([(0, "#5a1a1a", 0.7), (1, "#1a0a0a", 0)]), stroke="none", sw=0)
        for i, (x, y) in enumerate([(26, 102), (40, 92), (64, 88), (88, 92), (102, 102), (82, 112), (46, 112)]):
            s.poly([(x - 6, y + 6), (x - 4, y - 16 - (i % 2) * 6), (x + 4, y - 18 - (i % 2) * 6), (x + 6, y + 6)], s.lin([(0, "#4a4450"), (1, "#141218")], 0, 0, 1, 0), stroke="none", sw=0)
        s.path("M56,104 Q58,84 64,76 Q70,84 72,104 Z", s.lin([(0, "#fff3a0"), (0.4, "#ff6a2a"), (1, "#5a1a1a")], 0, 1, 0, 0), stroke="none", sw=0)
        for x, y, r in [(60, 60, 8), (68, 46, 10), (62, 30, 12)]:
            s.circle(x, y, r, s.rad([(0, "#2a2430", 0.6), (1, "#2a2430", 0)]), stroke="none", sw=0)
        return s
    if kind == "bandit":
        soft_shadow(s, 64, 112, 50, 11, 0.3)
        tent(s, 42, 104, 40, ("#b98a5e", "#8a5e3c", "#563821"))
        tent(s, 86, 110, 34, ("#a8414b", "#7c2c34", "#4c1a20"))
        s.circle(64, 114, 7, s.rad([(0, "#ffd27a", 0.95), (0.5, "#e8642c", 0.8), (1, "#e8642c", 0)]), stroke="none", sw=0)
        s.line(98, 112, 98, 70, stroke="#5b3f25", sw=2.5)
        s.poly([(98, 70), (116, 76), (98, 82)], "#a83a2c", stroke="none", sw=0)
    else:
        soft_shadow(s, 64, 114, 56, 12, 0.35)
        s.path("M10,116 Q22,52 64,40 Q106,52 118,116 Z", s.rad([(0, "#8e8a7f"), (0.6, "#5f5b53"), (1, "#3a3732")], 0.35, 0.3, 0.8), stroke="none", sw=0)
        s.path("M40,116 Q44,76 64,70 Q84,76 88,116 Z", s.rad([(0, "#0d0b0a"), (1, "#26221e")], 0.5, 0.8, 0.7), stroke="none", sw=0)
        for x in (56, 72):
            s.circle(x, 94, 3, s.rad([(0, "#fff3a0"), (1, "#ff9a2e", 0)]), stroke="none", sw=0)
        s.path("M18,112 Q30,104 40,108", "none", stroke="#d8d2c4", sw=3, opacity=0.6)
    return s


def fort():
    s = Svg()
    soft_shadow(s, 64, 114, 54, 12, 0.35)
    stakes(s, 14, 114, 118, 18, gap=6)
    round_tower(s, 64, 102, 22, 52, roof="wood", wall_kind="wood")
    s.line(64, 42, 64, 26, stroke="#5b3f25", sw=2)
    s.poly([(64, 26), (80, 31), (64, 36)], "#a83a2c", stroke="none", sw=0)
    return s


def supply_point():
    """A supply point: an open granary shed on posts, sacks of grain stacked
    under its thatch and a low fence round it."""
    s = Svg()
    soft_shadow(s, 64, 114, 52, 11, 0.35)
    post = s.lin([(0, "#b07a45"), (1, "#6b4a2c")], 0, 0, 1, 0)
    for x in (28, 100):
        s.rect(x - 3, 58, 6, 54, post, sw=2.5)
    s.poly([(18, 62), (64, 32), (110, 62)], s.lin([(0, P["thatch"][1]), (1, P["thatch"][0])]), sw=3)
    s.line(30, 56, 98, 56, stroke="#9c7a3a", sw=2, opacity=0.7)
    sack = s.rad([(0, "#efe0b6"), (0.7, "#cdb27a"), (1, "#9c8452")], 0.4, 0.35, 0.7)
    for x, y in [(46, 100), (64, 101), (82, 100), (55, 84), (73, 84)]:
        s.ellipse(x, y, 11, 10, sack, sw=2.5)
        s.line(x - 4, y - 8, x + 4, y - 8, stroke="#7a5e34", sw=2)
    for x, y in [(38, 92), (90, 92)]:
        s.circle(x, y, 2.5, P["gold"][1], stroke="none", sw=0)
    stakes(s, 14, 40, 114, 10, gap=6)
    stakes(s, 88, 114, 114, 10, gap=6)
    return s


def outpost():
    s = Svg()
    house(s, 58, 108, 34, 20, roof="wood", wall="wood")
    for i, x in enumerate((86, 94, 102)):
        s.circle(x, 112 - (i % 2) * 6, 5, s.rad([(0, "#c49a6c"), (1, "#6b4a2c")]), stroke="none", sw=0)
    return s


def outpost_kind(kind):
    """An outpost as its land makes it: a farmstead, a sawmill, a quarry, a
    woodland camp, a mine or a fishing boat (buildings.json outpost kinds)."""
    s = Svg()
    log = s.lin([(0, "#c08a55"), (1, "#5a3a1f")], 0, 0, 0, 1)
    block = s.lin([(0, "#e4ded3"), (1, "#9a948a")], 0, 0, 1, 1)
    if kind == "farm":
        for i in range(3):
            s.rect(64, 84 + i * 9, 50, 6, s.lin([(0, "#f2d77e"), (1, "#b48d3e")], 0, 0, 0, 1), stroke="none", sw=0, rx=3)
        house(s, 42, 108, 36, 20, roof="thatch", wall="wood")
        for x in (92, 106):
            s.path(f"M{x - 6},86 L{x},62 L{x + 6},86 Z", s.lin([(0, "#f2d77e"), (1, "#a8833a")], 0, 0, 1, 0), stroke="none", sw=0)
            s.line(x - 5, 76, x + 5, 76, stroke="#8a6a2c", sw=2)
    elif kind == "sawmill":
        conifer(s, 98, 92, 26, 46, ("#7f9a52", "#4f6b37", "#2b3f24"))
        # An open saw shed on posts, a log on the trestle under it.
        post = s.lin([(0, "#b07a45"), (1, "#6b4a2c")], 0, 0, 1, 0)
        soft_shadow(s, 54, 110, 40, 8, 0.3)
        for x in (24, 80):
            s.rect(x - 3, 70, 6, 40, post, stroke="none", sw=0)
        s.poly([(16, 74), (52, 52), (88, 74)], s.lin([(0, P["wood"][1]), (1, P["wood"][0])]), stroke="none", sw=0)
        s.rect(30, 90, 46, 9, log, stroke="none", sw=0, rx=4)
        s.circle(52, 84, 9, "#c9c3b7", stroke="#5d6672", sw=2)
        for a in range(8):
            import math
            t = a * math.pi / 4
            s.line(52 + 9 * math.cos(t), 84 + 9 * math.sin(t), 52 + 12 * math.cos(t), 84 + 12 * math.sin(t), stroke="#5d6672", sw=2)
        for i, (x, y) in enumerate([(84, 112), (100, 112), (92, 103)]):
            s.circle(x, y, 6, s.rad([(0, "#e8c48e"), (0.6, "#b07a45"), (1, "#5a3a1f")]), stroke="none", sw=0)
    elif kind == "quarry":
        s.poly([(14, 110), (24, 70), (52, 56), (70, 74), (64, 110)], s.lin([(0, "#d8d2c6"), (1, "#7d776d")], 0, 0, 1, 1), stroke="none", sw=0)
        s.path("M30,98 L40,78 L54,84", "none", stroke="#6a655d", sw=2.5)
        for x, y in [(74, 112), (94, 112), (84, 100)]:
            s.rect(x - 9, y - 11, 18, 11, block, stroke="none", sw=0)
        s.line(108, 112, 104, 80, stroke="#6e4b2c", sw=3.5)
        s.path("M94,82 Q104,74 116,80", "none", stroke="#5d6672", sw=4)
    elif kind == "camp":
        conifer(s, 30, 88, 24, 42, ("#7f9a52", "#4f6b37", "#2b3f24"))
        s.poly([(70, 112), (80, 86), (100, 80), (112, 112)], s.lin([(0, "#d8d2c6"), (1, "#7d776d")], 0, 0, 1, 1), stroke="none", sw=0)
        tent(s, 54, 112, 34)
        for i in range(2):
            s.rect(16 + i * 6, 110 - i * 8, 30, 8, log, stroke="none", sw=0, rx=4)
        s.rect(88, 108, 16, 9, block, stroke="none", sw=0)
    elif kind == "mine":
        s.path("M20,112 Q30,40 70,34 Q108,42 116,112 Z", s.rad([(0, "#a49e94"), (1, "#57534c")], 0.38, 0.3, 0.8), stroke="none", sw=0)
        s.path("M46,112 L46,78 L80,78 L80,112 Z", "#141110", stroke="none", sw=0)
        timber = s.lin([(0, "#a8794a"), (1, "#5b3f25")], 0, 0, 0, 1)
        s.rect(42, 72, 42, 7, timber, stroke="none", sw=0)
        for x in (42, 77):
            s.rect(x, 76, 7, 36, timber, stroke="none", sw=0)
        s.circle(64, 92, 4, GLOW, stroke="none", sw=0)
        cart(s, 102, 116, 24)
        for x in (96, 104):
            s.circle(x, 102, 4, s.rad([(0, "#8d98a6"), (1, "#3d444d")]), stroke="none", sw=0)
    else:  # fishing
        s.ellipse(64, 104, 58, 16, s.rad([(0, P["water"][1]), (1, P["water"][0])], 0.5, 0.4, 0.7), stroke="none", sw=0)
        for x in (24, 98):
            s.path(f"M{x},104 Q{x + 6},100 {x + 12},104", "none", stroke="#d8eef7", sw=2, opacity=0.7)
        hull = s.lin([(0, "#b78d5e"), (0.6, "#8c6640"), (1, "#594027")], 0, 0, 0, 1)
        s.path("M26,92 Q30,106 52,106 L86,106 Q102,104 106,90 Z", hull, stroke="none", sw=0)
        s.line(28, 94, 104, 92, stroke="#432c19", sw=2, opacity=0.6)
        s.line(62, 92, 62, 40, stroke="#5b3f25", sw=3)
        s.poly([(62, 44), (88, 80), (62, 82)], s.lin([(0, "#f4eddc"), (1, "#b9ae96")], 0, 0, 1, 0), stroke="none", sw=0)
        # The net hanging over the side.
        s.path("M90,92 Q100,104 92,116", "none", stroke="#e6dcc2", sw=2)
        for y in (98, 104, 110):
            s.line(88, y, 100, y, stroke="#e6dcc2", sw=1.2, opacity=0.8)
    return s


def fire():
    """A forest fire: tongues of flame over charred stumps, smoke above."""
    s = Svg()
    for x, y, r in [(44, 34, 16), (70, 26, 20), (90, 38, 14)]:
        s.circle(x, y, r, s.rad([(0, "#5b5450", 0.55), (1, "#5b5450", 0)]), stroke="none", sw=0)
    for x in (34, 62, 92):
        s.rect(x - 5, 96, 10, 18, s.lin([(0, "#3a2a1c"), (1, "#141110")], 0, 0, 1, 0), stroke="none", sw=0, rx=2)
    flame = s.lin([(0, "#fff3a0"), (0.35, "#ffb347"), (0.75, "#e8642c"), (1, "#a83a2c")], 0, 1, 0, 0)
    for x, h, w in [(34, 50, 26), (62, 66, 34), (92, 46, 24)]:
        s.path(f"M{x - w / 2},108 Q{x - w / 2},{108 - h * 0.6} {x - w * 0.1},{108 - h} Q{x + w * 0.05},{108 - h * 0.55} {x + w * 0.2},{108 - h * 0.75} Q{x + w / 2},{108 - h * 0.4} {x + w / 2},108 Z",
               flame, stroke="none", sw=0, opacity=0.95)
    s.ellipse(64, 110, 50, 7, s.rad([(0, "#ffb347", 0.5), (1, "#e8642c", 0)]), stroke="none", sw=0)
    return s


def caravan_token():
    """A caravan on the road, side on and facing right: an ox in harness
    pulling a covered wagon laden with goods, a pennant on its pole."""
    s = Svg()
    soft_shadow(s, 64, 104, 54, 8, 0.4)
    wood = s.lin([(0, "#c8955c"), (0.6, "#8c6640"), (1, "#4a321c")], 0, 0, 0, 1)
    # The wagon bed and its goods: sacks and a crate behind the cover.
    s.rect(14, 74, 62, 14, wood, stroke=EDGE, sw=2.5, rx=3)
    for x in (20, 34, 48, 62):
        s.line(x, 75, x, 87, stroke="#4a321c", sw=1.5, opacity=0.6)
    s.path("M18,76 Q20,40 46,36 Q72,40 74,76 Z", s.lin([(0, "#fbf6ea"), (0.6, "#e6dcc2"), (1, "#b9ae96")], 0, 0, 1, 0.4), stroke=EDGE, sw=2.5)
    for x in (32, 46, 60):
        s.path(f"M{x},{39 if x == 46 else 42} Q{x - 2},58 {x},76", "none", stroke="#b9ae96", sw=2)
    s.rect(64, 60, 14, 14, s.lin([(0, "#d9a868"), (1, "#7a5228")], 0, 0, 1, 1), stroke=EDGE, sw=2, rx=1)
    s.line(64, 67, 78, 67, stroke="#5a3a1f", sw=1.5)
    # Two spoked wheels.
    for x in (28, 64):
        s.circle(x, 92, 11, "none", stroke="#3a2a1c", sw=4)
        s.circle(x, 92, 3, "#3a2a1c", stroke="none", sw=0)
        for a in range(0, 180, 45):
            import math
            t = math.radians(a)
            s.line(x - 9 * math.cos(t), 92 - 9 * math.sin(t), x + 9 * math.cos(t), 92 + 9 * math.sin(t), stroke="#5a3a1f", sw=2)
    # The pole, the yoke and the ox.
    s.line(76, 82, 96, 80, stroke="#5a3a1f", sw=3)
    ox = s.lin([(0, "#b4825a"), (1, "#5a3a1f")], 0, 0, 0.3, 1)
    for x in (88, 94, 106, 112):
        s.rect(x - 2.5, 80, 5, 20, "#5a3a1f", stroke="none", sw=0, rx=2)
    s.ellipse(100, 74, 16, 11, ox, stroke=EDGE, sw=2)
    # The head, low and forward under the yoke, horns curving up.
    s.path("M112,68 Q120,64 124,70 L126,80 Q124,84 120,83 L114,78 Z", ox, stroke=EDGE, sw=2)
    s.path("M118,67 Q114,58 120,56 M121,67 Q128,60 126,55", "none", stroke="#efe6d2", sw=2.5)
    s.circle(121, 72, 1.6, "#1d1813", stroke="none", sw=0)
    s.path("M84,72 Q80,78 82,86", "none", stroke="#5a3a1f", sw=2)
    s.rect(104, 58, 6, 12, "#6b4a2c", stroke=EDGE, sw=1.5, rx=1)
    # A pennant on a staff at the back.
    s.line(16, 76, 14, 28, stroke="#5b3f25", sw=2.5)
    s.poly([(14, 28), (32, 33), (14, 39)], s.lin([(0, "#cf5a44"), (1, "#a83a2c")], 0, 0, 1, 0), stroke=EDGE, sw=1.5)
    return s


def mountain_city():
    """A city cut into a mountain: a grey peak with snow, and in its face
    terraces of stone walls with towers, an arched gate glowing warm, lit
    windows and a gold banner at the top."""
    s = Svg()
    soft_shadow(s, 64, 114, 58, 10, 0.4)
    rock = s.lin([(0, "#b9b2a6"), (0.55, "#857e72"), (1, "#4e4840")], 0, 0, 1, 1)
    s.path("M4,116 L40,40 L56,52 L72,14 L92,46 L104,36 L124,116 Z", rock, stroke=EDGE, sw=2.5)
    # Snow on the peaks.
    s.path("M64,30 L72,14 L82,32 L76,28 L70,34 Z", "#f4f6f8", stroke="none", sw=0)
    s.path("M35,50 L40,40 L46,48 L42,46 Z", "#f4f6f8", stroke="none", sw=0)
    # Terraced walls, lower and wider, upper and narrower.
    wall = s.lin([(0, "#e3d9c4"), (1, "#a99c83")], 0, 0, 0, 1)
    for x0, x1, y, h in [(22, 106, 92, 20), (34, 94, 72, 18), (46, 82, 54, 16)]:
        s.rect(x0, y, x1 - x0, h, wall, stroke=EDGE, sw=2, rx=1)
        # Crenellations.
        for x in range(x0 + 2, x1 - 4, 8):
            s.rect(x, y - 4, 5, 4, wall, stroke=EDGE, sw=1.2)
        # Lit windows.
        for x in range(x0 + 7, x1 - 6, 12):
            s.rect(x, y + h * 0.35, 3.5, 5, "#ffcf6a", stroke="#5a4a32", sw=0.8, rx=1.5)
    # Two towers flanking the gate.
    for x in (44, 84):
        s.rect(x - 6, 82, 12, 32, wall, stroke=EDGE, sw=2)
        s.poly([(x - 8, 82), (x, 70), (x + 8, 82)], "#8c3a2e", stroke=EDGE, sw=1.8)
    # The gate: an arch glowing from inside the mountain.
    s.path("M56,114 L56,100 Q64,90 72,100 L72,114 Z", s.lin([(0, "#ffe39a"), (1, "#c9722e")], 0, 0, 0, 1), stroke=EDGE, sw=2)
    # A banner at the top.
    s.line(64, 54, 64, 36, stroke="#5b3f25", sw=2)
    s.poly([(64, 36), (78, 40), (64, 45)], s.lin([(0, "#f2d27a"), (1, "#c99a2e")], 0, 0, 1, 0), stroke=EDGE, sw=1.4)
    return s


def merchant_caravan_token():
    """A merchant caravan, side on and facing right: a dappled horse pulling
    a painted trader's wagon under a red-and-gold striped awning with a
    scalloped fringe, bolts of cloth and jars on show, and a gold coin sign
    hung from a pole at the front, nothing like the ox and its plain cart."""
    import math
    s = Svg()
    soft_shadow(s, 64, 106, 56, 8, 0.4)
    # The wagon bed, painted blue with gold trim.
    s.rect(10, 70, 66, 18, s.lin([(0, "#4f7fb8"), (0.6, "#2f5a8c"), (1, "#1d3a5e")], 0, 0, 0, 1), stroke=EDGE, sw=2.5, rx=3)
    s.line(12, 75, 74, 75, stroke="#e8c25a", sw=2)
    for x in (24, 43, 62):
        s.circle(x, 81, 2.4, "#e8c25a", stroke="none", sw=0)
    # The wares: bolts of cloth and two jars.
    for x, colour in [(18, "#c8443a"), (28, "#3f8f5a"), (38, "#e0a83a"), (48, "#7a4aa0")]:
        s.rect(x - 4.5, 52, 9, 18, s.lin([(0, colour), (1, "#2a2018")], 0, 0, 1.6, 0), stroke=EDGE, sw=1.5, rx=4)
    for x in (60, 70):
        s.path(f"M{x - 5},70 Q{x - 7},60 {x - 3},56 L{x + 3},56 Q{x + 7},60 {x + 5},70 Z", s.lin([(0, "#d98a52"), (1, "#8a4a24")], 0, 0, 1, 0), stroke=EDGE, sw=1.5)
        s.rect(x - 3, 52, 6, 4, "#8a4a24", stroke=EDGE, sw=1)
    # Two posts and a striped awning over the wares, its fringe scalloped.
    for x in (12, 74):
        s.line(x, 72, x, 34, stroke="#5a3a1f", sw=3)
    stripes = ["#d6403a", "#f2d27a"] * 4
    w = 66 / len(stripes)
    for i, colour in enumerate(stripes):
        x0 = 9 + i * w
        s.poly([(x0, 30 + i * 0.4), (x0 + w, 30 + (i + 1) * 0.4), (x0 + w + 1, 40), (x0 + 1, 40)], colour, stroke="none", sw=0)
    s.path("M8,30 L78,33 L79,40 L9,40 Z", "none", stroke=EDGE, sw=2.5)
    for i in range(8):
        cx = 13.5 + i * 8.5
        s.path(f"M{cx - 4.25},40 Q{cx},48 {cx + 4.25},40 Z", stripes[i], stroke=EDGE, sw=1.5)
    # Two large wheels, red spokes.
    for x in (24, 62):
        s.circle(x, 92, 12, "none", stroke="#2a1f16", sw=4)
        s.circle(x, 92, 3.5, "#e8c25a", stroke="#2a1f16", sw=1.5)
        for a in range(0, 180, 30):
            t = math.radians(a)
            s.line(x - 10 * math.cos(t), 92 - 10 * math.sin(t), x + 10 * math.cos(t), 92 + 10 * math.sin(t), stroke="#a8342c", sw=1.8)
    # The shafts and a dappled grey horse, head up.
    s.line(74, 80, 98, 76, stroke="#5a3a1f", sw=3)
    horse = s.lin([(0, "#e9e6df"), (0.6, "#b9b4aa"), (1, "#7e786e")], 0, 0, 0.3, 1)
    for x, lean in [(90, -3), (95, 2), (108, -2), (113, 3)]:
        s.line(x, 80, x + lean, 100, stroke="#7e786e", sw=4.5)
        s.rect(x + lean - 3, 99, 6, 3, "#2a1f16", stroke="none", sw=0, rx=1)
    s.ellipse(102, 74, 15, 9, horse, stroke=EDGE, sw=2)
    for dx, dy in [(-6, -2), (2, 2), (8, -3), (-1, 4)]:
        s.circle(102 + dx, 74 + dy, 1.8, "#8f897f", stroke="none", sw=0, opacity=0.7)
    # Neck and head reaching forward and up.
    s.path("M110,70 Q114,56 120,50 L127,52 Q129,57 125,60 L118,64 Q116,70 114,76 Z", horse, stroke=EDGE, sw=2)
    s.path("M110,68 Q112,56 119,49", "none", stroke="#4a3a2a", sw=3.5)
    s.circle(122, 53, 1.4, "#1d1813", stroke="none", sw=0)
    s.path("M88,72 Q82,78 85,88", "none", stroke="#4a3a2a", sw=3)
    # A red harness collar with a gold bell.
    s.path("M108,66 Q114,72 112,80", "none", stroke="#c8443a", sw=3)
    s.circle(112, 82, 2.2, "#e8c25a", stroke=EDGE, sw=1)
    # The trader's sign: a gold coin on a pole at the front.
    s.line(76, 72, 82, 16, stroke="#5b3f25", sw=2.5)
    s.line(82, 18, 96, 18, stroke="#5b3f25", sw=2)
    s.line(92, 18, 92, 22, stroke="#5b3f25", sw=1.2)
    s.circle(92, 31, 9.5, s.rad([(0, "#fff0b0"), (0.6, "#e8c25a"), (1, "#a8781e")]), stroke=EDGE, sw=2)
    s.circle(92, 31, 5.5, "none", stroke="#a8781e", sw=1.5)
    s.rect(90.5, 29.5, 3, 3, "#a8781e", stroke="none", sw=0)
    return s


def site(kind):
    s = Svg()
    soft_shadow(s, 64, 112, 52, 11, 0.3)
    if kind == "kurgan":
        s.path("M12,114 Q30,56 64,52 Q98,56 116,114 Z", s.rad([(0, "#a5b06a"), (0.6, "#76824a"), (1, "#4a5531")], 0.38, 0.3, 0.8), stroke="none", sw=0)
        for x, h in [(48, 18), (64, 24), (80, 18)]:
            s.poly([(x - 4, 60), (x - 3, 60 - h), (x + 3, 60 - h + 2), (x + 4, 60)], s.lin([(0, "#bdb6aa"), (1, "#6f695f")], 0, 0, 1, 0), stroke="none", sw=0)
    elif kind == "sunken_shrine":
        s.ellipse(64, 104, 52, 16, s.rad([(0, "#6aa0b4"), (1, "#2d5a6c")]), stroke="none", sw=0)
        s.poly([(50, 104), (50, 60), (78, 60), (78, 104)], s.lin([(0, "#b5ae9f"), (1, "#6f695e")], 0, 0, 1, 0), stroke="none", sw=0)
        s.poly([(44, 62), (64, 44), (84, 62)], s.lin([(0, "#8c8578"), (1, "#4f4a42")], 0, 0, 1, 0), stroke="none", sw=0)
        s.path("M24,104 Q40,98 56,104 M72,106 Q88,100 104,106", "none", stroke="#c8e0e8", sw=2, opacity=0.6)
    elif kind == "old_hillfort":
        s.ellipse(64, 96, 54, 24, s.rad([(0, "#9aa463"), (1, "#5b6638")]), stroke="none", sw=0)
        s.ellipse(64, 92, 38, 15, "none", stroke="#4d5730", sw=6, opacity=0.8)
        s.ellipse(64, 90, 38, 15, "none", stroke="#b2bb78", sw=2.5, opacity=0.6)
        stakes(s, 46, 82, 92, 10, gap=6)
    elif kind == "stone_idol":
        s.path("M48,116 L50,46 Q64,30 78,46 L80,116 Z", s.lin([(0, "#c4bdb0"), (0.55, "#8e877b"), (1, "#5a554d")], 0, 0, 1, 0), stroke="none", sw=0)
        for y in (58, 78, 98):
            s.line(52, y, 76, y, stroke="#4f4a43", sw=2, opacity=0.6)
            s.circle(58, y - 7, 2, "#3a3631", stroke="none", sw=0)
            s.circle(70, y - 7, 2, "#3a3631", stroke="none", sw=0)
    else:  # frozen_ruin
        s.poly([(14, 116), (34, 70), (56, 116)], s.lin([(0, "#ffffff"), (1, "#b9cbd4")], 0, 0, 1, 1), stroke="none", sw=0)
        for x in (60, 80, 100):
            s.rect(x - 5, 66, 10, 50, s.lin([(0, "#dfe7eb"), (1, "#8fa4b0")], 0, 0, 1, 0), stroke="none", sw=0)
        s.rect(54, 60, 52, 8, s.lin([(0, "#eef3f5"), (1, "#a9bcc6")], 0, 0, 0, 1), stroke="none", sw=0)
    return s


def resource(kind):
    s = Svg()
    if kind == "wood":
        soft_shadow(s, 64, 106, 46, 9, 0.35)
        for x, y in [(42, 94), (86, 94), (64, 70)]:
            s.rect(x - 26, y - 13, 52, 26, s.lin([(0, "#c08a55"), (0.5, "#8a5b31"), (1, "#5a3a1f")], 0, 0, 0, 1), stroke="none", sw=0, rx=12)
            s.circle(x + 18, y, 11, s.rad([(0, "#e7c38f"), (0.7, "#c9975e"), (1, "#8a5b31")]), stroke="none", sw=0)
            for r in (7, 3.5):
                s.circle(x + 18, y, r, "none", stroke="#8a5b31", sw=1.2, opacity=0.6)
    elif kind == "stone":
        soft_shadow(s, 64, 108, 46, 9, 0.35)
        s.poly([(20, 106), (30, 72), (58, 62), (72, 86), (64, 106)], s.lin([(0, "#cfc9bd"), (1, "#7d776d")], 0, 0, 1, 1), stroke="none", sw=0)
        s.poly([(58, 106), (68, 56), (98, 46), (110, 82), (102, 106)], s.lin([(0, "#e1dbd0"), (1, "#8c867b")], 0, 0, 1, 1), stroke="none", sw=0)
        s.poly([(68, 56), (98, 46), (92, 60), (72, 66)], "#f4f0e8", stroke="none", sw=0, opacity=0.6)
    elif kind == "grain":
        soft_shadow(s, 64, 110, 34, 8, 0.35)
        for dx in (-16, -6, 6, 16):
            s.line(64, 108, 64 + dx * 1.7, 34, stroke="#b48d3e", sw=4)
            s.ellipse(64 + dx * 1.7, 36, 7, 15, s.rad([(0, "#f6dc8a"), (0.7, "#d9b14f"), (1, "#9c7a2a")], 0.35, 0.3, 0.8), stroke="none", sw=0)
        s.rect(44, 78, 40, 9, s.lin([(0, "#c9614a"), (1, "#7c2c22")], 0, 0, 0, 1), stroke="none", sw=0, rx=3)
    elif kind == "iron":
        soft_shadow(s, 64, 104, 46, 9, 0.35)
        for y, x0 in [(98, 22), (76, 34)]:
            s.poly([(x0, y), (x0 + 12, y - 22), (x0 + 72, y - 22), (x0 + 84, y)], s.lin([(0, "#a9b4c2"), (0.5, "#6c7684"), (1, "#3c434d")], 0, 0, 0, 1), stroke="none", sw=0)
            s.poly([(x0 + 14, y - 20), (x0 + 70, y - 20), (x0 + 66, y - 14), (x0 + 18, y - 14)], "#d8e0ea", stroke="none", sw=0, opacity=0.55)
    elif kind == "ember":
        s.circle(64, 72, 42, s.rad([(0, "#ffd88a", 0.5), (1, "#e8642c", 0)]), stroke="none", sw=0)
        s.path("M64,32 Q92,62 80,92 Q64,106 48,92 Q36,62 64,32 Z", s.rad([(0, "#fff1b0"), (0.4, "#ffb347"), (1, "#c2410c")], 0.5, 0.7, 0.7), stroke="none", sw=0)
        s.path("M64,58 Q76,76 70,90 Q64,94 58,90 Q52,76 64,58 Z", "#fff6d6", stroke="none", sw=0, opacity=0.8)
    return s

def enamel(s, rim=("#f3d98f", "#b48a2e", "#7a5a17")):
    """A dark enamel medallion in a gold rim."""
    soft_shadow(s, 66, 116, 46, 8, 0.35)
    s.circle(64, 62, 54, s.lin([(0, rim[0]), (0.5, rim[1]), (1, rim[2])], 0, 0, 1, 1), stroke="none", sw=0)
    s.circle(64, 62, 47, s.rad([(0, "#3a4452"), (0.7, "#1d232c"), (1, "#11151a")], 0.4, 0.3, 0.8), stroke="none", sw=0)
    s.circle(64, 62, 47, "none", stroke="#000000", sw=1.5, opacity=0.5)
    return s.lin([(0, "#fbf5e6"), (1, "#bdb29b")], 0, 0, 1, 1)


def unit(kind):
    s = Svg()
    pale = enamel(s)
    if kind in ("spearman",):
        s.line(42, 96, 86, 26, stroke=pale, sw=5)
        s.poly([(86, 26), (92, 16), (90, 32)], pale, stroke="none", sw=0)
        s.circle(54, 70, 18, s.rad([(0, "#c9614a"), (1, "#6e2a1f")], 0.35, 0.3, 0.8), stroke="none", sw=0)
        s.circle(54, 70, 18, "none", stroke=pale, sw=3)
        s.circle(54, 70, 4, pale, stroke="none", sw=0)
    elif kind in ("archer", "forest_archer"):
        s.path("M48,22 Q86,62 48,102", "none", stroke=pale, sw=5)
        s.line(48, 22, 48, 102, stroke="#d9cfb8", sw=1.5)
        s.line(40, 62, 96, 62, stroke=pale, sw=3.5)
        s.poly([(96, 62), (86, 56), (86, 68)], pale, stroke="none", sw=0)
        if kind == "forest_archer":
            s.path("M86,30 Q100,22 102,36 Q90,42 86,30 Z", s.lin([(0, "#9cbf6a"), (1, "#4f7a34")]), stroke="none", sw=0)
    elif kind in ("horseman", "border_rider"):
        s.path("M44,100 L48,70 Q46,48 58,32 L66,22 L70,34 Q86,40 90,56 L84,62 L70,56 Q68,72 76,100 Z", pale, stroke="none", sw=0)
        s.circle(70, 42, 2.5, "#1d232c", stroke="none", sw=0)
        if kind == "border_rider":
            s.line(90, 98, 90, 24, stroke="#d9cfb8", sw=2.5)
            s.poly([(90, 24), (106, 30), (90, 36)], "#c9614a", stroke="none", sw=0)
    elif kind == "scout":
        s.path("M24,62 Q64,28 104,62 Q64,96 24,62 Z", pale, stroke="none", sw=0)
        s.circle(64, 62, 14, s.rad([(0, "#7fb6cf"), (1, "#2b5a70")]), stroke="none", sw=0)
        s.circle(64, 62, 6, "#11151a", stroke="none", sw=0)
        s.circle(60, 58, 2.5, "#ffffff", stroke="none", sw=0)
    elif kind == "pathfinder":
        # An eye over a trail of footprints.
        s.path("M30,50 Q64,22 98,50 Q64,78 30,50 Z", pale, stroke="none", sw=0)
        s.circle(64, 50, 11, s.rad([(0, "#9cbf6a"), (1, "#3f6b35")]), stroke="none", sw=0)
        s.circle(64, 50, 5, "#11151a", stroke="none", sw=0)
        s.circle(61, 47, 2, "#ffffff", stroke="none", sw=0)
        for x, y in [(50, 98), (60, 86), (70, 96), (80, 84)]:
            s.ellipse(x, y, 4, 6, pale, stroke="none", sw=0, opacity=0.85)
    elif kind == "shaman":
        # A staff hung with a bundle of herbs and a little drum.
        s.line(48, 104, 80, 22, stroke=s.lin([(0, "#c9a77a"), (1, "#6e4b2c")], 0, 0, 1, 1), sw=5)
        s.circle(80, 22, 5, pale, stroke="none", sw=0)
        for dx in (-7, -2, 3, 8):
            s.path(f"M{fmt(72 + dx)},34 Q{fmt(66 + dx * 1.4)},50 {fmt(70 + dx * 1.6)},62", "none", stroke=s.lin([(0, "#9cbf6a"), (1, "#4f7a34")]), sw=3)
        s.circle(52, 72, 14, s.rad([(0, "#e3c27a"), (1, "#8c6640")], 0.35, 0.3, 0.8), stroke="none", sw=0)
        s.circle(52, 72, 14, "none", stroke=pale, sw=2.5)
        s.line(44, 66, 60, 78, stroke="#6e2a1f", sw=1.6)
        s.line(44, 78, 60, 66, stroke="#6e2a1f", sw=1.6)
    elif kind == "assassin":
        # A dagger, point down, with a drop of blood.
        s.poly([(78, 30), (86, 38), (50, 84), (44, 90), (46, 82)], pale, stroke="none", sw=0)
        s.line(62, 46, 70, 54, stroke="#bdb29b", sw=1.5)
        s.line(74, 26, 94, 46, stroke=s.lin([(0, "#f3d98f"), (1, "#7a5a17")], 0, 0, 1, 1), sw=7)
        s.line(84, 36, 98, 22, stroke="#594027", sw=7)
        s.circle(100, 20, 5, "#e2b33c", stroke="none", sw=0)
        s.path("M42,94 Q36,104 42,108 Q48,104 42,94 Z", "#b5452f", stroke="none", sw=0)
    elif kind == "settler":
        s.path("M28,74 Q64,30 100,74 Z", pale, stroke="none", sw=0)
        s.rect(26, 74, 76, 12, s.lin([(0, "#b78d5e"), (1, "#594027")], 0, 0, 0, 1), stroke="none", sw=0, rx=2)
        for x in (40, 88):
            s.circle(x, 92, 9, s.rad([(0, "#c9a16e"), (1, "#5a3a1f")]), stroke="none", sw=0)
            s.circle(x, 92, 3, "#1d232c", stroke="none", sw=0)
    elif kind == "supply_wagon":
        # A covered wagon with a sheaf of grain on its hood.
        s.path("M26,72 Q30,34 64,32 Q98,34 102,72 Z", pale, stroke="none", sw=0)
        for x in (46, 64, 82):
            s.line(x, 36, x, 72, stroke="#bdb29b", sw=2)
        s.rect(22, 72, 84, 12, s.lin([(0, "#b78d5e"), (1, "#594027")], 0, 0, 0, 1), stroke="none", sw=0, rx=2)
        for x in (38, 90):
            s.circle(x, 92, 10, s.rad([(0, "#c9a16e"), (1, "#5a3a1f")]), stroke="none", sw=0)
            s.circle(x, 92, 3, "#1d232c", stroke="none", sw=0)
        for dx in (-6, 0, 6):
            s.line(64, 58, 64 + dx, 40, stroke="#e2b33c", sw=3)
        s.line(58, 52, 70, 52, stroke="#b48a2e", sw=3)
    elif kind == "large_caravan":
        # A long covered wagon, spears showing over its side, grain sacks behind.
        s.path("M14,70 Q16,36 46,34 L82,34 Q112,36 114,70 Z", pale, stroke="none", sw=0)
        for x in (34, 52, 70, 88, 104):
            s.line(x, 37, x, 70, stroke="#bdb29b", sw=2)
        for x in (40, 58, 76):
            s.line(x, 40, x - 6, 14, stroke="#6e4b2c", sw=2.2)
            s.poly([(x - 6, 14), (x - 9, 22), (x - 3, 21)], "#c9cfd6", stroke="none", sw=0)
        s.rect(10, 70, 108, 12, s.lin([(0, "#b78d5e"), (1, "#594027")], 0, 0, 0, 1), stroke="none", sw=0, rx=2)
        for x in (26, 54, 82, 106):
            s.circle(x, 92, 10, s.rad([(0, "#c9a16e"), (1, "#5a3a1f")]), stroke="none", sw=0)
            s.circle(x, 92, 3, "#1d232c", stroke="none", sw=0)
        for dx in (-5, 0, 5):
            s.line(98, 60, 98 + dx, 44, stroke="#e2b33c", sw=3)
    elif kind == "river_barge":
        s.path("M24,74 L104,74 L92,92 L36,92 Z", s.lin([(0, "#b78d5e"), (1, "#594027")], 0, 0, 0, 1), stroke="none", sw=0)
        s.line(62, 74, 62, 24, stroke=pale, sw=4)
        s.poly([(66, 26), (92, 68), (66, 68)], pale, stroke="none", sw=0)
        s.path("M28,100 Q38,94 48,100 Q58,106 68,100 Q78,94 88,100", "none", stroke="#7fb6cf", sw=3)
    elif kind in TROOPS:
        troop(s, pale, *TROOPS[kind])
    elif kind in MERCENARY_TROOPS:
        troop(s, pale, *MERCENARY_TROOPS[kind])
    elif kind in MILITIA_TROOPS:
        troop(s, pale, *MILITIA_TROOPS[kind])
    return s


# The troops of the Barracks, the Shooting Range and the Stables: each is
# its weapon (or mount) in the medallion, a mark of who they serve, and a
# gold pip for each tier along the bottom. (weapon, mark, tier)
TROOPS = {
    "axe_levy": ("axe", None, 1), "warrior": ("sword_shield", None, 1), "axeman": ("axe_shield", None, 1),
    "ambusher": ("dagger_leaf", None, 1), "horse_cutter": ("hook", None, 1),
    "warrior_of_perun": ("sword_shield", "perun", 2), "axe_warrior": ("axe_shield", None, 2),
    "follower_of_veles": ("staff", "veles", 2), "horse_butcher": ("hook", None, 2),
    "large_shield": ("tall_shield", None, 2), "noble_spearman": ("spear_shield", None, 2),
    "champion_of_perun": ("sword_shield", "perun", 3), "perun_axe": ("axe", "perun", 3),
    "veles_chosen": ("staff", "veles", 3), "warlords_guard": ("sword_shield", "crown", 3),
    "chosen_shield": ("tall_shield", "crown", 3),
    "skirmisher": ("javelins", None, 1), "poison_archer": ("bow", "poison", 1),
    "hunter": ("bow", "boar", 2), "noble_skirmisher": ("javelins", "crown", 2), "poison_hunter": ("bow", "poison", 2),
    "onager": ("onager", None, 2), "scorpion": ("scorpion", None, 2), "battering_ram": ("ram", None, 2), "devana_hunter": ("bow", "moon", 3), "thunder_thrower": ("firepot", "perun", 3),
    "aurochs_guard": ("tall_shield", "boar", 2), "raven_javelineer": ("javelins", "moon", 2), "fox_rider": ("horse", "sack", 2), "serpent_axeman": ("axe", "poison", 2),
    "raider": ("horse", "sack", 1), "mounted_archer": ("horse", "bow", 2), "bear_rider": ("bear", None, 2),
    "svarog_raider": ("horse", "fire", 3),
}

# The Garrison's militia: farm tools and slings, a single pip each.
MILITIA_TROOPS = {"militia": ("pitchfork", None, 1), "militia_slinger": ("sling", None, 1)}

# The Mercenary Camp's troops: the unit they copy, with a silver coin for
# whom they serve (whoever pays).
MERCENARY_TROOPS = {
    "sellsword": ("sword_shield", "coin", 1), "hired_bowman": ("bow", "coin", 1), "free_rider": ("horse", "coin", 1),
    "varangian": ("axe_shield", "coin", 2), "steppe_archer": ("horse", "coin_bow", 2),
}

FIRE = [(0, "#fff1b0"), (0.5, "#ffb347"), (1, "#c2410c")]


def troop(s, pale, weapon, mark, tier):
    red = s.rad([(0, "#c9614a"), (1, "#6e2a1f")], 0.35, 0.3, 0.8)
    wood = s.lin([(0, "#c49a6c"), (1, "#6b4a2c")], 0, 0, 1, 0)
    if weapon in ("axe", "axe_shield"):
        s.line(44, 98, 80, 30, stroke=wood, sw=5)
        s.path("M74,24 Q96,22 98,44 Q86,40 80,48 L72,40 Z", pale, stroke="none", sw=0)
        if weapon == "axe_shield":
            s.circle(48, 74, 17, red, stroke="none", sw=0)
            s.circle(48, 74, 17, "none", stroke=pale, sw=3)
            s.circle(48, 74, 4, pale, stroke="none", sw=0)
    elif weapon == "sword_shield":
        s.line(84, 92, 84, 26, stroke=pale, sw=5)
        s.poly([(80, 28), (84, 18), (88, 28)], pale, stroke="none", sw=0)
        s.line(76, 80, 92, 80, stroke=pale, sw=4)
        s.circle(52, 64, 22, red, stroke="none", sw=0)
        s.circle(52, 64, 22, "none", stroke=pale, sw=3)
        s.circle(52, 64, 5, pale, stroke="none", sw=0)
    elif weapon == "spear_shield":
        s.line(40, 98, 88, 22, stroke=pale, sw=5)
        s.poly([(88, 22), (94, 12), (92, 28)], pale, stroke="none", sw=0)
        s.path("M40,46 L66,46 L66,70 Q53,90 40,70 Z", red, stroke="none", sw=0)
        s.path("M40,46 L66,46 L66,70 Q53,90 40,70 Z", "none", stroke=pale, sw=3)
    elif weapon == "tall_shield":
        s.rect(42, 26, 44, 70, red, stroke="none", sw=0, rx=8)
        s.rect(42, 26, 44, 70, "none", stroke=pale, sw=3, rx=8)
        s.line(64, 30, 64, 92, stroke=pale, sw=3)
        s.circle(64, 61, 6, pale, stroke="none", sw=0)
    elif weapon == "dagger_leaf":
        s.path("M30,92 Q36,52 72,34 Q60,70 30,92 Z", s.lin([(0, "#9cbf6a"), (1, "#4f7a34")]), stroke="none", sw=0)
        s.line(58, 92, 92, 36, stroke=pale, sw=5)
        s.line(56, 80, 70, 88, stroke=pale, sw=4)
    elif weapon == "hook":
        s.line(40, 100, 80, 26, stroke=wood, sw=5)
        s.path("M80,26 Q100,30 96,50 Q92,62 80,58 Q90,50 86,40 Q84,34 76,34 Z", pale, stroke="none", sw=0)
    elif weapon == "staff":
        s.line(64, 100, 64, 34, stroke=wood, sw=5)
        s.path("M64,36 Q46,30 42,16 M64,36 Q82,30 86,16", "none", stroke=pale, sw=4)
    elif weapon == "bow":
        s.path("M48,22 Q86,62 48,102", "none", stroke=pale, sw=5)
        s.line(48, 22, 48, 102, stroke="#d9cfb8", sw=1.5)
        s.line(40, 62, 96, 62, stroke=pale, sw=3.5)
        s.poly([(96, 62), (86, 56), (86, 68)], pale, stroke="none", sw=0)
    elif weapon == "pitchfork":
        # A farmer's pitchfork and flail: no armour, no shield.
        s.line(44, 102, 80, 28, stroke=wood, sw=4.5)
        for dx in (-7, 0, 7):
            s.line(80 + dx * 0.5, 28 + dx * 0.9, 88 + dx * 0.5, 12 + dx * 0.9, stroke=pale, sw=2.6)
        s.line(74, 24, 86, 30, stroke=pale, sw=2.6)
        s.line(36, 46, 54, 84, stroke=wood, sw=3.5)
        s.rect(28, 36, 9, 16, pale, stroke="none", sw=0, rx=3)
    elif weapon == "sling":
        # A sling whirled overhead, and the stone it throws.
        s.path("M40,96 Q46,62 64,48", "none", stroke=wood, sw=3)
        s.path("M64,48 Q82,30 96,40 Q90,56 70,54 Z", "none", stroke="#c49a6c", sw=2.5)
        s.circle(90, 44, 7, s.rad([(0, "#d9d2c3"), (1, "#7d7468")]), stroke="none", sw=0)
        for i, (x, y) in enumerate([(30, 30), (44, 22), (22, 44)]):
            s.circle(x, y, 3 - i * 0.6, "#bdb29b", stroke="none", sw=0)
    elif weapon == "javelins":
        for dx in (-12, 0, 12):
            s.line(44 + dx, 100, 76 + dx, 26, stroke=pale, sw=3.5)
            s.poly([(76 + dx, 26), (80 + dx, 16), (82 + dx, 30)], pale, stroke="none", sw=0)
    elif weapon == "onager":
        s.rect(30, 84, 68, 8, wood, stroke="none", sw=0, rx=2)
        for x in (40, 88):
            s.circle(x, 94, 8, s.rad([(0, "#c9a16e"), (1, "#5a3a1f")]), stroke="none", sw=0)
        s.line(48, 86, 84, 34, stroke=pale, sw=5)
        s.circle(86, 30, 9, s.rad([(0, "#cfc9bd"), (1, "#7d776d")]), stroke="none", sw=0)
        s.line(74, 86, 74, 62, stroke=wood, sw=4)
    elif weapon == "scorpion":
        # A great crossbow on a frame, its bolt laid.
        s.line(40, 98, 60, 70, stroke=wood, sw=4)
        s.line(84, 98, 64, 70, stroke=wood, sw=4)
        s.line(34, 52, 94, 52, stroke=wood, sw=6)
        s.path("M34,52 Q62,40 94,52", "none", stroke=pale, sw=2)
        s.line(62, 86, 62, 28, stroke=pale, sw=4)
        s.poly([(62, 20), (56, 32), (68, 32)], pale, stroke="none", sw=0)
    elif weapon == "ram":
        # An iron-capped log under a hide roof, on wheels.
        s.path("M28,64 L62,38 L96,64 Z", s.lin([(0, "#a0805c"), (1, "#5b4129")], 0, 0, 0, 1), stroke="none", sw=0)
        s.rect(22, 70, 84, 12, wood, stroke="none", sw=0, rx=5)
        s.rect(96, 68, 12, 16, pale, stroke="none", sw=0, rx=3)
        for x in (40, 84):
            s.circle(x, 94, 8, s.rad([(0, "#c9a16e"), (1, "#5a3a1f")]), stroke="none", sw=0)
    elif weapon == "firepot":
        s.circle(60, 70, 22, s.rad([(0, "#5a4129"), (1, "#2b211a")]), stroke="none", sw=0)
        s.circle(60, 70, 22, "none", stroke=pale, sw=3)
        s.line(68, 50, 78, 34, stroke=pale, sw=3)
        s.path("M78,34 Q92,24 84,14 Q96,20 94,34 Q90,42 78,34 Z", s.rad(FIRE), stroke="none", sw=0)
    elif weapon == "horse":
        horse_head(s, pale)
    elif weapon == "bear":
        s.path("M34,96 Q30,62 46,46 Q42,34 52,30 Q58,36 58,42 Q64,40 70,42 Q70,36 76,30 Q86,34 82,46 Q98,62 94,96 Z", pale, stroke="none", sw=0)
        s.ellipse(64, 74, 12, 9, "#bdb29b", stroke="none", sw=0)
        s.circle(64, 70, 4, "#1d232c", stroke="none", sw=0)
        for x in (52, 76):
            s.circle(x, 58, 3, "#1d232c", stroke="none", sw=0)
    # Who they serve.
    if mark == "perun":
        s.path("M28,24 L38,24 L32,36 L40,36 L26,54 L30,40 L24,40 Z", "#f2cf72", stroke="none", sw=0)
    elif mark == "veles":
        s.path("M24,44 Q22,28 34,22 Q30,32 36,40 M44,44 Q46,28 34,22", "none", stroke="#9cbf6a", sw=3)
    elif mark == "crown":
        s.poly([(22, 40), (22, 26), (29, 33), (34, 22), (39, 33), (46, 26), (46, 40)], "#f2cf72", stroke="none", sw=0)
    elif mark == "poison":
        s.path("M32,22 Q42,36 42,42 Q42,50 32,50 Q22,50 22,42 Q22,36 32,22 Z", s.rad([(0, "#c4e08a"), (1, "#4f7a34")]), stroke="none", sw=0)
    elif mark == "boar":
        s.path("M24,44 Q26,30 40,30 L46,36 L40,44 Z", "#bdb29b", stroke="none", sw=0)
        s.path("M42,40 Q48,40 46,32", "none", stroke="#fbf5e6", sw=2)
    elif mark == "moon":
        s.path("M38,20 Q22,24 22,38 Q22,52 38,56 Q28,46 28,38 Q28,28 38,20 Z", "#dfe7eb", stroke="none", sw=0)
    elif mark == "sack":
        s.path("M92,96 Q84,84 90,76 L102,76 Q108,84 100,96 Z", s.lin([(0, "#d9c39a"), (1, "#8c6a45")]), stroke="none", sw=0)
    elif mark == "bow":
        s.path("M86,70 Q108,84 96,104", "none", stroke="#d9cfb8", sw=3.5)
    elif mark == "fire":
        s.path("M98,104 Q86,92 94,78 Q96,88 102,88 Q100,76 108,70 Q116,90 106,104 Z", s.rad(FIRE, 0.5, 0.7, 0.7), stroke="none", sw=0)
    elif mark in ("coin", "coin_bow"):
        # A silver coin stamped with a cross: they serve whoever pays.
        s.circle(32, 34, 11, s.rad([(0, "#f4f6f8"), (0.7, "#b9c0c8"), (1, "#7d858f")]), stroke="none", sw=0)
        s.circle(32, 34, 8, "none", stroke="#8a929c", sw=1.4)
        s.line(32, 28, 32, 40, stroke="#8a929c", sw=1.6)
        s.line(26, 34, 38, 34, stroke="#8a929c", sw=1.6)
        if mark == "coin_bow":
            s.path("M86,70 Q108,84 96,104", "none", stroke="#d9cfb8", sw=3.5)
    for i in range(tier):
        s.circle(64 + (i - (tier - 1) / 2) * 10, 104, 3.2, "#f2cf72", stroke="none", sw=0)


# The enemy's units: the same enamel medallion in an iron rim run with
# madder, so a glance tells theirs from ours (gold). Kinds that share a
# shape share its drawing.
ENEMY_UNITS = {
    "north": ["grey_wolf", "leshy_thrall", "cave_bear", "volkolak", "upyr", "likho", "zmey_whelp",
              "rusalka", "vila", "black_boar", "div", "firebird"],
    "east": ["steppe_raider", "horse_archer", "lancer", "shaman", "khans_guard", "scaling_ladders",
             "steppe_levy", "kipchak_bowman", "kurgan_guard", "fire_archer", "bagatur", "khans_marksman", "cataphract"],
    "order": ["zealot", "crossbowman", "knight_brother", "inquisitor", "siege_ram", "catapult", "siege_tower",
              "sergeant_rider", "arbalester", "templar", "pavise_crossbowman", "grand_knight", "throne_champion",
              "fire_priest", "lord_marshal"],
}
ENEMY_RIM = ("#d98a7a", "#8e2f26", "#3e1410")


def horse_head(s, pale):
    s.path("M44,100 L48,70 Q46,48 58,32 L66,22 L70,34 Q86,40 90,56 L84,62 L70,56 Q68,72 76,100 Z", pale, stroke="none", sw=0)
    s.circle(70, 42, 2.5, "#1d232c", stroke="none", sw=0)


def wolf_head(s, pale):
    s.path("M30,86 L44,64 L40,30 L56,48 Q64,44 72,48 L88,30 L84,64 L100,86 L74,80 L64,96 L54,80 Z", pale, stroke="none", sw=0)
    for x in (54, 74):
        s.poly([(x - 5, 62), (x + 5, 62), (x, 66)], "#c9614a", stroke="none", sw=0)


def enemy(kind):
    s = Svg()
    pale = enamel(s, ENEMY_RIM)
    red = s.lin([(0, "#e07a62"), (1, "#8e2f26")], 0, 0, 1, 1)
    if kind == "chernobog_avatar":
        # The Black God in flesh: a horned shadow with burning eyes.
        dark = s.lin([(0, "#3a3240"), (1, "#0c0a10")], 0, 0, 0, 1)
        s.path("M24,108 Q30,60 64,48 Q98,60 104,108 Z", dark, stroke="none", sw=0)
        s.circle(64, 46, 20, dark, stroke="none", sw=0)
        for side in (-1, 1):
            s.path(f"M{64 + side * 14},34 Q{64 + side * 34},26 {64 + side * 36},6 Q{64 + side * 26},22 {64 + side * 8},28 Z", pale, stroke="none", sw=0)
        glow = s.rad([(0, "#fff3a0"), (0.5, "#ff6a2a"), (1, "#a83a2c", 0)])
        for x in (56, 72):
            s.ellipse(x, 46, 6, 4, glow, stroke="none", sw=0)
        s.path("M48,108 L56,74 L64,96 L72,74 L80,108", "none", stroke="#a83a2c", sw=3, opacity=0.8)
        return s
    if kind == "leshen":
        # The forest's lord: a bark-dark face crowned with antlers, mossy
        # beard and green-glowing eyes.
        bark = s.lin([(0, "#5a4632"), (1, "#24190f")], 0, 0, 0, 1)
        moss = s.lin([(0, "#8fbf5a"), (1, "#3f6a26")], 0, 0, 0, 1)
        s.path("M30,110 Q34,66 64,56 Q94,66 98,110 Z", moss, stroke="none", sw=0)
        s.path("M44,50 Q44,30 64,28 Q84,30 84,50 L80,82 Q64,98 48,82 Z", bark, stroke="none", sw=0)
        for side in (-1, 1):
            s.path(f"M{64 + side * 12},32 Q{64 + side * 26},20 {64 + side * 30},6 M{64 + side * 22},22 Q{64 + side * 34},20 {64 + side * 42},14 M{64 + side * 27},13 Q{64 + side * 22},6 {64 + side * 20},2", "none", stroke=pale, sw=4)
        glow = s.rad([(0, "#f4ffb0"), (0.5, "#9ee04a"), (1, "#3f6a26", 0)])
        for x in (56, 72):
            s.ellipse(x, 50, 5, 3.5, glow, stroke="none", sw=0)
        s.path("M52,74 Q64,104 76,74 Q70,84 64,86 Q58,84 52,74 Z", moss, stroke="none", sw=0)
        return s
    if kind in ("grey_wolf", "volkolak"):
        wolf_head(s, pale)
        if kind == "volkolak":
            s.path("M64,18 A9,9 0 1,0 64,36 A12,12 0 0,1 64,18 Z", "#e6dcc2", stroke="none", sw=0)
    elif kind == "cave_bear":
        s.circle(64, 66, 28, pale, stroke="none", sw=0)
        for x in (42, 86):
            s.circle(x, 42, 10, pale, stroke="none", sw=0)
        s.ellipse(64, 78, 11, 8, "#bdb29b", stroke="none", sw=0)
        s.circle(64, 74, 4, "#1d232c", stroke="none", sw=0)
        for x in (54, 74):
            s.circle(x, 60, 3, "#1d232c", stroke="none", sw=0)
    elif kind == "leshy_thrall":
        s.path("M50,100 Q48,70 64,56 Q80,70 78,100 Z", pale, stroke="none", sw=0)
        for side in (-1, 1):
            s.path(f"M{64 + side * 6},56 Q{64 + side * 22},40 {64 + side * 30},22 M{64 + side * 18},44 Q{64 + side * 30},42 {64 + side * 38},34", "none", stroke=pale, sw=4)
        for x in (58, 70):
            s.circle(x, 72, 3, "#9cbf6a", stroke="none", sw=0)
    elif kind == "upyr":
        s.path("M18,58 Q40,40 64,54 Q88,40 110,58 L98,62 L92,74 L80,66 L64,84 L48,66 L36,74 L30,62 Z", pale, stroke="none", sw=0)
        for x in (58, 70):
            s.poly([(x - 3, 84), (x + 3, 84), (x, 96)], pale, stroke="none", sw=0)
    elif kind == "likho":
        # One-eyed Likho: a single great eye.
        s.path("M20,62 Q64,22 108,62 Q64,102 20,62 Z", pale, stroke="none", sw=0)
        s.circle(64, 62, 18, red, stroke="none", sw=0)
        s.circle(64, 62, 8, "#11151a", stroke="none", sw=0)
        s.circle(59, 57, 3, "#ffffff", stroke="none", sw=0)
    elif kind == "zmey_whelp":
        s.path("M28,92 Q36,56 64,46 L80,30 L84,44 Q100,48 104,62 L90,66 Q78,64 72,72 Q60,84 64,100 Z", pale, stroke="none", sw=0)
        s.circle(86, 52, 2.5, "#1d232c", stroke="none", sw=0)
        s.path("M104,62 Q112,66 108,74 Q100,70 98,66 Z", s.lin([(0, "#ffd27a"), (1, "#e8642c")]), stroke="none", sw=0)
    elif kind == "steppe_raider":
        s.path("M34,96 Q50,52 96,26 Q66,58 44,100 Z", pale, stroke="none", sw=0)
        s.line(34, 96, 46, 104, stroke="#c9a16e", sw=5)
    elif kind == "horse_archer":
        horse_head(s, pale)
        s.path("M92,28 Q72,62 92,96", "none", stroke="#e6dcc2", sw=4)
    elif kind == "lancer":
        horse_head(s, pale)
        s.line(98, 100, 98, 20, stroke="#e6dcc2", sw=3)
        s.poly([(98, 20), (112, 26), (98, 32)], red, stroke="none", sw=0)
    elif kind == "shaman":
        s.circle(64, 62, 30, pale, stroke="none", sw=0)
        s.circle(64, 62, 22, "none", stroke="#8e2f26", sw=2.5)
        s.path("M64,44 L64,80 M48,62 L80,62 M54,50 L74,74 M74,50 L54,74", "none", stroke="#8e2f26", sw=2.5)
    elif kind == "khans_guard":
        s.path("M40,90 Q40,58 64,44 Q88,58 88,90 Z", pale, stroke="none", sw=0)
        s.line(64, 44, 64, 22, stroke=pale, sw=4)
        s.path("M64,22 Q80,26 84,40 Q72,32 64,30 Z", red, stroke="none", sw=0)
        s.rect(40, 88, 48, 8, "#bdb29b", stroke="none", sw=0, rx=2)
    elif kind == "zealot":
        s.path("M40,30 L88,30 L88,64 Q88,92 64,104 Q40,92 40,64 Z", pale, stroke="none", sw=0)
        s.path("M50,64 L54,46 L60,56 L64,42 L68,56 L74,46 L78,64 Z", "#b48a2e", stroke="none", sw=0)
    elif kind == "crossbowman":
        s.line(64, 28, 64, 100, stroke=pale, sw=6)
        s.path("M30,52 Q64,36 98,52", "none", stroke=pale, sw=5)
        s.line(30, 52, 64, 72, stroke="#d9cfb8", sw=1.5)
        s.line(98, 52, 64, 72, stroke="#d9cfb8", sw=1.5)
    elif kind == "knight_brother":
        horse_head(s, pale)
        s.path("M56,32 L60,18 L66,28 L72,16 L76,30 Z", "#b48a2e", stroke="none", sw=0)
    elif kind == "inquisitor":
        s.rect(58, 60, 12, 42, pale, stroke="none", sw=0, rx=3)
        s.path("M64,20 Q84,40 74,58 L54,58 Q44,40 64,20 Z", s.lin([(0, "#ffd27a"), (0.6, "#e8642c"), (1, "#8e2f26")]), stroke="none", sw=0)
    elif kind == "rusalka":
        # A water maiden: long hair over a wave, a stone to hurl.
        s.path("M64,24 Q84,30 82,56 Q80,80 92,98 L36,98 Q48,80 46,56 Q44,30 64,24 Z", pale, stroke="none", sw=0)
        s.path("M28,98 Q40,88 52,98 Q64,108 76,98 Q88,88 100,98", "none", stroke="#7fb6cf", sw=4)
        s.circle(98, 40, 8, "#bdb29b", stroke="none", sw=0)
    elif kind == "vila":
        # A storm vila: wings and a lightning bolt.
        s.path("M64,40 Q40,20 18,34 Q36,44 40,60 Q52,52 64,58 Q76,52 88,60 Q92,44 110,34 Q88,20 64,40 Z", pale, stroke="none", sw=0)
        s.poly([(66, 52), (54, 78), (66, 76), (58, 104), (80, 70), (68, 72), (76, 52)], s.lin([(0, "#fff1b0"), (1, "#e2b33c")]), stroke="none", sw=0)
    elif kind == "black_boar":
        s.path("M24,78 Q30,46 64,42 Q96,42 104,66 L108,80 Q90,92 64,92 Q36,92 24,78 Z", pale, stroke="none", sw=0)
        s.path("M98,74 Q112,70 110,58 Q104,66 96,66 Z", "#e6dcc2", stroke="none", sw=0)
        s.circle(88, 60, 3, "#c9614a", stroke="none", sw=0)
        for x in (40, 52, 64):
            s.line(x, 44, x - 4, 32, stroke=pale, sw=3)
    elif kind == "div":
        # A giant Div: horned head over huge shoulders.
        s.path("M24,104 Q28,70 44,62 L84,62 Q100,70 104,104 Z", pale, stroke="none", sw=0)
        s.circle(64, 50, 18, pale, stroke="none", sw=0)
        for side in (-1, 1):
            s.path(f"M{64 + side * 12},38 Q{64 + side * 28},26 {64 + side * 24},12", "none", stroke="#e6dcc2", sw=5)
        for x in (57, 71):
            s.circle(x, 50, 3, "#c9614a", stroke="none", sw=0)
    elif kind == "firebird":
        fire = s.lin([(0, "#fff1b0"), (0.5, "#ffb347"), (1, "#c2410c")], 0, 0, 1, 1)
        s.path("M64,30 Q76,40 74,58 Q96,50 110,30 Q104,64 78,74 Q92,88 100,106 Q76,94 64,80 Q52,94 28,106 Q36,88 50,74 Q24,64 18,30 Q32,50 54,58 Q52,40 64,30 Z", fire, stroke="none", sw=0)
        s.circle(64, 46, 3, "#1d232c", stroke="none", sw=0)
    elif kind == "steppe_levy":
        s.line(42, 100, 82, 28, stroke="#c9a16e", sw=5)
        s.poly([(82, 28), (90, 18), (88, 34)], pale, stroke="none", sw=0)
        s.circle(52, 66, 16, pale, stroke="none", sw=0)
        s.circle(52, 66, 5, "#8e2f26", stroke="none", sw=0)
    elif kind == "kipchak_bowman":
        s.path("M44,24 Q20,62 44,100", "none", stroke=pale, sw=5)
        s.path("M44,24 Q58,62 44,100", "none", stroke="#d9cfb8", sw=1.5)
        s.line(36, 62, 100, 62, stroke=pale, sw=3.5)
        s.poly([(100, 62), (90, 56), (90, 68)], pale, stroke="none", sw=0)
        s.path("M78,24 L98,24 L94,40 L82,40 Z", red, stroke="none", sw=0)
    elif kind == "kurgan_guard":
        s.path("M28,100 L64,30 L100,100 Z", s.lin([(0, "#c9b48a"), (1, "#6b5a3a")], 0, 0, 0, 1), stroke="none", sw=0)
        s.path("M48,100 L48,70 Q64,58 80,70 L80,100 Z", pale, stroke="none", sw=0)
        s.line(64, 52, 64, 100, stroke="#8e2f26", sw=3)
    elif kind == "fire_archer":
        s.path("M40,24 Q78,62 40,100", "none", stroke=pale, sw=5)
        s.line(40, 24, 40, 100, stroke="#d9cfb8", sw=1.5)
        s.line(34, 62, 92, 62, stroke=pale, sw=3.5)
        s.path("M92,62 Q104,50 100,40 Q110,52 108,62 Q110,74 98,82 Q104,70 92,62 Z", s.lin([(0, "#ffd27a"), (1, "#e8642c")]), stroke="none", sw=0)
    elif kind == "bagatur":
        s.path("M40,104 Q40,64 64,56 Q88,64 88,104 Z", pale, stroke="none", sw=0)
        s.path("M44,52 Q64,20 84,52 Z", "#b48a2e", stroke="none", sw=0)
        s.line(64, 24, 64, 12, stroke="#b48a2e", sw=3)
        s.line(92, 104, 104, 40, stroke=pale, sw=5)
        s.path("M104,40 Q118,48 108,62 Q104,52 100,50 Z", pale, stroke="none", sw=0)
    elif kind == "khans_marksman":
        s.path("M48,22 Q86,62 48,102", "none", stroke="#b48a2e", sw=6)
        s.line(48, 22, 48, 102, stroke="#d9cfb8", sw=1.5)
        s.line(38, 62, 100, 62, stroke=pale, sw=3.5)
        s.poly([(100, 62), (90, 56), (90, 68)], pale, stroke="none", sw=0)
        s.circle(78, 30, 7, "#b48a2e", stroke="none", sw=0)
    elif kind == "cataphract":
        horse_head(s, pale)
        for y in (60, 70, 80, 90):
            s.line(52, y, 74, y + 4, stroke="#8d98a6", sw=3)
        s.line(98, 100, 98, 16, stroke="#e6dcc2", sw=4)
        s.poly([(98, 16), (104, 28), (92, 28)], pale, stroke="none", sw=0)
    elif kind == "sergeant_rider":
        horse_head(s, pale)
        s.rect(86, 70, 18, 24, red, stroke="none", sw=0, rx=3)
        s.line(95, 72, 95, 92, stroke=pale, sw=2)
    elif kind == "arbalester":
        s.line(64, 24, 64, 104, stroke=pale, sw=7)
        s.path("M26,50 Q64,30 102,50", "none", stroke=pale, sw=6)
        s.line(26, 50, 64, 74, stroke="#d9cfb8", sw=1.5)
        s.line(102, 50, 64, 74, stroke="#d9cfb8", sw=1.5)
        s.circle(64, 92, 8, "none", stroke="#8d98a6", sw=3)
    elif kind == "templar":
        s.path("M36,28 L92,28 L92,66 Q92,96 64,108 Q36,96 36,66 Z", pale, stroke="none", sw=0)
        s.rect(60, 36, 8, 56, red, stroke="none", sw=0)
        s.rect(46, 50, 36, 8, red, stroke="none", sw=0)
    elif kind == "pavise_crossbowman":
        s.rect(30, 30, 46, 72, pale, stroke="none", sw=0, rx=10)
        s.line(53, 34, 53, 98, stroke="#b48a2e", sw=3)
        s.line(82, 40, 82, 100, stroke="#d9cfb8", sw=5)
        s.path("M66,56 Q82,46 100,56", "none", stroke="#d9cfb8", sw=4)
    elif kind == "grand_knight":
        horse_head(s, pale)
        s.path("M52,30 L58,12 L64,26 L70,10 L76,26 L82,12 L84,32 Z", "#b48a2e", stroke="none", sw=0)
        s.line(100, 104, 100, 30, stroke="#e6dcc2", sw=4)
        s.poly([(100, 30), (116, 36), (100, 44)], red, stroke="none", sw=0)
    elif kind == "throne_champion":
        s.line(64, 104, 64, 26, stroke=pale, sw=7)
        s.poly([(58, 30), (64, 12), (70, 30)], pale, stroke="none", sw=0)
        s.line(42, 80, 86, 80, stroke="#b48a2e", sw=6)
        s.path("M44,40 L52,26 L58,38 L64,22 L70,38 L76,26 L84,40 Z", "#b48a2e", stroke="none", sw=0)
    elif kind == "fire_priest":
        s.path("M40,104 Q44,60 64,52 Q84,60 88,104 Z", pale, stroke="none", sw=0)
        s.path("M64,14 Q86,34 76,50 L52,50 Q42,34 64,14 Z", s.lin([(0, "#ffd27a"), (0.6, "#e8642c"), (1, "#8e2f26")]), stroke="none", sw=0)
        s.rect(60, 66, 8, 28, red, stroke="none", sw=0)
        s.rect(52, 74, 24, 7, red, stroke="none", sw=0)
    elif kind == "lord_marshal":
        horse_head(s, pale)
        s.path("M50,30 L56,10 L64,24 L72,8 L80,24 L88,10 L90,32 Z", "#e2b33c", stroke="none", sw=0)
        s.line(100, 104, 100, 20, stroke="#e6dcc2", sw=3)
        s.path("M100,22 L120,28 L100,40 Z", "#e2b33c", stroke="none", sw=0)
        for y in (64, 76, 88):
            s.line(50, y, 72, y + 4, stroke="#b48a2e", sw=3)
    elif kind == "siege_ram":
        s.path("M24,64 L64,36 L104,64 Z", pale, stroke="none", sw=0)
        s.rect(20, 66, 88, 12, s.lin([(0, "#b78d5e"), (1, "#594027")], 0, 0, 0, 1), stroke="none", sw=0, rx=4)
        s.circle(20, 72, 8, "#8d98a6", stroke="none", sw=0)
        for x in (38, 90):
            s.circle(x, 90, 9, s.rad([(0, "#c9a16e"), (1, "#5a3a1f")]), stroke="none", sw=0)
    elif kind == "catapult":
        s.rect(26, 84, 76, 10, s.lin([(0, "#b78d5e"), (1, "#594027")], 0, 0, 0, 1), stroke="none", sw=0, rx=2)
        s.line(44, 86, 92, 32, stroke=pale, sw=6)
        s.circle(92, 32, 9, "none", stroke=pale, sw=4)
        s.line(56, 86, 64, 60, stroke="#d9cfb8", sw=4)
    elif kind == "siege_tower":
        s.path("M42,104 L48,28 L80,28 L86,104 Z", pale, stroke="none", sw=0)
        for y in (48, 68, 88):
            s.line(46, y, 82, y, stroke="#8e2f26", sw=2)
        s.path("M80,30 L104,48 L100,52 L80,38 Z", "#bdb29b", stroke="none", sw=0)
    elif kind == "scaling_ladders":
        s.line(44, 104, 70, 22, stroke=pale, sw=5)
        s.line(64, 104, 90, 22, stroke=pale, sw=5)
        for i in range(6):
            t = (i + 0.6) / 6.4
            s.line(44 + 26 * t, 104 - 82 * t, 64 + 26 * t, 104 - 82 * t, stroke=pale, sw=3.5)
    return s


def faction(front):
    """A horde's heraldic shield: its colour and its sign."""
    s = Svg()
    field = {
        "north": ("#3d5a49", "#1f3328"),
        "east": ("#b07a32", "#5e3c12"),
        "order": ("#8c2a2f", "#43121a"),
    }[front]
    soft_shadow(s, 66, 120, 40, 7, 0.35)
    shield = "M24,14 L104,14 L104,58 Q104,98 64,118 Q24,98 24,58 Z"
    s.path(shield, s.lin([(0, "#f3d98f"), (0.5, "#b48a2e"), (1, "#7a5a17")], 0, 0, 1, 1), stroke="none", sw=0)
    s.path("M30,20 L98,20 L98,58 Q98,94 64,111 Q30,94 30,58 Z", s.rad([(0, field[0]), (1, field[1])], 0.4, 0.3, 0.9), stroke="none", sw=0)
    pale = s.lin([(0, "#fbf5e6"), (1, "#c9bea6")], 0, 0, 1, 1)
    if front == "north":
        for dx in (-16, 0, 16):
            s.path(f"M{64 + dx - 4},{34} Q{64 + dx + 8},{64} {64 + dx - 2},{96} Q{64 + dx + 2},{64} {64 + dx - 4},{34} Z", pale, stroke="none", sw=0)
    elif front == "east":
        s.path("M78,34 A28,28 0 1,0 78,90 A22,22 0 1,1 78,34 Z", pale, stroke="none", sw=0)
        s.path("M80,52 L84,62 L94,62 L86,68 L89,78 L80,72 L71,78 L74,68 L66,62 L76,62 Z", pale, stroke="none", sw=0)
    else:
        s.path("M40,82 L44,52 L54,66 L64,44 L74,66 L84,52 L88,82 Z", s.lin([(0, "#fff3b8"), (0.5, "#e2b33c"), (1, "#8a6212")], 0, 0, 1, 1), stroke="none", sw=0)
        s.rect(40, 82, 48, 8, "#c99a2e", stroke="none", sw=0)
    return s

# The clans' arms, each after a historic Slavic coat of arms with its animal
# (docs/art-style.md, Clans): the field's tincture, then the charge.
ARGENT = ("#f4f2ec", "#cfcbc0")
AZURE = ("#3a6fb8", "#1f4482")
OR = ("#f1cd4c", "#c99a22")
SABLE = "#2a2421"
GULES = "#c62f2c"
VERT = "#3f8a3c"
CLAN_FIELDS = {
    "jelen": ARGENT,   # Nizhny Novgorod: a red stag walking, on silver
    "rys": AZURE,      # Gomel: a gold lynx lying, on blue
    "medved": ARGENT,  # Yaroslavl: a black bear upright with a gold poleaxe, on silver
    "bobr": ARGENT,    # Bobrov (1781): a beaver in its own colour, on silver
    "sokol": OR,       # Sokołów Podlaski: a falcon on an oak branch, a ring in its beak, on gold
    "volk": AZURE,     # Vovchansk (1781): a silver wolf running on green ground, on blue
    "tur": OR,         # an aurochs' head, black, on gold
    "gavran": ARGENT,  # a black raven standing, on silver
    "lisica": ("#4f9a4a", "#2c6a2a"),  # a red fox leaping, on green
    "zmija": AZURE,    # a gold serpent coiled, on blue
}


def charge(s, parts, fill, outline=SABLE, width=2.4):
    """An animal or a thing on a shield: its outline all round first, then
    its colour, so that limbs and body read as one figure. `parts` are
    ("area", path) or ("limb", path, thickness)."""
    for part in parts:
        if part[0] == "area":
            s.path(part[1], outline, stroke=outline, sw=width * 2)
        else:
            s.path(part[1], "none", stroke=outline, sw=part[2] + width * 2)
    for part in parts:
        if part[0] == "area":
            s.path(part[1], fill, stroke="none", sw=0)
        else:
            s.path(part[1], "none", stroke=fill, sw=part[2])


# Where each charge lies as drawn (x0, y0, x1, y1), measured by rendering it
# alone (tools/art/generate.py --measure-charges): the medallion scales and
# centres it from this.
CHARGE_BOX = {
    "jelen": (26.2, 14.5, 93.8, 98.5), "rys": (26.5, 28.0, 99.0, 88.0), "medved": (31.8, 19.5, 96.5, 105.5),
    "bobr": (25.2, 47.2, 99.8, 87.0), "sokol": (28.5, 24.8, 99.5, 102.8), "volk": (22.5, 39.5, 98.5, 84.5),
    "tur": (24.5, 20.5, 103.5, 98.5), "gavran": (25.5, 36.2, 104.5, 101.8), "lisica": (21.5, 27.5, 110.8, 84.2), "zmija": (26.2, 27.5, 91.2, 103.0),
}
CHARGES = {}


def clan_emblem(clan):
    """A clan's arms in a gilded roundel, its animal in the middle (see
    CLAN_FIELDS). Laid in mosaic afterwards (MOSAIC)."""
    s = Svg()
    field = CLAN_FIELDS[clan]
    s.circle(64, 64, 57, s.lin([(0, "#f6dc8c"), (0.5, "#b48a2e"), (1, "#6e5014")], 0, 0, 1, 1), stroke="#4a3610", sw=1.5)
    s.circle(64, 64, 49, s.lin([(0, field[0]), (1, field[1])], 0.2, 0, 0.8, 1), stroke="#4a3610", sw=1.5)
    # Pearls round the rim, as on the medallions of the old churches.
    for i in range(36):
        a = math.tau * i / 36
        s.circle(64 + 53 * math.cos(a), 64 + 53 * math.sin(a), 1.5, "#fbf3d6", stroke="none", sw=0)
    gid = f"c{next(GRADIENT_IDS)}"
    s.defs.append(f'<clipPath id="{gid}"><circle cx="64" cy="64" r="48.2"/></clipPath>')
    first = len(s.parts)
    x0, y0, x1, y1 = CHARGE_BOX[clan]
    w, h = x1 - x0, y1 - y0
    scale = min(76.0 / w, 72.0 / h)
    cy = 64.0
    if clan == "volk":
        # The wolf runs over green ground: the two together in the middle.
        cy = 58.0
        top = cy + h * scale / 2 - 3
        s.path(f"M8,{fmt(top + 4)} Q64,{fmt(top - 6)} 120,{fmt(top + 4)} L120,120 L8,120 Z", VERT, stroke=SABLE, sw=1.6)
    ground = "".join(s.parts[first:])
    del s.parts[first:]
    CHARGES[clan](s)
    body = "".join(s.parts[first:])
    del s.parts[first:]
    tx, ty = 64 - (x0 + w / 2) * scale, cy - (y0 + h / 2) * scale
    s.add(f'<g clip-path="url(#{gid})">{ground}<g transform="translate({fmt(tx)},{fmt(ty)}) scale({fmt(scale)})">{body}</g></g>')
    # Light across the upper left, as on glass.
    s.path("M26,48 A40,40 0 0 1 64,22 L64,28 A34,34 0 0 0 31,50 Z", "#ffffff", stroke="none", sw=0, opacity=0.14)
    return s


def stag(s):
    """A red stag walking to the left, black antlers and hooves."""
    for d in ("M47,39 Q49,30 45,22 Q42,17 37,19", "M47,33 L40,30", "M46,27 L39,24", "M45,22 L49,16",
              "M51,38 Q56,30 55,21", "M54,31 L60,28", "M55,25 L61,21"):
        s.path(d, "none", stroke=SABLE, sw=2.6)
    charge(s, [
        ("limb", "M56,72 L55,84 L56,94", 4.2),
        ("limb", "M51,70 L45,79 L49,87", 4.2),
        ("limb", "M83,71 L85,83 L87,94", 4.2),
        ("limb", "M77,72 L74,84 L72,94", 4.2),
        ("area", "M50,60 Q58,55 70,56 Q82,55 87,60 Q91,65 87,71 Q80,76 68,75 Q56,76 51,72 Q46,66 50,60 Z"),
        ("area", "M50,68 Q46,58 45,50 L52,45 Q56,54 60,62 Z"),
        ("area", "M53,46 Q51,38 45,37 Q38,37 34,41 L29,46 Q28,49 31,50 L37,50 Q44,50 48,53 Z"),
        ("area", "M50,41 Q57,35 60,39 Q56,43 50,45 Z"),
        ("area", "M86,59 Q92,55 91,63 Z"),
    ], GULES)
    for x, y in ((56, 94), (49, 87), (87, 94), (72, 94)):
        s.circle(x, y, 2.4, SABLE, stroke="none", sw=0)
    s.circle(41, 42, 1.5, SABLE, stroke="none", sw=0)
    s.circle(29.5, 47.5, 1.2, SABLE, stroke="none", sw=0)


def lynx(s):
    """A gold lynx lying to the left, spotted, its ears tufted."""
    gold = "#f0c246"
    charge(s, [
        ("limb", "M90,70 Q95,64 94,58", 4.5),
        ("area", "M45,57 L58,60 L57,71 L47,68 Z"),
        ("limb", "M54,80 L37,81", 5),
        ("limb", "M62,81 L45,83", 5),
        ("area", "M44,72 Q46,62 56,60 L80,60 Q92,60 93,70 Q94,80 86,82 L50,82 Q42,80 44,72 Z"),
        ("area", "M37,47 L38,34 L45,44 Z"),
        ("area", "M47,44 L53,34 L54,48 Z"),
        ("area", "M32,59 Q30,49 38,45 Q46,42 52,46 Q57,51 56,58 Q54,65 46,67 Q37,68 32,59 Z"),
        ("area", "M35,64 L29,69 L39,67 Z"),
    ], gold)
    s.path("M94,58 L94,53", "none", stroke=SABLE, sw=4.5)
    for x, y in ((38, 34), (53, 34)):
        s.path(f"M{x},{y} L{x},{y - 5}", "none", stroke=SABLE, sw=1.6)
    for x, y in ((60, 66), (67, 71), (73, 65), (79, 72), (85, 67), (64, 77), (75, 77), (69, 62), (82, 63), (88, 75), (55, 72)):
        s.circle(x, y, 1.6, SABLE, stroke="none", sw=0)
    s.path("M36,53 Q39,51 42,53 Q39,55 36,53 Z", SABLE, stroke="none", sw=0)
    s.path("M31,57 L34,57 L32.5,59 Z", SABLE, stroke="none", sw=0)
    s.path("M32.5,59 Q33,62 36,62", "none", stroke=SABLE, sw=1)


def bear(s):
    """A black bear upright to the left, a gold poleaxe on its shoulder."""
    gold = s.lin([(0, "#ffe38a"), (1, "#c98f1e")], 0, 0, 1, 1)
    charge(s, [
        ("limb", "M36,78 L84,26", 3),
        ("area", "M80,22 Q94,24 94,38 Q88,32 80,34 Z"),
    ], gold)
    charge(s, [
        ("limb", "M60,88 L58,98 L51,99", 8),
        ("limb", "M71,88 L71,98 L64,99", 8),
        ("limb", "M60,62 L48,68 L44,64", 7),
        ("area", "M52,52 Q50,40 58,37 Q67,36 71,45 Q79,57 78,73 Q78,87 70,93 L57,93 Q49,84 50,71 Q49,60 52,52 Z"),
        ("area", "M61,41 Q61,31 53,29 Q46,29 42,33 L35,35 Q33,38 36,39 L44,41 Q50,45 61,45 Z"),
        ("area", "M53,30 Q52,24 57,25 Q59,28 57,31 Z"),
    ], "#3a322d", outline="#16110f")
    # The near paw grips the shaft.
    charge(s, [("limb", "M58,52 L50,56 L46,53", 7)], "#3a322d", outline="#16110f")
    s.circle(42, 35, 1.4, "#e8e0d0", stroke="none", sw=0)
    s.path("M35,35 L33,36", "none", stroke="#e8e0d0", sw=1)


def beaver(s):
    """A beaver in its own brown, walking to the left."""
    brown = s.lin([(0, "#9a6a3c"), (1, "#5e3a1c")], 0, 0, 0, 1)
    charge(s, [
        ("area", "M80,66 Q92,64 97,72 Q98,80 92,82 Q86,78 79,74 Z"),
    ], "#4a3424")
    for d in ("M84,68 L92,79", "M88,67 L95,76", "M82,73 L95,72", "M83,77 L93,79"):
        s.path(d, "none", stroke="#2a1d14", sw=0.8)
    charge(s, [
        ("limb", "M46,72 L43,81", 5),
        ("limb", "M55,74 L57,82", 5),
        ("limb", "M70,73 L68,82", 5),
        ("limb", "M77,71 L80,80", 5),
        ("area", "M37,66 Q38,52 55,50 Q73,48 82,60 Q86,68 82,74 Q60,78 41,75 Q36,72 37,66 Z"),
        ("area", "M42,58 Q34,55 29,61 Q26,66 30,68 L42,70 Z"),
        ("area", "M39,55 Q40,51 43,53 Q43,56 41,57 Z"),
    ], brown)
    s.rect(29.5, 67, 3, 3.6, "#fff7e6", stroke=SABLE, sw=0.6)
    s.circle(35, 59, 1.4, SABLE, stroke="none", sw=0)
    s.circle(28.5, 63, 1.2, SABLE, stroke="none", sw=0)


def falcon(s):
    """A falcon on an oak branch, turned to the left, a gold ring in its beak."""
    charge(s, [("limb", "M33,92 Q64,86 95,88", 4)], "#6a4526")
    for x, y, a in ((40, 95, 30), (50, 84, -30), (84, 94, -20), (90, 83, 25)):
        s.add(f'<ellipse cx="{x}" cy="{y}" rx="6.5" ry="3.4" transform="rotate({a} {x} {y})" fill="{VERT}" stroke="{SABLE}" stroke-width="1.2"/>')
    s.ellipse(46, 99, 2.6, 3.2, "#b8862e", stroke=SABLE, sw=1)
    brown = s.lin([(0, "#8d5f34"), (1, "#4e3218")], 0, 0, 1, 1)
    charge(s, [
        ("area", "M61,86 L58,100 L72,100 L71,86 Z"),
        ("area", "M58,40 Q66,34 72,40 Q81,52 80,67 Q80,80 72,89 L60,89 Q52,78 52,64 Q52,50 58,40 Z"),
        ("area", "M58,43 Q53,32 60,28 Q68,25 72,33 Q73,40 68,45 Z"),
    ], brown)
    s.path("M56,48 Q53,64 58,82 L64,84 Q60,64 62,48 Z", "#f3e8cf", stroke="none", sw=0)
    for x, y in ((57, 56), (59, 62), (57, 68), (60, 73), (58, 78), (60, 53)):
        s.path(f"M{x - 1.5},{y} Q{x},{y + 1.6} {x + 1.5},{y}", "none", stroke="#5a3a1c", sw=1)
    s.path("M68,46 Q81,54 80,70 Q79,82 73,90 L70,80 Q66,62 68,46 Z", "#5b3a1c", stroke=SABLE, sw=1)
    for d in ("M71,58 L77,64", "M70,66 L77,72", "M70,74 L75,80"):
        s.path(d, "none", stroke="#3a2412", sw=1)
    for x in (62, 69):
        s.path(f"M{x},88 L{x - 1},93 M{x},88 L{x + 2},93", "none", stroke="#e0a020", sw=1.6)
    s.path("M57,33 L50,35 Q49,39 54,40 Z", "#e8b02a", stroke=SABLE, sw=1.2)
    s.circle(46.5, 41, 3.6, "none", stroke=SABLE, sw=3.4)
    s.circle(46.5, 41, 3.6, "none", stroke="#fbe27a", sw=1.6)
    s.circle(61, 33, 2.2, "#f6d35a", stroke=SABLE, sw=0.8)
    s.circle(61, 33, 1, SABLE, stroke="none", sw=0)
    s.path("M60,36 Q60,41 58,44", "none", stroke="#2a1a0e", sw=1.6)


def wolf(s):
    """A silver wolf running to the left (its ground is the medallion's)."""
    silver = s.lin([(0, "#ffffff"), (1, "#c9ccd2")], 0, 0, 0, 1)
    charge(s, [
        ("area", "M86,60 Q95,54 96,63 Q92,62 87,66 Z"),
        ("limb", "M51,66 L41,72 L33,72", 3.8),
        ("limb", "M56,68 L48,77 L41,79", 3.8),
        ("limb", "M82,66 L89,72 L94,72", 3.8),
        ("limb", "M78,68 L83,78 L90,80", 3.8),
        ("area", "M45,58 Q57,52 74,54 Q86,55 89,60 Q91,66 86,70 L53,70 Q45,67 45,58 Z"),
        ("area", "M49,58 Q45,50 39,50 L31,53 L25,56 Q25,59 29,60 L35,61 Q42,64 49,65 Z"),
        ("area", "M39,51 L43,42 L47,53 Z"),
    ], silver, outline="#3a3f48")
    s.path("M27,59 L34,61", "none", stroke="#c62f2c", sw=1.6)
    s.circle(37, 54, 1.3, SABLE, stroke="none", sw=0)


def aurochs(s):
    """A black aurochs' head, facing out, with great pale horns."""
    horn = s.lin([(0, "#fbf6ea"), (1, "#bdb29b")], 0, 0, 1, 1)
    charge(s, [
        ("limb", "M50,48 Q34,44 30,26", 6),
        ("limb", "M78,48 Q94,44 98,26", 6),
    ], horn)
    charge(s, [
        ("area", "M44,46 Q64,36 84,46 Q90,56 82,66 Q78,88 64,96 Q50,88 46,66 Q38,56 44,46 Z"),
        ("area", "M40,50 L30,56 L42,60 Z"),
        ("area", "M88,50 L98,56 L86,60 Z"),
    ], "#2a2421", outline="#2a2421")
    s.ellipse(64, 88, 10, 6, "#5a4a42", stroke="none", sw=0)
    s.circle(55, 60, 2.5, "#c62f2c", stroke="none", sw=0)
    s.circle(73, 60, 2.5, "#c62f2c", stroke="none", sw=0)


def raven(s):
    """A black raven standing to the left."""
    charge(s, [
        ("limb", "M60,82 L56,96 L50,98", 2.6),
        ("limb", "M68,82 L68,96 L62,98", 2.6),
        ("area", "M40,46 Q48,36 58,40 Q76,44 86,58 Q98,66 102,80 Q86,74 76,80 Q60,86 52,74 Q46,62 44,54 Z"),
        ("area", "M40,46 L28,52 L42,54 Z"),
    ], "#2a2421", outline="#2a2421")
    s.path("M58,56 Q74,58 88,70", "none", stroke="#5a5a6a", sw=2)
    s.circle(47, 46, 2, "#e2b33c", stroke="none", sw=0)


def fox(s):
    """A red fox leaping to the left, its brush high, its tip white."""
    red = s.lin([(0, "#e8743a"), (1, "#b0441c")], 0, 0, 1, 1)
    charge(s, [
        ("limb", "M50,66 L38,76 L30,76", 3.6),
        ("limb", "M56,68 L48,80", 3.6),
        ("limb", "M78,66 L88,78", 3.6),
        ("limb", "M82,64 L94,72", 3.6),
        ("area", "M46,56 Q60,48 78,52 Q88,56 86,64 Q80,70 60,70 Q48,68 46,56 Z"),
        ("area", "M48,58 Q42,48 34,46 L24,50 Q26,54 32,56 Q38,60 46,64 Z"),
        ("area", "M34,47 L36,36 L42,48 Z"),
        ("area", "M84,58 Q100,44 108,30 Q110,46 100,58 Q94,66 86,64 Z"),
    ], red)
    s.path("M104,36 Q108,30 108,30 Q110,40 104,46 Z", "#fbf6ea", stroke="none", sw=0)
    s.circle(33, 50, 1.4, SABLE, stroke="none", sw=0)


def serpent(s):
    """A gold serpent coiled, its head raised to the left."""
    gold = s.lin([(0, "#f6d572"), (1, "#b8862a")], 0, 0, 1, 1)
    charge(s, [
        ("limb", "M64,96 Q36,94 38,76 Q40,60 64,62 Q86,64 84,78 Q82,88 66,86 Q54,84 56,76 Q58,68 68,70", 9),
        ("limb", "M68,70 Q80,60 74,46 Q68,34 52,36", 8),
        ("area", "M54,30 Q40,30 38,38 Q42,44 54,42 Z"),
    ], gold)
    s.circle(46, 36, 1.6, SABLE, stroke="none", sw=0)
    s.path("M38,38 L30,40 M30,40 L27,37 M30,40 L27,43", "none", stroke="#c62f2c", sw=1.4)


CHARGES.update({"jelen": stag, "rys": lynx, "medved": bear, "bobr": beaver, "sokol": falcon, "volk": wolf,
                "tur": aurochs, "gavran": raven, "lisica": fox, "zmija": serpent})


# --- Village interior: buildings and fields in three stages --------------------
# Stage 1: levels 1-3, stage 2: 4-7, stage 3: 8 and up (client Art.building_id).

VILLAGE_BUILDINGS = ["elder_hall", "storehouse", "barracks", "scout_lodge", "caravan_yard", "settlers_lodge", "academy", "granary_temple", "stone_redoubt", "longhouse_hall", "fisherman_hut", "water_wheel", "windmill", "ranch", "mountain_lodge", "masons_guild", "workers_huts", "grain_silo", "blacksmith"]
# The Stables and the Shooting Range, drawn after the rest (their gradient
# ids come last).
MILITARY_BUILDINGS = ["stables", "shooting_range", "heroes_hall"]
FIELDS = ["woodcutter", "quarry", "farm", "iron_mine"]
WALL_TOWERS = ["archer_tower", "gate_tower", "ballista", "murder_holes", "ditch", "watchtower"]


def plot_ground(s, color=("#a08f6a", "#7a6a4b")):
    s.ellipse(64, 104, 58, 19, s.rad([(0, color[0], 0.9), (0.75, color[1], 0.7), (1, color[1], 0)]), stroke="none", sw=0)


def sign(s, x, y, emblem):
    """A small painted board hung on a building: its trade."""
    s.rect(x - 11, y - 11, 22, 22, s.lin([(0, "#c9614a"), (1, "#6e2a1f")], 0, 0, 1, 1), stroke="none", sw=0, rx=3)
    pale = "#f4ead2"
    if emblem == "spears":
        s.line(x - 7, y + 7, x + 7, y - 7, stroke=pale, sw=2.5)
        s.line(x + 7, y + 7, x - 7, y - 7, stroke=pale, sw=2.5)
    elif emblem == "scroll":
        s.rect(x - 7, y - 5, 14, 10, pale, stroke="none", sw=0, rx=2)
    elif emblem == "sheaf":
        for dx in (-5, 0, 5):
            s.line(x, y + 7, x + dx, y - 6, stroke="#f2cf72", sw=2.5)
    elif emblem == "horseshoe":
        s.path(f"M{x - 6},{y + 7} L{x - 6},{y - 1} Q{x - 6},{y - 7} {x},{y - 7} Q{x + 6},{y - 7} {x + 6},{y - 1} L{x + 6},{y + 7}", "none", stroke=pale, sw=3)
    elif emblem == "hammer":
        s.line(x - 5, y + 7, x + 3, y - 3, stroke=pale, sw=2.2)
        s.path(f"M{x - 1},{y - 8} L{x + 8},{y - 1} L{x + 5},{y + 2} L{x - 4},{y - 5} Z", pale, stroke="none", sw=0)
    elif emblem == "bow":
        s.path(f"M{x - 4},{y - 8} Q{x + 8},{y} {x - 4},{y + 8}", "none", stroke=pale, sw=2.5)
        s.line(x - 7, y, x + 8, y, stroke=pale, sw=2)
    elif emblem == "coin":
        s.circle(x, y, 7, "#dfe3e8", stroke="none", sw=0)
        s.line(x, y - 4, x, y + 4, stroke="#7d858f", sw=1.6)
        s.line(x - 4, y, x + 4, y, stroke="#7d858f", sw=1.6)


def standing_horse(s, x, foot, color):
    """A small horse side on, facing right, its hooves at (x, foot)."""
    shape = [(-14, -11), (-10, -15), (4, -15), (8, -21), (12, -23), (15, -19), (11, -17), (8, -11), (7, 0), (5, 0),
             (4, -8), (-8, -8), (-9, 0), (-11, 0), (-12, -9), (-16, -5)]
    soft_shadow(s, x, foot, 14, 3, 0.3)
    s.poly([(x + dx, foot + dy) for dx, dy in shape], s.lin([(0, color), (1, "#2b211a")], 0, 0, 0.4, 1), stroke="none", sw=0)
    s.path(f"M{x - 14},{foot - 11} Q{x - 19},{foot - 8} {x - 18},{foot - 2}", "none", stroke="#2b211a", sw=2)


def cart(s, x, foot, w=34, covered=False):
    soft_shadow(s, x + 2, foot, w * 0.6, 4, 0.3)
    if covered:
        s.path(f"M{fmt(x - w / 2)},{fmt(foot - 10)} Q{fmt(x)},{fmt(foot - 36)} {fmt(x + w / 2)},{fmt(foot - 10)} Z",
               s.lin([(0, "#f4eddc"), (1, "#b9ae96")], 0, 0, 1, 0), stroke="none", sw=0)
    s.rect(x - w / 2, foot - 12, w, 9, s.lin([(0, "#b78d5e"), (1, "#594027")], 0, 0, 0, 1), stroke="none", sw=0, rx=2)
    for dx in (-w / 3, w / 3):
        s.circle(x + dx, foot - 2, 5.5, s.rad([(0, "#c9a16e"), (1, "#5a3a1f")]), stroke="none", sw=0)


def barrel(s, x, foot, r=7):
    s.rect(x - r, foot - r * 2, r * 2, r * 2, s.lin([(0, "#c49a6c"), (0.5, "#8a6440"), (1, "#4f3822")], 0, 0, 1, 0), stroke="none", sw=0, rx=r * 0.4)
    for y in (foot - r * 1.5, foot - r * 0.5):
        s.line(x - r, y, x + r, y, stroke="#3a2a1c", sw=1.4, opacity=0.6)


def banner_pole(s, x, foot, h, color="#a83a2c"):
    s.line(x, foot, x, foot - h, stroke="#5b3f25", sw=2.5)
    s.path(f"M{x},{foot - h} L{x + 18},{foot - h + 4} L{x + 14},{foot - h + 10} L{x + 18},{foot - h + 16} L{x},{foot - h + 14} Z",
           s.lin([(0, color), (1, "#4c1a20")], 0, 0, 1, 0), stroke="none", sw=0)


def building(kind, stage):
    s = Svg()
    plot_ground(s)
    big = [0, 0.82, 0.95, 1.08][stage]
    if kind == "elder_hall":
        wall_kind = ["", "wood", "plaster", "stone"][stage]
        house(s, 58, 110, 64 * big, 34 * big, roof="red" if stage < 3 else "slate", wall=wall_kind, windows=2)
        if stage >= 2:
            banner_pole(s, 104, 108, 58)
        if stage == 3:
            dome(s, 60, 52, 8)
    elif kind == "storehouse":
        house(s, 56, 110, 58 * big, 30 * big, roof="thatch" if stage < 3 else "red", wall="wood", windows=0)
        for i in range(stage):
            barrel(s, 18 + i * 13, 112)
    elif kind == "barracks":
        if stage == 1:
            tent(s, 40, 108, 40)
            tent(s, 84, 110, 36, ("#b98a5e", "#8a5e3c", "#563821"))
        else:
            house(s, 56, 110, 66 * big, 30 * big, roof="slate", wall="wood" if stage == 2 else "stone", windows=2)
            if stage == 3:
                round_tower(s, 108, 112, 16, 50)
        sign(s, 30 if stage > 1 else 64, 70 if stage > 1 else 58, "spears")
    elif kind == "stables":
        # A long low stable by a paddock, more horses in it as it grows.
        house(s, 44, 106, 56 * big, 22 * big, roof="thatch" if stage < 3 else "red", wall="wood", windows=0)
        for i in range(stage):
            standing_horse(s, 82 + i * 14, 114 - (i % 2) * 5, ["#8a5e3c", "#5a4129", "#c9a77a"][i])
        for x in range(74, 124, 10):
            s.line(x, 118, x, 102, stroke="#6e4b2c", sw=2.5)
        for y in (106, 113):
            s.line(72, y, 122, y - 3, stroke="#a8794a", sw=2)
        sign(s, 104, 74, "horseshoe")
    elif kind == "shooting_range":
        # A row of straw butts with painted targets, and a shelter for the bows.
        if stage == 1:
            tent(s, 38, 108, 36, ("#b98a5e", "#8a5e3c", "#563821"))
        else:
            house(s, 38, 110, 42 * big, 24 * big, roof="slate" if stage == 3 else "thatch", wall="wood", windows=1)
        for i in range(stage):
            tx, foot = 80 + i * 17, 116 - i * 4
            s.line(tx, foot, tx, foot - 18, stroke="#6e4b2c", sw=3)
            s.rect(tx - 9, foot - 10, 18, 9, s.lin([(0, "#e3c27a"), (1, "#a8853e")], 0, 0, 0, 1), stroke="none", sw=0, rx=2)
            s.circle(tx, foot - 22, 10, "#f4ead2", stroke="none", sw=0)
            s.circle(tx, foot - 22, 6.5, "#c9614a", stroke="none", sw=0)
            s.circle(tx, foot - 22, 2.5, "#f4ead2", stroke="none", sw=0)
        sign(s, 108, 62, "bow")
    elif kind == "garrison":
        # The village's own hall of arms: a long hall behind a palisade,
        # pitchforks and spears racked by the door; a watchtower at stage 3.
        house(s, 54, 108, 60 * big, 28 * big, roof="thatch" if stage == 1 else ("red" if stage == 2 else "slate"), wall="wood" if stage < 3 else "stone", windows=2)
        for i in range(2 + stage):
            x = 92 + i * 6
            s.line(x, 116, x + 2, 84, stroke="#6e4b2c", sw=2.2)
            s.poly([(x + 2, 84), (x - 1, 90), (x + 5, 90)], "#d9dee4", stroke="none", sw=0)
        for x in range(8, 122, 8):
            s.line(x, 124, x, 112 if stage == 1 else 108, stroke="#6e4b2c", sw=4)
        if stage == 3:
            round_tower(s, 112, 110, 13, 44)
        banner_pole(s, 20, 110, 40 + stage * 6, "#3f6b35")
        sign(s, 34, 72, "spears")
    elif kind in ("spear_ward", "archer_nest", "horse_pen", "drill_yard", "armory", "muster_hall"):
        # A Garrison module: a small works of the hall of arms.
        if kind == "spear_ward":
            house(s, 44, 108, 46 * big, 22 * big, roof="thatch" if stage == 1 else "red", wall="wood", windows=1)
            for i in range(3 + stage):
                x = 78 + i * 7
                s.line(x, 116, x, 74, stroke="#6e4b2c", sw=2.4)
                s.poly([(x, 70), (x - 3, 78), (x + 3, 78)], "#d9dee4", stroke="none", sw=0)
            sign(s, 30, 70, "spears")
        elif kind == "archer_nest":
            for x in (38, 70):
                s.line(x, 118, x, 74, stroke="#6e4b2c", sw=4)
            s.rect(30, 66, 48, 10, s.lin([(0, "#b78d5e"), (1, "#594027")], 0, 0, 0, 1), stroke="none", sw=0, rx=2)
            s.path("M28,66 L54,44 L80,66 Z", s.lin([(0, "#c9a77a"), (1, "#8c6a45")], 0, 0, 1, 0), stroke="none", sw=0)
            for i in range(stage):
                tx = 90 + i * 12
                s.line(tx, 118, tx, 100, stroke="#6e4b2c", sw=3)
                s.circle(tx, 96, 7, "#f4ead2", stroke="none", sw=0)
                s.circle(tx, 96, 4, "#c9614a", stroke="none", sw=0)
            sign(s, 54, 88, "bow")
        elif kind == "horse_pen":
            for x in range(14, 118, 12):
                s.line(x, 118, x, 98, stroke="#6e4b2c", sw=3)
            s.line(12, 104, 116, 104, stroke="#8a6440", sw=2.5)
            s.line(12, 112, 116, 112, stroke="#8a6440", sw=2.5)
            for i in range(stage):
                standing_horse(s, 34 + i * 26, 108 - (i % 2) * 4, ["#8a5e3c", "#5a4129", "#c9a77a"][i])
            sign(s, 100, 80, "horseshoe")
        elif kind == "drill_yard":
            s.ellipse(64, 106, 46, 12, s.rad([(0, "#cdb98c"), (1, "#a08f6a", 0)]), stroke="none", sw=0)
            for i in range(1 + stage):
                x = 30 + i * 22
                s.line(x, 112, x, 80, stroke="#6e4b2c", sw=3)
                s.line(x - 9, 90, x + 9, 90, stroke="#6e4b2c", sw=3)
                s.ellipse(x, 80, 6, 7, "#e3c27a", stroke="none", sw=0)
                s.rect(x - 6, 86, 12, 16, "#c9a77a", stroke="none", sw=0, rx=3)
            banner_pole(s, 110, 112, 40 + stage * 5, "#b5452f")
        elif kind == "armory":
            house(s, 56, 110, 52 * big, 26 * big, roof="slate", wall="stone" if stage > 1 else "wood", windows=0)
            for i in range(2 + stage):
                sx = 30 + i * 13
                s.circle(sx, 96, 6, s.rad([(0, "#c9614a"), (1, "#6e2a1f")]), stroke="none", sw=0)
                s.circle(sx, 96, 6, "none", stroke="#f2cf72", sw=1.4)
            sign(s, 96, 66, "hammer")
        elif kind == "muster_hall":
            house(s, 54, 110, 58 * big, 30 * big, roof="red" if stage < 3 else "slate", wall="wood", windows=2)
            # The horn that calls them back.
            s.path("M92,64 Q104,58 112,44 L116,48 Q110,64 96,70 Z", s.lin([(0, "#f4ead2"), (1, "#bdb29b")], 0, 0, 1, 0), stroke="none", sw=0)
            banner_pole(s, 18, 112, 38 + stage * 6, "#3f6b35")
    elif kind == "mercenary_camp":
        # Sellswords' tents round a fire and a pay chest; a timber hall at
        # stage 2, a palisaded hall with a watchtower at stage 3.
        if stage == 1:
            tent(s, 36, 108, 34, ("#9fa58c", "#6f765e", "#454a39"))
            tent(s, 74, 112, 30, ("#b98a5e", "#8a5e3c", "#563821"))
        else:
            house(s, 50, 110, 58 * big, 28 * big, roof="thatch" if stage == 2 else "slate", wall="wood", windows=1)
            tent(s, 98, 114, 26, ("#9fa58c", "#6f765e", "#454a39"))
        if stage == 3:
            for x in range(10, 120, 9):
                s.line(x, 120, x, 106, stroke="#6e4b2c", sw=4)
            round_tower(s, 112, 112, 14, 46)
        # The fire and the pay chest.
        s.ellipse(92 if stage == 1 else 76, 118, 7, 3, s.rad(FIRE, 0.5, 0.6, 0.7), stroke="none", sw=0)
        barrel(s, 104 if stage == 1 else 26, 118, 6)
        banner_pole(s, 18 if stage < 3 else 60, 112, 44 + stage * 6, "#6f765e")
        sign(s, 58 if stage == 1 else 34, 62 if stage == 1 else 70, "coin")
    elif kind == "heroes_hall":
        # A tall timber hall hung with the shields of its generals.
        house(s, 56, 110, 62 * big, 32 * big, roof="red" if stage < 3 else "slate", wall="wood" if stage < 3 else "plaster", windows=2)
        for i in range(stage + 1):
            sx = 30 + i * 12
            s.circle(sx, 92, 5.5, s.rad([(0, "#c9614a"), (1, "#6e2a1f")]), stroke="none", sw=0)
            s.circle(sx, 92, 5.5, "none", stroke="#f2cf72", sw=1.5)
        banner_pole(s, 104, 110, 40 + stage * 8, "#b48a2e")
    elif kind == "scout_lodge":
        h = [0, 34, 46, 56][stage]
        soft_shadow(s, 66, 112, 26, 6, 0.35)
        for x0, x1 in ((48, 56), (80, 72)):
            s.line(x0, 112, x1, 112 - h, stroke=s.lin([(0, "#a8794a"), (1, "#5b3f25")], 0, 0, 1, 0), sw=6)
        s.line(52, 112 - h * 0.4, 76, 112 - h * 0.62, stroke="#6e4b2c", sw=3)
        house(s, 64, 112 - h, 32, 12, roof="thatch", wall="wood", door=False)
        if stage == 3:
            banner_pole(s, 64, 112 - h - 26, 22)
    elif kind == "caravan_yard":
        house(s, 40, 108, 46 * big, 24 * big, roof="thatch", wall="wood", windows=0)
        for i in range(stage):
            cart(s, 94, 114 - i * 14, covered=i == stage - 1)
    elif kind == "settlers_lodge":
        house(s, 44, 110, 44 * big, 24 * big, roof="thatch", wall="wood")
        cart(s, 94, 112, covered=True)
        if stage == 3:
            house(s, 98, 86, 22, 12, roof="thatch", wall="wood", door=False)
    elif kind == "academy":
        house(s, 58, 110, 62 * big, 34 * big, roof="red", wall="plaster", windows=2)
        sign(s, 26, 88, "scroll")
        if stage == 3:
            s.path("M50,54 Q62,30 74,54 Z", s.rad([(0, "#bfe3ef"), (0.5, "#4f8fb0"), (1, "#24485c")], 0.35, 0.3, 0.8), stroke="none", sw=0)
    elif kind == "granary_temple":
        s.rect(20, 100, 78, 12, s.lin([(0, "#c9c3b7"), (1, "#8a847a")], 0, 0, 0, 1), stroke="none", sw=0)
        house(s, 56, 100, 54 * big, 26 * big, roof="thatch", wall="wood", windows=0)
        sign(s, 26, 82, "sheaf")
        if stage >= 2:
            dome(s, 58, 52 - stage * 3, 6 + stage)
    elif kind == "stone_redoubt":
        w = 76 * big
        soft_shadow(s, 66, 112, w * 0.6, 10, 0.35)
        wall(s, 64 - w / 2, 64 + w / 2, 112, 34)
        s.path("M54,112 L54,94 Q64,84 74,94 L74,112 Z", "#2b211a", stroke="none", sw=0)
        if stage >= 2:
            round_tower(s, 64 - w / 2, 114, 18, 52)
        if stage == 3:
            round_tower(s, 64 + w / 2, 114, 18, 52)
    elif kind == "fisherman_hut":
        # A hut on the bank, a pool of water before it, nets drying on a rack.
        s.ellipse(86, 112, 34, 10, s.rad([(0, "#7fb6cf"), (0.6, "#3f7f9e"), (1, "#2a5a72")]), stroke="none", sw=0)
        house(s, 44, 108, 40 * big, 22 * big, roof="thatch", wall="wood", windows=0)
        s.line(80, 108, 80, 84, stroke="#6e4b2c", sw=2.5)
        s.line(110, 106, 110, 84, stroke="#6e4b2c", sw=2.5)
        s.line(78, 86, 112, 86, stroke="#8b5a2b", sw=2)
        for i in range(3 + stage):
            x = 82 + i * (26 / (2 + stage))
            s.path(f"M{fmt(x)},86 Q{fmt(x + 2)},94 {fmt(x)},100", "none", stroke="#c9b48a", sw=1.2)
        for i in range(stage):
            s.ellipse(70 + i * 9, 116, 4, 1.6, "#d8dde0", stroke="none", sw=0)
    elif kind == "water_wheel":
        # A mill house by a stream, its wheel turning in the water.
        s.rect(64, 108, 60, 10, s.lin([(0, "#7fb6cf"), (1, "#2a5a72")], 0, 0, 0, 1), stroke="none", sw=0, rx=3)
        house(s, 46, 108, 46 * big, 28 * big, roof="red" if stage == 3 else "thatch", wall="wood" if stage < 2 else "plaster", windows=1)
        r = 15 + stage * 2
        cx, cy = 90, 104 - r * 0.4
        s.circle(cx, cy, r, "none", stroke="#6e4b2c", sw=3.2)
        s.circle(cx, cy, r * 0.32, "#8b5a2b", stroke="none", sw=0)
        for i in range(8):
            a = i * 3.14159 / 4
            s.line(cx, cy, cx + math.cos(a) * r, cy + math.sin(a) * r, stroke="#8b5a2b", sw=2)
            s.rect(cx + math.cos(a) * r - 2.5, cy + math.sin(a) * r - 2.5, 5, 5, "#a8794a", stroke="none", sw=0)
    elif kind == "windmill":
        # A tower mill on the hilltop, its four sails to the wind.
        s.path("M14,118 Q64,84 118,118 Z", s.lin([(0, "#9fb35f"), (1, "#5f7a35")], 0, 0, 0, 1), stroke="none", sw=0)
        h = 30 + stage * 6
        s.poly([(54, 108), (74, 108), (70, 108 - h), (58, 108 - h)], s.lin([(0, "#e6dcc2"), (1, "#a39d93")], 0, 0, 1, 0), stroke="none", sw=0)
        s.poly([(55, 108 - h), (73, 108 - h), (64, 96 - h)], s.lin([(0, "#c9614a"), (1, "#6e2a1f")], 0, 0, 1, 1), stroke="none", sw=0)
        s.rect(61, 100, 6, 8, "#2b211a", stroke="none", sw=0, rx=1)
        hub = (64, 100 - h)
        for dx, dy in ((1, -1), (1, 1), (-1, 1), (-1, -1)):
            tip = (hub[0] + dx * 30, hub[1] + dy * 30)
            s.line(hub[0], hub[1], tip[0], tip[1], stroke="#6e4b2c", sw=2.4)
            s.poly([(hub[0] + dx * 8, hub[1] + dy * 8), (tip[0], tip[1]), (tip[0] - dy * 6, tip[1] + dx * 6), (hub[0] + dx * 8 - dy * 5, hub[1] + dy * 8 + dx * 5)], "#c9ad78", stroke="#6e4b2c", sw=1.2, opacity=0.95)
        s.circle(hub[0], hub[1], 3, "#4a3422", stroke="none", sw=0)
    elif kind == "ranch":
        # A barn on the grassland, a fenced paddock and horses grazing.
        s.path("M6,118 Q64,104 122,118 Z", s.lin([(0, "#b9c46a"), (1, "#7c8f3f")], 0, 0, 0, 1), stroke="none", sw=0)
        house(s, 38, 106, 40 * big, 24 * big, roof="red" if stage == 3 else "thatch", wall="wood", windows=0)
        for x in (66, 82, 98, 114):
            s.line(x, 116, x, 100, stroke="#6e4b2c", sw=2.2)
        s.line(66, 103, 114, 103, stroke="#8b5a2b", sw=1.8)
        s.line(66, 110, 114, 110, stroke="#8b5a2b", sw=1.8)
        for i in range(stage):
            hx, hy = 78 + i * 14, 98 - (i % 2) * 6
            coat = ["#7a4a2a", "#3b2a1e", "#c9b48a"][i]
            s.ellipse(hx, hy, 7, 3.6, coat, stroke="none", sw=0)
            s.line(hx + 5, hy - 1, hx + 9, hy - 6, stroke=coat, sw=3)
            s.ellipse(hx + 10, hy - 6, 2.6, 1.6, coat, stroke="none", sw=0)
            for lx in (hx - 4.5, hx - 2, hx + 2.5, hx + 5):
                s.line(lx, hy + 2, lx, hy + 7, stroke=coat, sw=1.4)
            s.line(hx - 7, hy - 1, hx - 10, hy + 4, stroke="#2b211a", sw=1.4)
    elif kind == "mountain_lodge":
        # A stone lodge under a peak, a mine mouth and a pile of logs and ore.
        mountain_body(s, 86, 108, 70, 58 + stage * 6)
        s.path("M72,108 L72,94 Q80,86 88,94 L88,108 Z", "#2b211a", stroke="none", sw=0)
        s.line(70, 94, 90, 94, stroke="#6e4b2c", sw=2.5)
        house(s, 40, 112, 42 * big, 24 * big, roof="slate" if stage >= 2 else "thatch", wall="plaster" if stage == 3 else "wood", windows=1)
        for i in range(stage + 1):
            s.line(96 + i * 2, 116 - i * 4, 118 + i * 2, 116 - i * 4, stroke="#8b5a2b", sw=4)
            s.circle(118 + i * 2, 116 - i * 4, 2, "#c9a46a", stroke="none", sw=0)
        for i in range(stage):
            s.circle(64 + i * 5, 116, 2.6, "#6f6a61", stroke="none", sw=0)
    elif kind == "masons_guild":
        # A stone guildhall, a scaffold on its side and dressed blocks stacked by it.
        house(s, 52, 110, 50 * big, 30 * big, roof="slate" if stage >= 2 else "thatch", wall="plaster" if stage == 3 else "wood", windows=stage)
        for x in (88, 104):
            s.line(x, 112, x, 74 - stage * 4, stroke="#6e4b2c", sw=2.2)
        for y in range(80 - stage * 4, 112, 12):
            s.line(86, y, 106, y, stroke="#8b5a2b", sw=1.8)
        for i in range(stage + 1):
            s.rect(16 + (i % 3) * 9, 108 - (i // 3) * 7, 8, 6, s.lin([(0, "#d8d0bf"), (1, "#8f877b")], 0, 0, 1, 1), stroke="#5f584f", sw=0.8)
        s.line(18, 96, 30, 84, stroke="#6e4b2c", sw=2)
        s.rect(26, 80, 8, 6, "#8f877b", stroke="none", sw=0, rx=1)
    elif kind == "workers_huts":
        # Little huts in a row, tools leaned by the doors, smoke from one.
        for i in range(stage + 1):
            x = 24 + i * 26
            house(s, x, 112 - (i % 2) * 4, 22 * big, 14 * big, roof="thatch", wall="wood", windows=0)
            s.line(x + 12, 112 - (i % 2) * 4, x + 16, 96 - (i % 2) * 4, stroke="#8b5a2b", sw=1.8)
        s.path("M30,84 Q24,74 32,66 Q38,58 32,50", "none", stroke="#bfb7a8", sw=3, opacity=0.6)
    elif kind == "shrine":
        # A carved idol of the old gods on a round of beaten earth, an ember
        # glowing in the offering bowl before it; a ring of carved stakes
        # (stage 2) and a timber canopy over the idol (stage 3).
        soft_shadow(s, 64, 112, 40, 8, 0.32)
        s.ellipse(64, 110, 42, 9, s.lin([(0, "#9c8a66"), (1, "#6f5f43")], 0, 0, 0, 1), stroke="none", sw=0)
        if stage >= 2:
            for i in range(7):
                x = 26 + i * 12.5
                foot = 110 + (3 if i in (0, 6) else 6 if i in (1, 5) else 8)
                s.line(x, foot, x, foot - 22, stroke="#7a5332", sw=4)
                s.circle(x, foot - 23, 2.4, "#c9a46a", stroke="#6e4b2c", sw=0.8)
        if stage == 3:
            for x in (46, 82):
                s.line(x, 108, x, 46, stroke="#5b3f25", sw=4)
            s.path("M38,50 L64,30 L90,50 Z", s.lin([(0, "#b8913f"), (1, "#7a5a2a")], 0, 0, 0, 1), stroke="#4f3a22", sw=1.5)
        # The idol: a four-sided pillar with a cap, faces cut into it.
        h = [0, 44, 52, 56][stage]
        s.rect(57, 106 - h, 14, h, s.lin([(0, "#c49a66"), (0.5, "#9a6f42"), (1, "#5f4128")], 0, 0, 1, 0), stroke="#4f3a22", sw=1.2, rx=2)
        s.path(f"M54,{106 - h} Q64,{94 - h} 74,{106 - h} Z", "#7a4f2c", stroke="#4f3a22", sw=1.2)
        for row in range(2 if stage == 1 else 3):
            y = 106 - h + 10 + row * 13
            s.circle(61, y, 1.4, "#3a2a1a", stroke="none", sw=0)
            s.circle(67, y, 1.4, "#3a2a1a", stroke="none", sw=0)
            s.line(61, y + 5, 67, y + 5, stroke="#3a2a1a", sw=1.2)
        # The offering bowl with its ember.
        s.ellipse(64, 112, 11, 4, "#6f6a62", stroke="#3f3a34", sw=1)
        s.ellipse(64, 109, 7, 4, s.rad([(0, "#fff1b8"), (0.4, GLOW), (1, "#c9502c")]), stroke="none", sw=0)
        s.path("M60,108 Q62,98 64,104 Q66,95 68,108 Z", s.lin([(0, "#ffd36b"), (1, "#e2602f")], 0, 1, 0, 0), stroke="none", sw=0)
    elif kind == "grain_silo":
        # Round silos of daub and stone, conical thatch hats, sacks at their feet.
        for i in range(stage + 1):
            x = 26 + i * 26
            h = 34 + stage * 6
            s.rect(x - 9, 112 - h, 18, h, s.lin([(0, "#d9c6a0"), (1, "#9b8763")], 0, 0, 1, 0), stroke="#5f4a32", sw=1.2, rx=3)
            s.path(f"M{x - 12},{112 - h} L{x},{97 - h} L{x + 12},{112 - h} Z", "#b8913f", stroke="#6e4b2c", sw=1.2)
            s.line(x - 9, 112 - h // 2, x + 9, 112 - h // 2, stroke="#7a6446", sw=1.2)
        for i in range(stage + 1):
            s.circle(14 + i * 7, 116, 3.2, "#c9a46a", stroke="#7a5a33", sw=0.8)
    elif kind == "blacksmith":
        # An open-fronted forge: a smithy with a glowing hearth under its
        # chimney, an anvil on a stump before it, a hammer sign; finished
        # blades on a rack (stage 2) and a second hearth's smoke (stage 3).
        house(s, 48, 110, 52 * big, 28 * big, roof="slate" if stage >= 2 else "thatch", wall="plaster" if stage == 3 else "wood", windows=0)
        s.rect(66, 66 - stage * 3, 9, 26 + stage * 3, s.lin([(0, "#9a948a"), (1, "#5c574f")], 0, 0, 1, 0), stroke="#3f3a34", sw=1)
        s.path(f"M70,{64 - stage * 3} Q64,{52 - stage * 3} 72,{44 - stage * 3} Q80,{36 - stage * 3} 72,{28 - stage * 3}", "none", stroke="#bfb7a8", sw=3, opacity=0.6)
        s.path("M38,110 L38,96 Q48,88 58,96 L58,110 Z", "#2b211a", stroke="none", sw=0)
        s.ellipse(48, 106, 8, 4, s.rad([(0, "#fff1b8"), (0.4, GLOW), (1, "#c9502c")]), stroke="none", sw=0)
        # The anvil on its stump.
        s.rect(86, 104, 12, 10, s.lin([(0, "#a8794a"), (1, "#5b3f25")], 0, 0, 1, 0), stroke="none", sw=0, rx=2)
        s.path("M80,98 L104,98 L100,104 L84,104 Z", s.lin([(0, "#8a8f96"), (1, "#3c4046")], 0, 0, 0, 1), stroke="#2b2e33", sw=0.8)
        s.path("M80,98 Q74,99 76,102 L84,102 Z", "#5d6268", stroke="none", sw=0)
        s.line(98, 96, 108, 84, stroke="#8b5a2b", sw=2)
        s.rect(104, 80, 9, 5, "#4c5157", stroke="none", sw=0, rx=1)
        if stage >= 2:
            s.line(112, 112, 112, 88, stroke="#6e4b2c", sw=2)
            s.line(122, 112, 122, 88, stroke="#6e4b2c", sw=2)
            s.line(110, 92, 124, 92, stroke="#8b5a2b", sw=1.8)
            for i in range(stage + 1):
                s.line(113 + i * 2.6, 92, 113 + i * 2.6, 110, stroke="#c9ced4", sw=1.2)
        if stage == 3:
            s.path("M30,80 Q24,70 32,62 Q38,54 32,46", "none", stroke="#bfb7a8", sw=3, opacity=0.5)
        sign(s, 22, 90, "hammer")
    elif kind == "longhouse_hall":
        house(s, 52, 110, 76 * big, 22 * big, roof="thatch", wall="wood", windows=2)
        for i in range(stage):
            s.circle(26 + i * 12, 112, 3.5, GLOW, stroke="none", sw=0)
    return s


def wall_gate(material):
    """The walls' plot: their gate, in the walls' material (data/walls.json
    tiers): a palisade of sharpened logs, a timber rampart on an earth bank,
    a stone wall, fortress walls."""
    s = Svg()
    plot_ground(s, ("#9a8a68", "#6e5f45"))
    if material == "wood":
        stakes(s, 14, 50, 108, 26, gap=6)
        stakes(s, 78, 114, 108, 26, gap=6)
        s.rect(50, 74, 28, 34, s.lin([(0, "#a8794a"), (1, "#5b3f25")], 0, 0, 1, 0), stroke="none", sw=0)
        s.line(50, 90, 78, 90, stroke="#3a2a1c", sw=2.5)
    elif material == "timber":
        # The earth bank, lit from the upper left, and the breastwork on it.
        s.path("M8,112 Q14,92 30,90 L98,90 Q114,92 120,112 Z", s.lin([(0, "#a88f62"), (1, "#5e4a2e")], 0, 0, 0.4, 1), stroke="none", sw=0)
        for x0, x1 in ((16, 50), (78, 112)):
            for i, x in enumerate(range(x0, x1, 7)):
                s.rect(x, 66 + (i % 2) * 2, 6.5, 26, s.lin([(0, "#b8875a"), (1, "#5b3f25")], 0, 0, 1, 0), stroke="none", sw=0, rx=2)
            s.line(x0, 74, x1, 74, stroke="#4a3320", sw=2)
        # A timber gatehouse with a plank roof.
        s.rect(48, 56, 32, 54, s.lin([(0, "#c08f60"), (1, "#5b3f25")], 0, 0, 1, 0), stroke="none", sw=0)
        s.path("M44,58 L64,42 L84,58 Z", s.lin([(0, "#8c5a32"), (1, "#4a2e18")], 0, 0, 1, 1), stroke="none", sw=0)
        s.path("M54,110 L54,84 Q64,76 74,84 L74,110 Z", "#2b211a", stroke="none", sw=0)
    else:
        fortress = material == "fortress"
        wall(s, 12, 116, 110, 38 if fortress else 30)
        s.path("M50,110 L50,84 Q64,70 78,84 L78,110 Z", "#2b211a", stroke="none", sw=0)
        for x in (44, 84):
            round_tower(s, x, 112, 20 if fortress else 16, 62 if fortress else 50, roof="slate" if fortress else "red")
    return s


WALL_MATERIALS = ["wood", "timber", "stone", "fortress"]


def tower_art(kind, stage):
    """A wall slot's defensive work in three stages."""
    s = Svg()
    plot_ground(s, ("#9a8a68", "#6e5f45"))
    big = [0, 0.8, 0.95, 1.1][stage]
    stone = "stone" if stage > 1 else "wood"
    if kind == "archer_tower":
        round_tower(s, 64, 112, 34 * big, 66 * big, roof="red" if stage < 3 else "slate", wall_kind=stone)
        for dx in (-8, 4):
            s.line(64 + dx, 112 - 60 * big, 64 + dx + 10, 112 - 70 * big, stroke="#3a2a1c", sw=2)
    elif kind == "gate_tower":
        w = 52 * big
        soft_shadow(s, 66, 112, w * 0.7, 10, 0.35)
        s.rect(64 - w / 2, 112 - 70 * big, w, 70 * big, s.lin([(0, "#cfc9bd"), (1, "#7d776d")], 0, 0, 1, 0), stroke="none", sw=0)
        s.path(f"M{64 - w * 0.22},112 L{64 - w * 0.22},{112 - 30 * big} Q64,{112 - 42 * big} {64 + w * 0.22},{112 - 30 * big} L{64 + w * 0.22},112 Z", "#2b211a", stroke="none", sw=0)
        for i in range(4):
            s.line(64 - w * 0.18 + i * w * 0.12, 112 - 34 * big, 64 - w * 0.18 + i * w * 0.12, 112, stroke="#6b665f", sw=1.6)
        for i in range(4):
            s.rect(64 - w / 2 + i * w / 3.5, 112 - 78 * big, w / 7, 8, "#b8b2a6", stroke="none", sw=0)
    elif kind == "ballista":
        soft_shadow(s, 66, 112, 40, 9, 0.35)
        s.rect(26, 92, 76, 18, s.lin([(0, "#cfc9bd"), (1, "#8a847a")], 0, 0, 0, 1), stroke="none", sw=0)
        s.path("M34,70 Q64,52 94,70", "none", stroke="#6e4b2c", sw=5 * big)
        s.line(64, 90, 64, 64, stroke="#5b3f25", sw=5)
        s.line(30, 74, 98, 62, stroke="#c9c3b7", sw=3)
        s.poly([(98, 62), (88, 58), (90, 68)], "#8d98a6", stroke="none", sw=0)
        s.line(34, 70, 64, 76, stroke="#efe6d2", sw=1.2)
        s.line(94, 70, 64, 76, stroke="#efe6d2", sw=1.2)
    elif kind == "murder_holes":
        wall(s, 16, 112, 112, 40 * big)
        for x in (36, 64, 92):
            s.rect(x - 7, 112 - 46 * big, 14, 8, "#3a3631", stroke="none", sw=0)
            s.circle(x, 112 - 54 * big, 7, s.rad([(0, "#ffffff", 0.6), (1, "#ffffff", 0)]), stroke="none", sw=0)
    elif kind == "ditch":
        s.ellipse(64, 100, 52, 14, s.rad([(0, "#3e3428"), (1, "#5d4e3a")]), stroke="none", sw=0)
        if stage == 3:
            s.ellipse(64, 101, 44, 9, s.rad([(0, "#5f95ad"), (1, "#2c5571")]), stroke="none", sw=0)
        for i in range(4 + stage * 2):
            x = 18 + i * (92 / (3 + stage * 2))
            s.line(x, 92, x + 6, 74, stroke="#7a5636", sw=3)
    elif kind == "watchtower":
        h = 70 * big
        soft_shadow(s, 66, 112, 22, 6, 0.35)
        for x0, x1 in ((52, 58), (76, 70)):
            s.line(x0, 112, x1, 112 - h, stroke="#6e4b2c", sw=5)
        s.line(54, 112 - h * 0.45, 74, 112 - h * 0.62, stroke="#5b3f25", sw=3)
        house(s, 64, 112 - h, 28, 10, roof="thatch" if stage < 3 else "red", wall="wood", door=False)
        banner_pole(s, 64, 112 - h - 22, 20)
    return s


def field(kind, stage):
    s = Svg()
    ground = {"woodcutter": ("#7f9a52", "#4e6635"), "quarry": ("#b0a476", "#7e7350"), "farm": ("#b9b26a", "#857c43"), "iron_mine": ("#8f8a80", "#5f5b54")}[kind]
    s.circle(64, 66, 58, s.rad([(0, ground[0]), (1, ground[1])], 0.4, 0.35, 0.75), stroke="none", sw=0)
    if kind == "woodcutter":
        for x, foot, size in [(40, 70, 40), (66, 58, 46), (90, 72, 40)][: stage]:
            conifer(s, x, foot, size * 0.62, size, ("#7f9a52", "#4f6b37", "#2b3f24"))
        for i in range(stage):
            s.rect(34 + i * 8, 94 - i * 6, 46, 10, s.lin([(0, "#c08a55"), (1, "#5a3a1f")], 0, 0, 0, 1), stroke="none", sw=0, rx=5)
    elif kind == "quarry":
        s.poly([(22, 96), (34, 62), (60, 54), (72, 78), (62, 98)], s.lin([(0, "#d8d2c6"), (1, "#7d776d")], 0, 0, 1, 1), stroke="none", sw=0)
        for i in range(stage):
            x, y = 72 + (i % 2) * 16, 96 - (i // 2) * 12 - i * 4
            s.rect(x, y - 12, 18, 12, s.lin([(0, "#e4ded3"), (1, "#9a948a")], 0, 0, 1, 1), stroke="none", sw=0)
        if stage == 3:
            s.line(98, 100, 98, 40, stroke="#6e4b2c", sw=4)
            s.line(98, 40, 70, 48, stroke="#6e4b2c", sw=3)
    elif kind == "farm":
        rows = stage + 2
        for i in range(rows):
            y = 46 + i * (56 / rows)
            s.rect(22, y, 84, 56 / rows * 0.6, s.lin([(0, "#f2d77e"), (1, "#b48d3e")], 0, 0, 0, 1), stroke="none", sw=0, rx=3)
        if stage >= 2:
            house(s, 94, 104, 22, 12, roof="thatch", wall="wood", door=False)
    else:  # iron_mine
        s.path("M28,104 Q34,48 64,44 Q94,48 100,104 Z", s.rad([(0, "#a49e94"), (1, "#57534c")], 0.38, 0.3, 0.8), stroke="none", sw=0)
        s.path("M48,104 Q50,72 64,70 Q78,72 80,104 Z", "#141110", stroke="none", sw=0)
        s.rect(44, 66, 40, 6, s.lin([(0, "#a8794a"), (1, "#5b3f25")], 0, 0, 0, 1), stroke="none", sw=0)
        if stage >= 2:
            cart(s, 100, 112, 26)
        if stage == 3:
            s.rect(14, 76, 16, 30, s.lin([(0, "#c9c3b7"), (1, "#6a655d")], 0, 0, 1, 0), stroke="none", sw=0)
            s.circle(22, 66, 8, s.rad([(0, "#4d4842", 0.6), (1, "#4d4842", 0)]), stroke="none", sw=0)
            s.circle(22, 72, 4, GLOW, stroke="none", sw=0)
    return s


def plot(kind):
    s = Svg()
    if kind == "empty":
        plot_ground(s, ("#a8987a", "#7d6f53"))
        for x, y in [(20, 100), (108, 100), (64, 86), (64, 118)]:
            s.line(x, y, x, y - 14, stroke="#6e4b2c", sw=3.5)
        s.path("M20,92 L64,78 L108,92", "none", stroke="#efe6d2", sw=1.2, opacity=0.8)
    else:  # locked: dark, bramble-grown ground under a padlock
        plot_ground(s, ("#4d4537", "#2f2a22"))
        for x, y in [(30, 104), (98, 104), (48, 114), (82, 114)]:
            tuft(s, x, y, color="#46552e", size=9)
        s.path("M54,80 L54,70 A10 10 0 0 1 74,70 L74,80", "none", stroke="#d8d2c4", sw=4)
        s.rect(48, 78, 32, 24, s.lin([(0, "#cfc9bd"), (1, "#7d776d")], 0, 0, 1, 1), stroke="none", sw=0, rx=3)
        s.circle(64, 88, 3.5, "#1d1813", stroke="none", sw=0)
        s.line(64, 90, 64, 96, stroke="#1d1813", sw=3)
    return s

def banner(part):
    """The owner's banner: the cloth is white so the game can tint it."""
    s = Svg(64, 96)
    if part == "pole":
        s.line(14, 92, 14, 8, stroke=s.lin([(0, "#a8794a"), (1, "#4f3822")], 0, 0, 1, 0), sw=4)
        s.circle(14, 7, 4, s.rad([(0, "#fff3b8"), (1, "#a77a17")], 0.35, 0.3, 0.8), stroke="none", sw=0)
    else:
        # White with soft folds, so the tint keeps its shading.
        s.path("M16,12 L58,16 L50,30 L58,44 L16,48 Z", s.lin([(0, "#ffffff"), (0.5, "#e9e9e9"), (1, "#bdbdbd")], 0, 0, 1, 0), stroke="none", sw=0)
        s.path("M28,13 L30,47", "none", stroke="#9a9a9a", sw=2, opacity=0.35)
        s.path("M42,15 L40,46", "none", stroke="#9a9a9a", sw=2, opacity=0.25)
    return s


def app_icon():
    """The launcher icon: the game's emblem on a dusk-dark tile."""
    s = Svg(192, 192)
    s.rect(4, 4, 184, 184, s.rad([(0, "#2b2a45"), (0.7, "#141a2c"), (1, "#0b0f19")], 0.5, 0.35, 0.85), stroke="none", sw=0, rx=40)
    s.embed(emblem(), 96 - 128 * 0.66, 92 - 124 * 0.66, 0.66)
    return s


def ui_title():
    """The start screen's picture: the Holy City over the Smorodina and the
    Kalinov Bridge, between dark woods, at dusk."""
    s = Svg(360, 180)
    s.rect(0, 0, 360, 180, s.lin([(0, "#2a3446"), (0.55, "#b9805a"), (1, "#e7b46f")]), stroke="none", sw=0)
    s.circle(282, 70, 26, s.rad([(0, "#fff1c4"), (0.4, "#f6c46e", 0.9), (1, "#f6c46e", 0)]), stroke="none", sw=0)
    s.path("M0,104 Q60,70 130,90 Q200,60 260,84 Q320,66 360,88 L360,180 L0,180 Z", s.lin([(0, "#5c5a63"), (1, "#3b3a42")]), stroke="none", sw=0)
    s.path("M0,126 Q90,98 180,112 Q270,96 360,122 L360,180 L0,180 Z", s.lin([(0, "#4d5b3a"), (1, "#2c3624")]), stroke="none", sw=0)
    s.embed(holy_city(), 128, 18, 0.65)
    for x, foot, size in [(18, 134, 34), (40, 142, 40), (10, 156, 36), (322, 130, 34), (344, 144, 40), (302, 154, 34)]:
        conifer(s, x, foot, size * 0.6, size, ("#3e5240", "#26362a", "#141d17"))
    s.path("M0,158 Q100,144 180,154 Q260,164 360,148 L360,180 L0,180 Z", s.lin([(0, "#c96d3c"), (1, "#7a2e18")]), stroke="none", sw=0)
    s.path("M30,168 Q60,162 90,168 M220,166 Q250,160 280,166", "none", stroke="#ffd27a", sw=2, opacity=0.7)
    s.path("M120,158 Q180,120 240,158", "none", stroke="#3b3a42", sw=12)
    s.path("M120,158 Q180,120 240,158", "none", stroke="#a39d92", sw=7)
    for x in (150, 180, 210):
        s.line(x, 158 - (24 if x == 180 else 16), x, 168, stroke="#6a655d", sw=4)
    return s

def ui_hero():
    """The start screen's painting, large enough to fill half a desktop or the
    top of a phone: dusk over the Smorodina, ranges fading into the haze, the
    Holy City on its hill, the Kalinov Bridge over the river of fire, dark
    woods at the edges; open sky above for the logo."""
    import random

    rnd = random.Random(11)
    s = Svg(1200, 1000)
    s.rect(0, 0, 1200, 1000, s.lin([(0, "#0f1424"), (0.34, "#2b2a45"), (0.56, "#7a4c58"), (0.7, "#d48a5c"), (0.8, "#f2b56c")]), stroke="none", sw=0)
    for _ in range(90):
        x, y = rnd.uniform(0, 1200), rnd.uniform(0, 420)
        s.circle(x, y, rnd.uniform(0.8, 2.2), "#fff4cf", stroke="none", sw=0, opacity=round(rnd.uniform(0.25, 0.85) * (1 - y / 520), 2))
    s.circle(820, 690, 260, s.rad([(0, "#ffe7b0", 0.85), (0.3, "#f6c46e", 0.45), (1, "#f6c46e", 0)]), stroke="none", sw=0)
    s.circle(820, 690, 70, s.rad([(0, "#fff6dc"), (0.6, "#ffe0a0"), (1, "#f6c46e", 0)]), stroke="none", sw=0)
    # Ranges, palest and haziest furthest away (aerial perspective).
    ranges = [
        ("M0,640 L90,580 L170,612 L260,540 L360,600 L450,560 L560,620 L640,570 L760,630 L860,560 L980,610 L1080,570 L1200,620 L1200,1000 L0,1000 Z", ("#8a6a78", "#6d5466"), 0.85),
        ("M0,700 Q80,640 170,672 Q260,610 360,668 Q470,626 560,690 Q680,640 780,700 Q900,650 1010,690 Q1110,660 1200,700 L1200,1000 L0,1000 Z", ("#5d4a5e", "#3f3346"), 1),
        ("M0,770 Q120,720 260,748 Q400,712 520,744 Q700,700 860,750 Q1020,716 1200,756 L1200,1000 L0,1000 Z", ("#3a3a3c", "#262629"), 1),
    ]
    for d, (a, b), op in ranges:
        s.path(d, s.lin([(0, a), (1, b)]), stroke="none", sw=0, opacity=op)
    # The hill and the city on it.
    s.path("M400,850 Q530,770 640,780 Q760,772 860,850 Z", s.lin([(0, "#4b5a3a"), (1, "#2c3624")]), stroke="none", sw=0)
    s.embed(holy_city(), 512, 640, 1.3)
    # Woods at the edges, nearest darkest.
    for x, foot, size in [(40, 860, 150), (120, 900, 190), (230, 880, 140), (10, 960, 220), (980, 870, 150), (1080, 900, 200), (1160, 880, 150), (900, 940, 170), (330, 930, 120)]:
        conifer(s, x, foot, size * 0.6, size, ("#26332a", "#17211b", "#0b110d"))
    # The Smorodina, the river of fire, and the Kalinov Bridge.
    s.path("M0,880 Q200,850 420,872 Q600,890 800,868 Q1000,848 1200,876 L1200,1000 L0,1000 Z", s.lin([(0, "#e98a46"), (0.6, "#b24a20"), (1, "#5e1d0e")]), stroke="none", sw=0)
    for x0, y0 in ((120, 912), (520, 920), (860, 906), (1040, 930)):
        s.path(f"M{x0},{y0} Q{x0 + 60},{y0 - 10} {x0 + 120},{y0}", "none", stroke="#ffd27a", sw=4, opacity=0.65)
    # The Kalinov Bridge: stone piers in the fire, then the arched deck on
    # them, its courses lit from above and its underside in shade.
    def deck_y(x):
        return 912 - 92 * (1 - ((x - 600) / 230) ** 2)

    for x in (500, 600, 700):
        s.rect(x - 11, deck_y(x) + 10, 22, 960 - deck_y(x) - 10, s.lin([(0, "#8f8472"), (1, "#4a4038")], 0, 0, 1, 0), stroke="none", sw=0)
    s.path("M370,912 Q600,728 830,912", "none", stroke="#1c1820", sw=36)
    s.path("M370,918 Q600,734 830,918", "none", stroke="#5f564b", sw=14)
    s.path("M370,906 Q600,722 830,906", "none", stroke=s.lin([(0, "#f3e9d3"), (1, "#b3a78f")]), sw=16)
    for i in range(1, 12):
        x = 370 + 460 * i / 12
        y = deck_y(x) - 6
        s.line(x, y - 7, x, y + 7, stroke="#8a7f6c", sw=2)
    # A low mist over the river, and the night closing in at the top.
    s.rect(0, 840, 1200, 160, s.lin([(0, "#ffffff", 0), (0.5, "#f6d7b0", 0.10), (1, "#ffffff", 0)]), stroke="none", sw=0)
    return s


# --- The game's brand: emblem, wordmark and logo -----------------------------
# A gold lozenge, the "sown field" of Slavic embroidery, framing the Holy City
# and the Kalinov Bridge at dusk; under it SLAVIAN in Ruslan Display, its
# letters cut from the font as paths and plated in gold.

GOLD_PLATE = [(0, "#fff4c2"), (0.32, "#ecc457"), (0.58, "#b8862a"), (0.82, "#7a5512"), (1, "#c99a3a")]
FONT_DIR = ROOT / "client" / "ui" / "fonts"


def lozenge(cx, cy, rx, ry):
    return [(cx, cy - ry), (cx + rx, cy), (cx, cy + ry), (cx - rx, cy)]


def emblem():
    s = Svg(256, 256)
    soft_shadow(s, 132, 246, 70, 8, 0.4)
    # The plate: a gold lozenge with a dark bevel, lit from the upper left.
    s.poly(lozenge(128, 124, 122, 122), "#2a1a08", stroke="none", sw=0)
    s.poly(lozenge(128, 124, 118, 118), s.lin(GOLD_PLATE, 0, 0, 1, 1), stroke="none", sw=0)
    s.poly(lozenge(128, 124, 104, 104), s.lin([(0, "#7a5512"), (1, "#fff1b8")], 0, 0, 1, 1), stroke="none", sw=0)
    # The field, clipped to the inner lozenge: dusk over the Smorodina.
    clip = f"c{next(GRADIENT_IDS)}"
    s.defs.append(f'<clipPath id="{clip}"><polygon points="{pts(lozenge(128, 124, 100, 100))}"/></clipPath>')
    field = Svg(256, 256)
    field.rect(0, 0, 256, 256, field.lin([(0, "#151c33"), (0.45, "#3d3350"), (0.72, "#b06a4c"), (1, "#f0b468")]), stroke="none", sw=0)
    field.circle(170, 128, 30, field.rad([(0, "#fff4cf"), (0.35, "#ffd37a", 0.95), (1, "#f6c46e", 0)]), stroke="none", sw=0)
    for x, y, r in ((92, 70, 1.6), (120, 52, 1.2), (150, 64, 1.4), (104, 92, 1.0), (176, 86, 1.1)):
        field.circle(x, y, r, "#fff4cf", stroke="none", sw=0, opacity=0.8)
    field.path("M20,150 Q70,122 120,138 Q170,116 236,140 L236,256 L20,256 Z", field.lin([(0, "#4f4a58"), (1, "#2c2934")]), stroke="none", sw=0)
    field.embed(holy_city(), 84, 66, 0.62)
    for x, foot, size in ((58, 172, 30), (74, 180, 36), (186, 174, 32), (200, 182, 38)):
        conifer(field, x, foot, size * 0.6, size, ("#2f3d33", "#1d2820", "#0f1611"))
    # The river of fire and the bridge over it.
    field.path("M20,184 Q90,172 128,180 Q170,188 236,176 L236,256 L20,256 Z", field.lin([(0, "#e0773a"), (1, "#7a2a14")]), stroke="none", sw=0)
    field.path("M60,196 Q90,190 118,196 M146,192 Q176,186 204,192", "none", stroke="#ffd27a", sw=2, opacity=0.75)
    field.path("M78,186 Q128,148 178,186", "none", stroke="#2a2430", sw=11)
    field.path("M78,186 Q128,148 178,186", "none", stroke=field.lin([(0, "#e8dcc2"), (1, "#9a8f7c")]), sw=6)
    for x in (102, 128, 154):
        field.line(x, 186 - (14 if x == 128 else 8), x, 198, stroke="#4a4038", sw=3.5)
    s.defs.extend(field.defs)
    s.add(f'<g clip-path="url(#{clip})">{"".join(field.parts)}</g>')
    # Bevel lines and the four "seeds" of the sown field at the plate's points.
    s.poly(lozenge(128, 124, 100, 100), "none", stroke="#3a2608", sw=2)
    s.poly(lozenge(128, 124, 112, 112), "none", stroke="#fff4c2", sw=1, opacity=0.6)
    for x, y in ((128, 14), (238, 124), (128, 234), (18, 124)):
        s.poly(lozenge(x, y, 7, 7), "#3a2608", stroke="none", sw=0)
        s.poly(lozenge(x, y, 4, 4), s.lin(GOLD_PLATE, 0, 0, 1, 1), stroke="none", sw=0)
    return s


def wordmark_paths(text, size, tracking=-40):
    """The text's outlines in Ruslan Display: (paths, width, height), each
    path a (d, x offset) in font units scaled to `size` px per em."""
    from fontTools.pens.svgPathPen import SVGPathPen
    from fontTools.ttLib import TTFont

    font = TTFont(str(FONT_DIR / "RuslanDisplay-Regular.ttf"))
    glyphs = font.getGlyphSet()
    cmap = font.getBestCmap()
    scale = size / font["head"].unitsPerEm
    out, x = [], 0.0
    for ch in text:
        name = cmap[ord(ch)]
        pen = SVGPathPen(glyphs)
        glyphs[name].draw(pen)
        out.append((pen.getCommands(), x))
        x += glyphs[name].width + tracking
    return out, (x - tracking) * scale, scale


def wordmark(text="SLAVIAN", size=120):
    """The name plated in gold over a dark bevel, a soft shadow under it."""
    paths, width, scale = wordmark_paths(text, size)
    cap = 500 * scale
    pad = 14
    s = Svg(round(width + pad * 2), round(cap + 112 * scale + pad * 2))
    base = pad + cap

    def letters(fill, stroke, sw, dx=0.0, dy=0.0, opacity=1):
        for d, x in paths:
            s.add(
                f'<path transform="translate({fmt(pad + x * scale + dx)},{fmt(base + dy)}) scale({fmt(scale)},{fmt(-scale)})" d="{d}" '
                f'fill="{fill}" stroke="{stroke}" stroke-width="{fmt(sw / scale)}" stroke-linejoin="round" opacity="{opacity}"/>'
            )

    letters("#000000", "#000000", 6, 2, 5, 0.45)
    letters("#2a1a08", "#2a1a08", 7)
    # The glyphs are drawn flipped (font units grow upwards), so the plate's
    # gradient runs from the box's bottom to its top to light them from above.
    letters(s.lin(GOLD_PLATE, 0, 1, 0, 0), "#fff4c2", 1.2)
    return s


def logo():
    """The lockup: the emblem over the wordmark and a lozenge rule under it."""
    mark = wordmark(size=128)
    s = Svg(max(560, mark.w + 20), 300 + mark.h + 30)
    s.embed(emblem(), (s.w - 256) / 2 + 2, 4, 1.0)
    s.embed(mark, (s.w - mark.w) / 2, 270, 1.0)
    y = 270 + mark.h + 10
    gold = s.lin(GOLD_PLATE, 0, 0, 0, 1)
    for x0, x1 in ((s.w / 2 - 190, s.w / 2 - 18), (s.w / 2 + 18, s.w / 2 + 190)):
        s.rect(x0, y - 1.5, x1 - x0, 3, gold, stroke="none", sw=0)
    s.poly(lozenge(s.w / 2, y, 11, 11), "#2a1a08", stroke="none", sw=0)
    s.poly(lozenge(s.w / 2, y, 8, 8), s.lin(GOLD_PLATE, 0, 0, 1, 1), stroke="none", sw=0)
    return s


# --- Build everything --------------------------------------------------------

# --- Hero portraits -----------------------------------------------------------
# Icons in the manner of the Serbian churches of the Nemanjić era: a bust on
# gold leaf before a gold halo, almond eyes, dark contours, in an arched
# frame; laid in mosaic afterwards (mosaic.py). Each hero's own headwear,
# hair, beard and garb.

CONTOUR = "#3b2414"

HEROES = {
    # skin, hair, beard (None: none), garb (light, dark), trim, headwear, sky
    "dobrynya": dict(skin=("#f0c8a0", "#b9825c"), hair=("#8a5a32", "#4a2c16"), beard="short", garb=("#c0443a", "#6e1f1a"),
                     trim="#e2b33c", head="helm", sky=("#f2b768", "#7a4a6e"), mail=True),
    "vasilisa": dict(skin=("#f3cfae", "#bf8a68"), hair=("#b5552a", "#5e2410"), beard=None, garb=("#5f8a44", "#2c4a22"),
                     trim="#c9a16e", head="hood", sky=("#cfe0a8", "#3f6b55"), braid=True, bow=True),
    "volkh": dict(skin=("#e8c09c", "#a8785a"), hair=("#e9e4da", "#a39d93"), beard="long", garb=("#4d6a8a", "#1f3048"),
                  trim="#d9cfb8", head="fur", sky=("#b6c9e6", "#33405e"), staff=True),
    "sadko": dict(skin=("#f2cba6", "#b8835e"), hair=("#e0b25a", "#8a6420"), beard="short", garb=("#3a6fa8", "#163a63"),
                  trim="#e2b33c", head="kolpak", sky=("#f6d58e", "#3f7f9e"), fur=True),
    "nastasya": dict(skin=("#f5d2b2", "#c08d6a"), hair=("#ecd08a", "#a07a2e"), beard=None, garb=("#e6e0d2", "#8f877a"),
                     trim="#b5452f", head="nasal", sky=("#f0c8a8", "#8e4a3c"), braid=True, shield=True, mail=True),
    "ilya": dict(skin=("#e2b48e", "#9e6c4c"), hair=("#bdb5a8", "#6b645a"), beard="full", garb=("#6f6a62", "#2e2b27"),
                 trim="#a39d93", head="cone", sky=("#e6c08a", "#5a4a3a"), mail=True),
    "alyosha": dict(skin=("#f4d0ae", "#bd8964"), hair=("#d79a4a", "#7a4a1a"), beard=None, garb=("#7a8c3a", "#3a4a18"),
                    trim="#e2b33c", head="kolpak", sky=("#f2d08a", "#6a7a3a"), bow=True),
    "mikula": dict(skin=("#e6b890", "#a8764e"), hair=("#e6cc7a", "#a08a3a"), beard="full", garb=("#ece4cc", "#a89c7c"),
                   trim="#b5452f", head="bare", sky=("#e8d890", "#7a8a4a"), staff=True),
    "marya": dict(skin=("#f6d6b8", "#c49270"), hair=("#2e2420", "#100c0a"), beard=None, garb=("#7a3a8a", "#3a1442"),
                  trim="#e2b33c", head="crown", sky=("#e6b0c8", "#4a2a5e"), braid=True, shield=True, mail=True),
    "svyatogor": dict(skin=("#d8a682", "#94603e"), hair=("#4a3a2e", "#1e1610"), beard="long", garb=("#4a5a52", "#1e2a24"),
                      trim="#a39d93", head="helm", sky=("#a8b4c0", "#2e3440"), mail=True, fur=True),
}


def portrait(kind):
    h = HEROES[kind]
    s = Svg(160, 200)
    # The arch: gold leaf, and the halo behind the head.
    arch = "M10,196 L10,70 Q10,10 80,10 Q150,10 150,70 L150,196 Z"
    s.path(arch, s.lin([(0, "#f4d98a"), (0.55, "#dcae4c"), (1, "#a8772a")], 0, 0, 0.5, 1), stroke="none", sw=0)
    s.circle(80, 84, 42, s.rad([(0, "#fbe7a6"), (1, "#d9a646")], 0.4, 0.35), stroke="#8a2e1c", sw=3)
    s.circle(80, 84, 37, "none", stroke="#fff1b8", sw=1.5, opacity=0.7)
    skin = s.lin([(0, h["skin"][0]), (1, h["skin"][1])], 0.2, 0, 0.9, 1)
    hair = s.lin([(0, h["hair"][0]), (1, h["hair"][1])], 0, 0, 1, 1)
    garb = s.lin([(0, h["garb"][0]), (1, h["garb"][1])], 0, 0, 1, 1)
    shade = "#2b2118"
    if h.get("staff"):
        s.line(128, 196, 134, 46, stroke=s.lin([(0, "#b78d5e"), (1, "#594027")], 0, 0, 1, 0), sw=6)
        s.circle(134, 44, 7, s.rad([(0, "#bfe3f0"), (1, "#3f7f9e")], 0.35, 0.3), stroke="none", sw=0)
    if h.get("bow"):
        s.path("M124,70 Q150,130 120,192", "none", stroke=s.lin([(0, "#b78d5e"), (1, "#594027")]), sw=5)
        s.line(124, 70, 120, 192, stroke="#e6dcc2", sw=1.2)
    # Long hair and braids fall behind the shoulders.
    if h["head"] in ("hood",) or h.get("braid"):
        s.path("M52,74 Q46,120 58,150 L102,150 Q114,120 108,74 Z", hair, stroke="none", sw=0)
    # Shoulders and chest.
    s.path("M18,196 Q20,150 52,138 Q80,130 108,138 Q140,150 142,196 Z", garb, stroke=CONTOUR, sw=2.5)
    if h.get("mail"):
        for y in range(146, 196, 7):
            s.path(f"M{30 + (y - 146) * 0.1},{y} Q80,{y - 6} {130 - (y - 146) * 0.1},{y}", "none", stroke="#d9d4ca", sw=1.2, opacity=0.35)
    if h.get("fur"):
        s.path("M34,150 Q80,128 126,150 Q118,162 80,156 Q42,162 34,150 Z", s.lin([(0, "#e9dcc2"), (1, "#8c7a5e")]), stroke="none", sw=0)
    s.path("M64,138 L80,170 L96,138", "none", stroke=h["trim"], sw=4)
    if h.get("shield"):
        s.circle(38, 172, 23, s.rad([(0, "#c9614a"), (1, "#6e2a1f")], 0.35, 0.3), stroke="none", sw=0)
        s.circle(38, 172, 23, "none", stroke="#e2b33c", sw=4)
        s.circle(38, 172, 6, "#e2b33c", stroke="none", sw=0)
    # Neck and head.
    s.path("M70,112 L70,136 Q80,142 90,136 L90,112 Z", s.lin([(0, h["skin"][1]), (1, shade)], 0, 0, 0, 1), stroke="none", sw=0)
    s.ellipse(80, 92, 24, 32, skin, stroke=CONTOUR, sw=2)
    # The icon painters' green under-shade along the cheek.
    s.ellipse(93, 99, 11, 20, "#5a6a3a", stroke="none", sw=0, opacity=0.18)
    # Almond eyes under high arched brows, a long thin nose, a small mouth.
    for x in (70, 90):
        s.path(f"M{x - 7},90 Q{x},84.5 {x + 7},90 Q{x},94 {x - 7},90 Z", "#f3ead6", stroke=CONTOUR, sw=1.6)
        s.circle(x + 0.5, 89.6, 2.3, "#2a1a10", stroke="none", sw=0)
        s.path(f"M{x - 8},{83} Q{x},{77} {x + 7},{82}", "none", stroke=h["hair"][1], sw=2.2)
    s.path("M79,84 L78,101 Q80,104 84,102", "none", stroke=CONTOUR, sw=1.6)
    if not h["beard"]:
        s.path("M73,110 Q80,114 87,110", "none", stroke="#a0524a", sw=2.2)
        s.ellipse(68, 101, 5, 3, "#e8907a", stroke="none", sw=0, opacity=0.35)
        s.ellipse(92, 101, 5, 3, "#e8907a", stroke="none", sw=0, opacity=0.35)
    # Beards.
    if h["beard"] == "short":
        s.path("M56,96 Q58,126 80,130 Q102,126 104,96 Q98,112 80,114 Q62,112 56,96 Z", hair, stroke="none", sw=0)
        s.path("M70,107 Q80,104 90,107", "none", stroke=h["hair"][1], sw=3)
    elif h["beard"] in ("long", "full"):
        length = 178 if h["beard"] == "long" else 156
        s.path(f"M55,92 Q54,{length - 30} 80,{length} Q106,{length - 30} 105,92 Q98,112 80,114 Q62,112 55,92 Z", hair, stroke="none", sw=0)
        for x in (70, 80, 90):
            s.path(f"M{x},118 Q{x - 2},{length - 30} {x + 1},{length - 10}", "none", stroke=h["hair"][1], sw=1.4, opacity=0.6)
        s.path("M70,107 Q80,104 90,107", "none", stroke=h["hair"][1], sw=3)
    # Hair on top, then headwear.
    head = h["head"]
    if head in ("kolpak", "fur", "hood", "bare", "crown") or h.get("braid"):
        s.path("M54,92 Q52,58 80,56 Q108,58 106,92 Q100,72 80,70 Q60,72 54,92 Z", hair, stroke="none", sw=0)
    steel = s.lin([(0, "#f1f3f5"), (0.5, "#a3a9b0"), (1, "#4c535b")], 0, 0, 1, 1)
    if head == "helm":
        s.path("M52,84 Q54,46 80,28 Q106,46 108,84 Z", steel, stroke="none", sw=0)
        s.rect(51, 78, 58, 8, h["trim"], stroke="none", sw=0, rx=2)
        s.path("M80,28 L80,84", "none", stroke=h["trim"], sw=3)
        s.path("M78,84 L82,84 L81,100 L79,100 Z", steel, stroke="none", sw=0)
    elif head == "nasal":
        s.path("M54,84 Q54,50 80,44 Q106,50 106,84 Z", steel, stroke="none", sw=0)
        s.rect(53, 78, 54, 7, "#8f877a", stroke="none", sw=0, rx=2)
        s.path("M78,84 L82,84 L81,98 L79,98 Z", steel, stroke="none", sw=0)
    elif head == "cone":
        s.path("M50,86 Q56,40 80,18 Q104,40 110,86 Z", steel, stroke="none", sw=0)
        s.rect(49, 80, 62, 8, "#6b645a", stroke="none", sw=0, rx=2)
        s.path("M50,86 Q48,120 62,128 L62,96 Z M110,86 Q112,120 98,128 L98,96 Z", s.lin([(0, "#c9ccd1"), (1, "#5c636b")]), stroke="none", sw=0, opacity=0.9)
    elif head == "hood":
        s.path("M44,110 Q42,48 80,40 Q118,48 116,110 Q108,74 80,68 Q52,74 44,110 Z", garb, stroke="none", sw=0)
    elif head == "fur":
        s.path("M52,80 Q50,52 80,48 Q110,52 108,80 Z", s.lin([(0, "#7a5a3a"), (1, "#3a2719")]), stroke="none", sw=0)
        s.path("M50,82 Q80,70 110,82 Q110,92 80,86 Q50,92 50,82 Z", s.lin([(0, "#e9dcc2"), (1, "#8c7a5e")]), stroke="none", sw=0)
    elif head == "kolpak":
        s.path("M54,80 Q56,44 84,36 Q112,40 106,80 Z", garb, stroke="none", sw=0)
        s.path("M52,82 Q80,72 108,82 Q108,92 80,88 Q52,92 52,82 Z", s.lin([(0, "#e9dcc2"), (1, "#8c7a5e")]), stroke="none", sw=0)
        s.circle(84, 52, 4, h["trim"], stroke="none", sw=0)
    elif head == "crown":
        # A queen's crown of gold over her hair.
        s.path("M56,74 L58,52 L66,64 L73,46 L80,62 L87,46 L94,64 L102,52 L104,74 Z", s.lin([(0, "#f6d572"), (1, "#a8772a")]), stroke=CONTOUR, sw=1.5)
        for x in (66, 80, 94):
            s.circle(x, 69, 2.5, "#b5452f", stroke="none", sw=0)
    if h.get("braid"):
        for i in range(5):
            s.ellipse(104 + i * 1.5, 104 + i * 12, 6, 7, hair, stroke="none", sw=0)
    # The frame: a cinnabar band with a gold line inside it, as on the icons.
    s.path(arch, "none", stroke="#8a2318", sw=10)
    inner = "M15,196 L15,70 Q15,15 80,15 Q145,15 145,70 L145,196"
    s.path(inner, "none", stroke="#f2cf6e", sw=1.8)
    return s


# --- Achievements: a medallion each, with its own picture inside --------------

# What each achievement shows inside its medallion, and the rim: bronze for
# the plain ones, gold for the hidden ones.
ACHIEVEMENTS = {
    "first_defense": (lambda: unit("spearman"), "bronze", ("#4a6a8a", "#1d2c3c")),
    "field_victory": (lambda: unit("archer"), "bronze", ("#6a8a4a", "#26381a")),
    "camp_cleared": (lambda: camp("bandit"), "bronze", ("#8a6a3a", "#3a2a14")),
    "lair_cleared": (lambda: camp("lair"), "bronze", ("#4a5a4a", "#18221a")),
    "captives_freed": (lambda: unit("settler"), "bronze", ("#8a7a5a", "#3a3020")),
    "site_explored": (lambda: site("kurgan"), "bronze", ("#7a8a5a", "#2a3420")),
    "ember_found": (lambda: resource("ember"), "bronze", ("#5a2a2a", "#1e0c0c")),
    "scroll_found": (lambda: site("stone_idol"), "bronze", ("#5a5a7a", "#1c1c2c")),
    "hero_quest": (lambda: unit("pathfinder"), "bronze", ("#7a5a3a", "#2c1c10")),
    "army_quest": (lambda: unit("border_rider"), "bronze", ("#8a3a2a", "#2c100a")),
    "second_village": (lambda: settlement(2), "bronze", ("#6a8a5a", "#22301a")),
    "fort_built": (lambda: fort(), "bronze", ("#7a6a4a", "#2a2214")),
    "bridge_stage": (lambda: holy_city(), "bronze", ("#4a6a8a", "#16222e")),
    "hero_fallen": (lambda: unit("shaman"), "gold", ("#5a3a5a", "#1c101c")),
    "hordes_united": (lambda: faction("north"), "gold", ("#3a3a3a", "#101010")),
    "stronghold_sacked": (lambda: faction("east"), "gold", ("#6a2a1a", "#200a06")),
    "village_ruined": (lambda: ruins(), "gold", ("#4a4440", "#141210")),
    "boat_built": (lambda: unit("river_barge"), "gold", ("#2a5a7a", "#0c1e2a")),
    "victory": (lambda: settlement(5), "gold", ("#c8a050", "#4a3010")),
    "ritual_broken": (lambda: camp("cultists"), "gold", ("#5a1a1a", "#1a0606")),
    "avatar_risen": (lambda: enemy("chernobog_avatar"), "iron", ("#3a3240", "#0c0a10")),
    "avatar_slain": (lambda: enemy("chernobog_avatar"), "gold", ("#8a6a2a", "#2a1a06")),
    # A run won on each difficulty title: a coronet with more points the
    # higher the title, on a richer field.
    "title_baron": (lambda: coronet(3), "bronze", ("#5a6a7a", "#1c242c")),
    "title_viscount": (lambda: coronet(4), "iron", ("#4a5a8a", "#161c30")),
    "title_count": (lambda: coronet(5), "gold", ("#7a3a3a", "#260e0e")),
    "title_marquess": (lambda: coronet(6), "gold", ("#5a3a7a", "#1c0e28")),
    "title_duke": (lambda: coronet(7), "gold", ("#8a1a2a", "#2a060c")),
}
RIMS = {"bronze": ("#e3b07a", "#a0643a", "#5e3618"), "gold": ("#f6e08f", "#c89a2e", "#7a5a17"), "iron": ("#c8ccd2", "#7c848e", "#3c424a")}


def coronet(points):
    """A noble's coronet: a gold band set with gems, `points` tines each
    topped with a pearl, a velvet cap inside (taller for higher titles)."""
    s = Svg()
    gold = s.lin([(0, "#fff0a8"), (0.5, "#e2b53c"), (1, "#8a6214")], 0, 0, 0, 1)
    cap_top = 46 - points * 3
    s.path(f"M30,92 Q30,{cap_top} 64,{cap_top - 6} Q98,{cap_top} 98,92 Z", s.lin([(0, "#c8323c"), (1, "#5a0c14")], 0, 0, 0, 1), stroke=EDGE, sw=2)
    # The tines, evenly across the band, each with a pearl.
    xs = [22 + i * (84 / (points - 1)) for i in range(points)]
    for i, x in enumerate(xs):
        h = 40 if i % 2 == 0 or points < 5 else 30
        s.poly([(x - 7, 92), (x, 92 - h), (x + 7, 92)], gold, stroke=EDGE, sw=2)
        s.circle(x, 92 - h - 4, 5, s.rad([(0, "#ffffff"), (0.7, "#e8e2d4"), (1, "#a8a090")]), stroke=EDGE, sw=1.5)
    # The band, with gems set in it.
    s.rect(18, 90, 92, 18, gold, stroke=EDGE, sw=2.5, rx=4)
    for i, colour in enumerate(["#3a7ad0", "#d0303a", "#2a9a5a", "#d0303a", "#3a7ad0"]):
        s.ellipse(30 + i * 17, 99, 4.5, 5.5, colour, stroke=EDGE, sw=1.2)
    return s


def medallion(rim, field):
    s = Svg()
    soft_shadow(s, 66, 118, 46, 7, 0.35)
    r = RIMS[rim]
    s.circle(64, 62, 56, s.lin([(0, r[0]), (0.5, r[1]), (1, r[2])], 0, 0, 1, 1), stroke=INK, sw=3)
    # Notches around the rim, like a struck coin.
    for i in range(24):
        a = i * math.pi / 12
        x0, y0 = 64 + math.cos(a) * 50, 62 + math.sin(a) * 50
        x1, y1 = 64 + math.cos(a) * 55, 62 + math.sin(a) * 55
        s.line(x0, y0, x1, y1, stroke=r[2], sw=2, opacity=0.6)
    s.circle(64, 62, 47, s.rad([(0, field[0]), (1, field[1])], 0.4, 0.3, 0.8), stroke=INK, sw=2.5)
    return s


def achievement(kind):
    make, rim, field = ACHIEVEMENTS[kind]
    s = medallion(rim, field)
    s.embed(make(), 30, 26, 0.53)
    # A highlight across the face.
    s.path("M26,40 Q40,18 70,14", "none", stroke="#ffffff", sw=3, opacity=0.25)
    return s


def achievement_sealed():
    """A hidden achievement not yet earned: a sealed iron medallion."""
    s = medallion("iron", ("#3a3f46", "#14171b"))
    s.path("M52,50 Q52,38 64,38 Q76,38 76,50 Q76,58 64,62 L64,70", "none", stroke="#c8ccd2", sw=6)
    s.circle(64, 84, 3, "#c8ccd2", stroke="none", sw=0)
    return s


# --- Run badges: an eagle for each grade, a frame for each title ------------

# Each difficulty title's frame: its shape, its metal and its field.
BADGE_TITLES = {
    "baron": ("roundel", "bronze", ("#4a5a6a", "#18202a")),
    "viscount": ("heater", "iron", ("#2f4a8a", "#0e1830")),
    "count": ("heater", "gold", ("#9a2a2a", "#300a0a")),
    "marquess": ("peaked", "gold", ("#5a2a7a", "#1c0a28")),
    "duke": ("mantled", "gold", ("#a01822", "#2a0408")),
}
EAGLE_EDGE = "#e8b83c"


def badge_frame(s, shape, rim, field, grey=False):
    """The title's frame: a roundel, a heater shield, a peaked shield, or a
    shield on gold rays; `grey` for a run lost (the stamp goes over it)."""
    r = RIMS[rim]
    if grey:
        r = ("#b8b2a8", "#7c766c", "#3c3830")
        field = ("#5a5650", "#22201c")
    metal = s.lin([(0, r[0]), (0.5, r[1]), (1, r[2])], 0, 0, 1, 1)
    face = s.rad([(0, field[0]), (1, field[1])], 0.4, 0.3, 0.8)
    soft_shadow(s, 66, 122, 44, 6, 0.35)
    if shape == "roundel":
        s.circle(64, 64, 58, metal, stroke=INK, sw=3)
        for i in range(24):
            a = i * math.pi / 12
            s.line(64 + math.cos(a) * 52, 64 + math.sin(a) * 52, 64 + math.cos(a) * 57, 64 + math.sin(a) * 57, stroke=r[2], sw=2, opacity=0.6)
        s.circle(64, 64, 49, face, stroke=INK, sw=2.5)
        return
    if shape == "mantled":
        # Gold rays behind the shield.
        for i in range(24):
            a = i * math.pi / 12
            s.poly([(64, 64), (64 + math.cos(a - 0.11) * 63, 64 + math.sin(a - 0.11) * 63), (64 + math.cos(a + 0.11) * 63, 64 + math.sin(a + 0.11) * 63)], "#e8b83c", stroke="#8a6214", sw=0.8, opacity=0.8)
    top = "M14,24 L64,6 L114,24" if shape == "peaked" else "M14,12 L114,12"
    outer = f"{top} L114,62 Q114,106 64,124 Q14,106 14,62 Z"
    inner = ("M22,28 L64,13 L106,28" if shape == "peaked" else "M22,20 L106,20") + " L106,62 Q106,100 64,115 Q22,100 22,62 Z"
    s.path(outer, metal, stroke=INK, sw=3)
    s.path(inner, face, stroke=INK, sw=2.5)
    if shape == "mantled":
        # Ermine spots along the top.
        for x in (34, 50, 64, 78, 94):
            s.path(f"M{x},26 l-2,5 l2,-1 l2,1 Z", "#f4f1ea", stroke="none", sw=0, opacity=0.8)


def eagle_head(s, x, y, facing, white):
    """An eagle's head at (x, y), its hooked beak to `facing` (-1 left, 1 right)."""
    f = facing
    # The head, with a crest of feathers at the back.
    s.path(f"M{x - 7 * f},{y + 8} Q{x - 10 * f},{y - 2} {x - 9 * f},{y - 6} L{x - 5 * f},{y - 4} L{x - 4 * f},{y - 9} Q{x + 4 * f},{y - 10} {x + 7 * f},{y - 4} L{x + 6 * f},{y + 6} Z",
           white, stroke=EAGLE_EDGE, sw=2.2)
    # The hooked beak, gold.
    s.path(f"M{x + 5 * f},{y - 5} Q{x + 14 * f},{y - 6} {x + 15 * f},{y + 1} Q{x + 15 * f},{y + 5} {x + 12 * f},{y + 6} Q{x + 12 * f},{y + 2} {x + 9 * f},{y + 2} L{x + 6 * f},{y + 3} Z",
           s.lin([(0, "#fff0a8"), (1, "#c8902a")]), stroke=EDGE, sw=1.4)
    s.circle(x + 3 * f, y - 3, 1.8, "#2b2118", stroke="none", sw=0)
    # The tongue, red as on the old arms.
    s.path(f"M{x + 9 * f},{y + 3} Q{x + 13 * f},{y + 7} {x + 16 * f},{y + 9}", "none", stroke="#c8323c", sw=1.6)


def eagle(heads, crowned):
    """A white eagle displayed, its edges gold: one head or two, crowned."""
    s = Svg()
    white = s.lin([(0, "#ffffff"), (0.6, "#ece6da"), (1, "#c2b8a6")], 0, 0, 0, 1)
    # The wings, feathers fanned out, one on each side.
    for side in (-1, 1):
        feathers = [(70, 52), (86, 38), (102, 30), (116, 34), (110, 42), (120, 48), (110, 54), (118, 62), (104, 64), (110, 74), (94, 72), (96, 82), (80, 76), (70, 70)]
        s.poly([(64 + (x - 64) * side, y) for x, y in feathers], white, stroke=EAGLE_EDGE, sw=2.4)
        for fx, fy in ((96, 46), (100, 56), (92, 66)):
            s.line(64 + (78 - 64) * side, 58, 64 + (fx - 64) * side, fy, stroke=EAGLE_EDGE, sw=1.4, opacity=0.7)
    # The tail, fanned below.
    s.poly([(56, 84), (50, 104), (58, 100), (64, 108), (70, 100), (78, 104), (72, 84)], white, stroke=EAGLE_EDGE, sw=2.4)
    # The body and legs.
    s.ellipse(64, 70, 11, 19, white, stroke=EAGLE_EDGE, sw=2.4)
    for side in (-1, 1):
        s.line(64 + 6 * side, 84, 64 + 13 * side, 94, stroke=EAGLE_EDGE, sw=3)
        s.path(f"M{64 + 10 * side},94 l{4 * side},4 M{64 + 13 * side},94 l{2 * side},5 M{64 + 13 * side},94 l{6 * side},2", "none", stroke=EAGLE_EDGE, sw=1.8)
    if heads == 1:
        s.path("M58,56 Q58,46 64,42 Q70,46 70,56 Z", white, stroke=EAGLE_EDGE, sw=2.2)
        eagle_head(s, 62, 38, -1, white)
    else:
        s.path("M56,56 Q52,44 50,40 L58,38 Q62,46 64,50 Q66,46 70,38 L78,40 Q76,44 72,56 Z", white, stroke=EAGLE_EDGE, sw=2.2)
        eagle_head(s, 50, 36, -1, white)
        eagle_head(s, 78, 36, 1, white)
    if crowned:
        gold = s.lin([(0, "#fff0a8"), (0.5, "#e2b53c"), (1, "#8a6214")], 0, 0, 0, 1)
        s.path("M48,26 L46,10 L54,18 L59,6 L64,16 L69,6 L74,18 L82,10 L80,26 Z", gold, stroke=EDGE, sw=1.8)
        s.rect(47, 24, 34, 6, gold, stroke=EDGE, sw=1.6, rx=2)
        for x, c in ((55, "#c8323c"), (64, "#3a7ad0"), (73, "#c8323c")):
            s.circle(x, 27, 1.8, c, stroke="none", sw=0)
    return s


def red_stamp():
    """A run lost: a red ink stamp, its bridge broken."""
    s = Svg()
    ink = "#b3201c"
    s.circle(64, 64, 40, "none", stroke=ink, sw=6, opacity=0.9)
    s.circle(64, 64, 32, "none", stroke=ink, sw=2.5, opacity=0.9)
    # A bridge's arch, broken in the middle.
    s.path("M38,76 Q44,52 60,50", "none", stroke=ink, sw=5, opacity=0.9)
    s.path("M68,50 Q84,52 90,76", "none", stroke=ink, sw=5, opacity=0.9)
    s.line(34, 78, 58, 78, stroke=ink, sw=5, opacity=0.9)
    s.line(70, 78, 94, 78, stroke=ink, sw=5, opacity=0.9)
    s.path("M60,44 L64,56 L60,62 L66,74", "none", stroke=ink, sw=3, opacity=0.9)
    return s


def badge(title, grade):
    """A run's badge: its title's frame; lost (0), a red stamp over it grey;
    won, an eagle: one head (1), two (2), two crowned (3)."""
    shape, rim, field = BADGE_TITLES[title]
    s = Svg()
    badge_frame(s, shape, rim, field, grey=grade == 0)
    if grade == 0:
        s.embed(red_stamp(), 8, 8, 0.875)
    else:
        s.embed(eagle(1 if grade == 1 else 2, grade == 3), 18, 22, 0.72)
    s.path("M28,34 Q40,16 66,14", "none", stroke="#ffffff", sw=3, opacity=0.22)
    return s


def badge_swords(count):
    """The oaths kept: a sword in the eagle's talons for each (laid over a
    badge), the grip in the talon, the blade raised outward."""
    s = Svg()
    # The eagle's talons where it sits on a badge (eagle at 18,22 x0.72).
    talons = [(54, 90, -1), (74, 90, 1)] if count == 2 else [(54, 90, -1)]
    for x, y, side in talons:
        tip = (x + 28 * side, y - 44)
        pommel = (x - 5 * side, y + 9)
        s.line(pommel[0], pommel[1], tip[0], tip[1], stroke=EDGE, sw=6.5)
        s.line(x, y, tip[0], tip[1], stroke="#e4e8ee", sw=4)
        s.line(x + 4 * side, y - 6, tip[0] - 2 * side, tip[1] + 3, stroke="#8c949e", sw=1.2)
        # The cross-guard just above the talon, and the pommel below it.
        gx, gy = x + 4 * side, y - 5
        dx, dy = 44, 28 * side
        n = math.hypot(dx, dy)
        dx, dy = dx / n * 8, dy / n * 8
        s.line(gx - dx, gy - dy, gx + dx, gy + dy, stroke=EDGE, sw=5.5)
        s.line(gx - dx, gy - dy, gx + dx, gy + dy, stroke=EAGLE_EDGE, sw=3.2)
        s.circle(pommel[0], pommel[1], 3.6, s.lin([(0, "#fff0a8"), (1, "#a8772a")]), stroke=EDGE, sw=1.4)
    return s


def assets():
    out = {}
    for kind, make in FEATURES.items():
        out[f"feature/{kind}"] = make()
    for tier in range(1, 6):
        out[f"settlement/village_{tier}"] = settlement(tier)
    out["settlement/ruins"] = ruins()
    out["settlement/holy_city"] = holy_city()
    out["banner/pole"] = banner("pole")
    out["banner/cloth"] = banner("cloth")
    out["map/camp_bandit"] = camp("bandit")
    out["map/camp_lair"] = camp("lair")
    out["map/camp_cultists"] = camp("cultists")
    out["map/fort"] = fort()
    out["map/outpost"] = outpost()
    out["map/fire"] = fire()
    out["map/caravan"] = caravan_token()
    out["map/merchant_caravan"] = merchant_caravan_token()
    out["map/mountain_city"] = mountain_city()
    for kind in ["farm", "sawmill", "quarry", "camp", "mine", "fishing"]:
        out[f"map/outpost_{kind}"] = outpost_kind(kind)
    for kind in ["kurgan", "sunken_shrine", "old_hillfort", "stone_idol", "frozen_ruin"]:
        out[f"site/{kind}"] = site(kind)
    for kind in ["spearman", "archer", "horseman", "scout", "pathfinder", "assassin", "settler", "forest_archer", "river_barge", "border_rider", "supply_wagon", "large_caravan", "shaman"]:
        out[f"unit/{kind}"] = unit(kind)
    for front in ["north", "east", "order"]:
        out[f"faction/{front}"] = faction(front)
    out["unit/chernobog_avatar"] = enemy("chernobog_avatar")
    out["unit/leshen"] = enemy("leshen")
    for units in ENEMY_UNITS.values():
        for kind in units:
            out[f"unit/{kind}"] = enemy(kind)
    for kind in ["wood", "stone", "grain", "iron", "ember"]:
        out[f"resource/{kind}"] = resource(kind)
    out["app/icon"] = app_icon()
    for kind in VILLAGE_BUILDINGS:
        for stage in (1, 2, 3):
            out[f"building/{kind}_{stage}"] = building(kind, stage)
    for material in WALL_MATERIALS:
        out[f"building/wall_{material}"] = wall_gate(material)
    for stage in (1, 2, 3):
        for kind in WALL_TOWERS:
            out[f"building/{kind}_{stage}"] = tower_art(kind, stage)
    for kind in FIELDS:
        for stage in (1, 2, 3):
            out[f"field/{kind}_{stage}"] = field(kind, stage)
    out["plot/empty"] = plot("empty")
    out["plot/locked"] = plot("locked")
    out["ui/title"] = ui_title()
    out["ui/hero"] = ui_hero()
    out["brand/emblem"] = emblem()
    out["brand/wordmark"] = wordmark()
    out["brand/logo"] = logo()
    for kind in UI_ICONS:
        out[f"icon/{kind}"] = icon(kind)
    for kind in HEROES:
        out[f"hero/{kind}"] = portrait(kind)
    # Last, so gradient ids of the pieces above stay as they were.
    for clan in CLAN_FIELDS:
        out[f"clan/{clan}"] = clan_emblem(clan)
    for kind in TROOPS:
        out[f"unit/{kind}"] = unit(kind)
    for kind in MILITARY_BUILDINGS:
        for stage in (1, 2, 3):
            out[f"building/{kind}_{stage}"] = building(kind, stage)
    out["map/supply_point"] = supply_point()
    for kind in ACHIEVEMENTS:
        out[f"achievement/{kind}"] = achievement(kind)
    out["achievement/sealed"] = achievement_sealed()
    # The Shrine, after everything else (gradient ids above stay as they were).
    for stage in (1, 2, 3):
        out[f"building/shrine_{stage}"] = building("shrine", stage)
    # The runs' badges, after everything else (gradient ids above stay as they were).
    for title in BADGE_TITLES:
        for grade in range(4):
            out[f"badge/{title}_{grade}"] = badge(title, grade)
    for count in (1, 2):
        out[f"badge/swords_{count}"] = badge_swords(count)
    # The Mercenary Camp and its troops, after everything else.
    for kind in MERCENARY_TROOPS:
        out[f"unit/{kind}"] = unit(kind)
    for stage in (1, 2, 3):
        out[f"building/mercenary_camp_{stage}"] = building("mercenary_camp", stage)
    # The Garrison, its modules and its militia, after everything else.
    for kind in MILITIA_TROOPS:
        out[f"unit/{kind}"] = unit(kind)
    for kind in ("garrison", "spear_ward", "archer_nest", "horse_pen", "drill_yard", "armory", "muster_hall"):
        for stage in (1, 2, 3):
            out[f"building/{kind}_{stage}"] = building(kind, stage)
    return out


# Pieces drawn at full size already, imported 1:1 (2x would cost a phone
# 19 MB of video memory for the start screen's painting).
FULL_SIZE = {"ui/hero"}


def set_import_scale(svg_path, scale=IMPORT_SCALE):
    """Godot reads its import settings from <file>.import; a minimal one is
    completed by Godot on the next import."""
    imp = svg_path.with_name(svg_path.name + ".import")
    if not imp.exists():
        imp.write_text(f'[remap]\n\nimporter="texture"\ntype="CompressedTexture2D"\n\n[params]\n\nsvg/scale={scale}\n')
        return
    lines = imp.read_text().splitlines()
    lines = [f"svg/scale={scale}" if line.startswith("svg/scale=") else line for line in lines]
    imp.write_text("\n".join(lines) + "\n")


# Pieces laid in mosaic (mosaic.py) after drawing: art id prefix -> (scale
# the SVG is read at, tessera size in pixels). They ship as PNG.
MOSAIC = {"hero/": (2.0, 6.5), "brand/logo": (1.5, 5.5), "clan/": (2.0, 4.5)}


def mosaic_of(art_id):
    for prefix, spec in MOSAIC.items():
        if art_id.startswith(prefix):
            return spec
    return None


def textures():
    """Raster pieces (PNG), made with numpy and Pillow: the interface's wood."""
    try:
        from wood import wood
    except ImportError:
        print("numpy or Pillow missing: ui/wood left as it is")
        return {}
    return {"ui/wood": wood()}


def main():
    manifest = json.loads(MANIFEST.read_text()) if MANIFEST.exists() else {}
    made = assets()
    # Generated art that is no longer made goes; your own stays.
    manifest = {k: v for k, v in manifest.items() if k in made or not v.startswith(RES)}
    try:
        import mosaic
    except ImportError:
        mosaic = None
        print("cairosvg, numpy or Pillow missing: mosaics left as they are")
    for index, (art_id, svg) in enumerate(made.items()):
        path = OUT_DIR / f"{art_id}.svg"
        path.parent.mkdir(parents=True, exist_ok=True)
        spec = mosaic_of(art_id)
        if spec is not None:
            # Laid in mosaic: a PNG takes the drawing's place.
            if mosaic is not None:
                scale, cell = spec
                mosaic.mosaic(mosaic.rasterize(svg.text(), scale), cell, seed=index + 1).save(path.with_suffix(".png"), optimize=True)
                for stale in (path, path.with_name(path.name + ".import")):
                    stale.unlink(missing_ok=True)
            if manifest.get(art_id, RES).startswith(RES):
                manifest[art_id] = f"{RES}/{art_id}.png"
            continue
        path.write_text(svg.text())
        set_import_scale(path, 1.0 if art_id in FULL_SIZE else IMPORT_SCALE)
        res = f"{RES}/{art_id}.svg"
        # Your own art (a path outside generated/) is never replaced.
        if not manifest.get(art_id, res).startswith(RES):
            continue
        manifest[art_id] = res
    for art_id, image in textures().items():
        path = OUT_DIR / f"{art_id}.png"
        path.parent.mkdir(parents=True, exist_ok=True)
        image.save(path)
        if manifest.get(art_id, f"{RES}/{art_id}.png").startswith(RES):
            manifest[art_id] = f"{RES}/{art_id}.png"
    MANIFEST.write_text(json.dumps(dict(sorted(manifest.items())), indent=2) + "\n")
    print(f"{len(manifest)} art ids in {MANIFEST.relative_to(ROOT)}")


def measure_charges():
    """Prints CHARGE_BOX: where each clan's animal lies as drawn."""
    import io
    import cairosvg
    from PIL import Image
    boxes = {}
    for clan, draw in CHARGES.items():
        s = Svg()
        draw(s)
        png = cairosvg.svg2png(bytestring=s.text().encode(), scale=4)
        box = Image.open(io.BytesIO(png)).getchannel("A").getbbox()
        boxes[clan] = tuple(round(v / 4, 1) for v in box)
    print("CHARGE_BOX = " + json.dumps(boxes).replace("[", "(").replace("]", ")"))


if __name__ == "__main__":
    if "--measure-charges" in sys.argv:
        measure_charges()
    else:
        main()

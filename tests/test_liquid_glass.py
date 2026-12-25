"""Evidence that the model selector's glass is real, moves like glass, rests, and stays readable.

Everything here is measured on the running selector in Chrome, the engine Antigravity ships on.
"""

from __future__ import annotations

import contextlib
import json
import re
import unittest
from collections.abc import Iterator
from typing import Any

from chrome_page import CHROME_BIN, ChromePage, Pixels
from test_selector_ui import (
    DARK_HOST_CONTEXT,
    LIGHT_HOST_CONTEXT,
    OFFLINE_MCP_APP_CSP,
    _build_host_html,
    _SinglePageServer,
    fetch_selector_bundle,
)

SCALE = 2
LENS = "#mode-lens"
LAUNCH = "#btn-launch"


def luminance(rgb: tuple[int, int, int]) -> float:
    def linear(c: int) -> float:
        s = c / 255
        return s / 12.92 if s <= 0.03928 else ((s + 0.055) / 1.055) ** 2.4

    r, g, b = (linear(c) for c in rgb)
    return 0.2126 * r + 0.7152 * g + 0.0722 * b


def contrast(a: tuple[int, int, int], b: tuple[int, int, int]) -> float:
    hi, lo = sorted((luminance(a), luminance(b)), reverse=True)
    return (hi + 0.05) / (lo + 0.05)


@unittest.skipUnless(CHROME_BIN.is_file(), f"Chrome binary not found at {CHROME_BIN}")
class TestLiquidGlass(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.html, cls.payload = fetch_selector_bundle(level="high")

    @contextlib.contextmanager
    def open(
        self, *, context: dict[str, Any] = LIGHT_HOST_CONTEXT, live: bool = True, csp: str = OFFLINE_MCP_APP_CSP
    ) -> Iterator[ChromePage]:
        meta = f'<head>\n<meta http-equiv="Content-Security-Policy" content="{csp}">'
        host = _build_host_html(
            self.html.replace("<head>", meta, 1),
            payload=self.payload,
            scenario_js="return {};",
            host_context=context,
            enforce_csp=False,
            screenshot_mode=True,
        )
        with _SinglePageServer(host) as server, ChromePage(server.url, scale=SCALE) as page:
            if live:
                page.wait_until("doc.documentElement.dataset.glass === 'live'")
            page.settle()
            yield page

    # ── Live refraction ──

    def _line_seen_at(self, page: ChromePage, line: float) -> tuple[float, list[float]]:
        """Put a 2px black line `line` px from the lens's left edge; return where it appears, and per channel."""
        page.js(
            f"const t = doc.getElementById('mode-tabs'), x = doc.getElementById('mode-lens').getBoundingClientRect().x"
            f" - t.getBoundingClientRect().x + {line};"
            " t.style.background = `linear-gradient(90deg, #fff ${x - 1}px, #000 ${x - 1}px ${x + 1}px, #fff ${x + 1}px)`;"
            " await sleep(60);"
        )
        x, y, w, h = page.box(LENS)
        shot = page.capture((x, y + h / 2 - 1, w, 2))
        lo, hi = max(0, int((line - 10) * SCALE)), min(shot.width, int((line + 10) * SCALE))
        centers = []
        for channel in range(3):
            row = [shot.at(col, 1)[channel] for col in range(lo, hi)]
            # Ignore the painted rim line and highlight; the black line is far darker
            dark = [max(0, max(row) - v - 40) for v in row]
            self.assertGreater(sum(dark), 0, f"No line visible in the lens at {line}px")
            centers.append(sum((lo + i + 0.5) / SCALE * d for i, d in enumerate(dark)) / sum(dark))
        return sum(centers) / 3, centers

    def test_lens_bends_the_live_backdrop_at_the_rim_only(self) -> None:
        with self.open() as page:
            page.js(
                "for (const n of doc.querySelectorAll('.mode-tab > *')) n.style.visibility = 'hidden';"
            )
            # Only the backdrop moves between these captures.
            rim = [self._line_seen_at(page, line) for line in (5, 6, 7)]
            center = [self._line_seen_at(page, line) for line in (30, 31, 32, 40)]

        for (seen, channels), actual in zip(rim, (5, 6, 7)):
            self.assertLess(seen, actual - 0.4, "A line under the rim must be displaced")
            self.assertGreater(channels[0] - channels[2], 0.1, "The rim must separate red from blue")
            self.assertLess(channels[0] - channels[2], 2, "Color separation must stay subtle")
        self.assertGreater(5 - rim[0][0], 7 - rim[2][0], "Bending must fade toward the center")
        self.assertLess(rim[0][0], rim[1][0])
        self.assertLess(rim[1][0], rim[2][0])

        for (seen, channels), actual in zip(center, (30, 31, 32, 40)):
            self.assertAlmostEqual(seen, actual, delta=0.3, msg="The center must track the backdrop undistorted")
            self.assertLess(max(channels) - min(channels), 0.1, "No color fringe in the center")

    def test_glass_is_scarce_and_never_nested(self) -> None:
        with self.open() as page:
            share, nested, filters = page.js(
                """
                const glass = [...doc.querySelectorAll(".glass")];
                const area = (el) => el.offsetWidth * el.offsetHeight;
                return [
                  glass.reduce((sum, el) => sum + area(el), 0) / area(doc.body),
                  glass.filter((el) => el.parentElement.closest(".glass")).length,
                  [...doc.querySelectorAll("*")].filter((el) => win.getComputedStyle(el).backdropFilter !== "none").map((el) => el.id),
                ];
                """
            )
        self.assertLess(share, 0.33)
        self.assertEqual(nested, 0)
        self.assertEqual(filters, ["mode-lens", "btn-launch"])

    # ── Motion and rest ──

    def test_lens_travels_on_a_spring_then_everything_stops(self) -> None:
        with self.open() as page:
            result = page.js(
                """
                const lens = doc.getElementById("mode-lens");
                const read = () => {
                  const m = new win.DOMMatrix(lens.style.transform);
                  return { x: m.e, stretch: m.a };
                };
                doc.getElementById("tab-quick").click();
                await sleep(900);
                const from = read().x;
                const target = doc.getElementById("tab-max").offsetLeft;
                doc.getElementById("tab-max").click();
                const samples = [];
                const end = performance.now() + 900;
                while (performance.now() < end) {
                  await new Promise((r) => win.requestAnimationFrame(r));
                  samples.push(read());
                }
                await sleep(300);

                let frames = 0;
                const raf = win.requestAnimationFrame;
                win.requestAnimationFrame = (cb) => { frames++; return raf.call(win, cb); };
                await sleep(700);
                return { from, target, samples, final: read(), frames, animations: doc.getAnimations().length };
                """
            )
        xs = [s["x"] for s in result["samples"]]
        self.assertTrue(any(result["from"] + 5 < x < result["target"] - 5 for x in xs), "The lens must travel, not jump")
        self.assertGreater(max(xs), result["target"] + 0.5, "Geometry must overshoot")
        self.assertLess(max(xs), result["target"] + 12)
        self.assertGreater(max(s["stretch"] for s in result["samples"]), 1.02, "The lens must stretch at speed")
        self.assertEqual(result["final"], {"x": result["target"], "stretch": 1})
        self.assertEqual(result["frames"], 0, "No frames may be requested at rest")
        self.assertEqual(result["animations"], 0)

    def test_launch_swells_leans_compresses_and_springs_back(self) -> None:
        read = (
            "const b = doc.getElementById('btn-launch'), m = new win.DOMMatrix(b.style.transform);"
            " return { scale: m.a, squash: m.d, lean: m.e, corner: parseFloat(b.style.borderRadius) };"
        )
        with self.open() as page:
            x, y, w, h = page.box(LAUNCH)
            rest = page.js(read)
            page.mouse("mouseMoved", x + w - 6, y + h / 2)
            page.settle()
            hover = page.js(read)
            page.mouse("mousePressed", x + w - 6, y + h / 2)
            page.settle()
            press = page.js(read)
            page.mouse("mouseMoved", 5, 5)
            page.mouse("mouseReleased", 5, 5)
            page.settle()
            after = page.js(read)
        self.assertEqual(rest, {"scale": 1, "squash": 1, "lean": 0, "corner": h / 2})
        self.assertAlmostEqual(hover["scale"], 1.012, places=3)
        self.assertGreater(hover["lean"], 1)
        self.assertAlmostEqual(press["scale"], 0.975, places=3)
        self.assertLess(press["squash"], press["scale"], "A press squashes more vertically")
        self.assertEqual(press["corner"], 12)
        self.assertEqual(after, rest)

    def test_reduced_motion_is_immediate(self) -> None:
        with self.open() as page:
            page.emulate(prefers_reduced_motion="reduce")
            result = page.js(
                """
                doc.getElementById("tab-max").click();
                const lens = doc.getElementById("mode-lens");
                return {
                  x: new win.DOMMatrix(lens.style.transform).e,
                  target: doc.getElementById("tab-max").offsetLeft,
                  animations: doc.getAnimations().length,
                };
                """
            )
            x, y, w, h = page.box(LAUNCH)
            page.mouse("mouseMoved", x + 8, y + 8)
            page.settle()
            launch = page.js("return new win.DOMMatrix(doc.getElementById('btn-launch').style.transform).isIdentity;")
        self.assertEqual(result["x"], result["target"])
        self.assertEqual(result["animations"], 0)
        self.assertTrue(launch, "No swell or lean with reduced motion")

    # ── Accessibility ──

    def _worst_contrast(self, page: ChromePage, control: str) -> float:
        """Lowest contrast between a control's ink and any captured pixel behind its label."""
        ink = tuple(
            int(v) for v in re.findall(r"\d+", page.js(
                f"return win.getComputedStyle(doc.querySelector({json.dumps(control)})).color;"
            ))[:3]
        )
        label = f"{control} > :last-child"
        box = page.box(label)
        page.js(f"doc.querySelector({json.dumps(label)}).style.visibility = 'hidden'; await sleep(60);")
        shot: Pixels = page.capture(box)
        page.js(f"doc.querySelector({json.dumps(label)}).style.visibility = '';")
        return min(contrast(ink, shot.at(x, y)) for x in range(shot.width) for y in range(shot.height))

    def test_labels_reach_aa_against_the_pixels_behind_them(self) -> None:
        for theme, context in (("light", LIGHT_HOST_CONTEXT), ("dark", DARK_HOST_CONTEXT)):
            with self.open(context=context) as page:
                for selected in ("quick", "high", "max"):
                    page.js(f"doc.getElementById('tab-{selected}').click();")
                    page.settle()
                    for tab in ("quick", "high", "max"):
                        with self.subTest(theme=theme, selected=selected, tab=tab):
                            self.assertGreaterEqual(self._worst_contrast(page, f"#tab-{tab}"), 4.5)

                x, y, w, h = page.box(LAUNCH)
                for state in ("rest", "hover", "pressed"):
                    if state == "hover":
                        page.mouse("mouseMoved", x + w / 2, y + h / 2)
                    elif state == "pressed":
                        page.mouse("mousePressed", x + w / 2, y + h / 2)
                    page.settle()
                    with self.subTest(theme=theme, launch=state):
                        self.assertGreaterEqual(self._worst_contrast(page, LAUNCH), 4.5)

    # ── Fallbacks ──

    def test_reduced_transparency_uses_solid_tonal_surfaces(self) -> None:
        with self.open() as page:
            page.emulate(prefers_reduced_transparency="reduce")
            page.settle()
            styles = page.js(
                """
                return ["mode-lens", "btn-launch"].map((id) => {
                  const s = win.getComputedStyle(doc.getElementById(id));
                  return [s.backdropFilter, s.backgroundColor];
                });
                """
            )
            x, y, w, h = page.box(LAUNCH)
            launch_pixel = page.capture((x + 10, y + h / 2, 1, 1)).at(0, 0)
        self.assertEqual(styles[0], ["none", "rgb(230, 236, 246)"])
        self.assertEqual(styles[1][0], "none")
        self.assertEqual(launch_pixel, (11, 87, 208))

    def test_a_host_that_blocks_the_lens_map_gets_solid_surfaces(self) -> None:
        csp = OFFLINE_MCP_APP_CSP.replace("img-src data: blob:; ", "")
        with self.open(live=False, csp=csp) as page:
            page.js("await sleep(300);")
            glass, lens, filters = page.js(
                """
                const s = win.getComputedStyle(doc.getElementById("mode-lens"));
                doc.getElementById("tab-max").click();
                return [doc.documentElement.dataset.glass || "", s.backgroundColor, s.backdropFilter];
                """
            )
            selected = page.js("return doc.querySelector('#mode-tabs [aria-selected=\"true\"]').id;")
        self.assertEqual((glass, lens, filters), ("", "rgb(230, 236, 246)", "none"))
        self.assertEqual(selected, "tab-max")


if __name__ == "__main__":
    unittest.main()

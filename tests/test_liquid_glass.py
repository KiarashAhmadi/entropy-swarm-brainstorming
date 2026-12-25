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
LAUNCH_LABEL = "#launch-label"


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
        self,
        *,
        context: dict[str, Any] = LIGHT_HOST_CONTEXT,
        live: bool = True,
        csp: str = OFFLINE_MCP_APP_CSP,
        reply: str = "ok",
        hold_reply: bool = False,
        **page_options: Any,
    ) -> Iterator[ChromePage]:
        """The selector in a host. With `hold_reply`, launches stay pending until `window.releaseReply()`."""
        meta = f'<head>\n<meta http-equiv="Content-Security-Policy" content="{csp}">'
        host = _build_host_html(
            self.html.replace("<head>", meta, 1),
            payload=self.payload,
            scenario_js="return {};",
            host_context=context,
            enforce_csp=False,
            screenshot_mode=True,
            message_mode=reply,
        )
        if hold_reply:
            listener = 'window.addEventListener("message", (event) => {\n    const msg'
            on_message = 'if (msg.method === "ui/message") {'
            self.assertEqual((host.count(listener), host.count(on_message)), (1, 1))
            host = host.replace(listener, listener.replace("(event)", "async (event)"))
            host = host.replace(on_message, on_message + " await new Promise((r) => { window.releaseReply = r; });")
        with _SinglePageServer(host) as server, ChromePage(server.url, scale=SCALE, **page_options) as page:
            if live:
                page.wait_until("doc.documentElement.dataset.glass === 'live'")
            page.settle()
            yield page

    # ── Refraction ──

    def _hold_live(self, page: ChromePage) -> None:
        """Keep the resting lens on the live backdrop, as it is while it moves."""
        page.js(
            "const lens = doc.getElementById('mode-lens'), still = doc.getElementById('mode-lens-still');"
            " lens.style.backdropFilter = still.style.filter; still.hidden = true; await sleep(60);"
        )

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

    def test_lens_bends_its_backdrop_at_the_rim_only(self) -> None:
        for state in ("still", "live"):
            with self.subTest(state=state), self.open() as page:
                page.js(
                    "for (const n of doc.querySelectorAll('.mode-tab > *')) n.style.visibility = 'hidden';"
                )
                if state == "live":
                    self._hold_live(page)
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

    def test_the_lens_looks_the_same_when_it_comes_to_rest(self) -> None:
        for theme, context in (("light", LIGHT_HOST_CONTEXT), ("dark", DARK_HOST_CONTEXT)):
            with self.open(context=context) as page:
                for tab in ("quick", "high", "max"):
                    page.js(f"doc.getElementById('tab-{tab}').click();")
                    page.settle()
                    box = page.box(LENS)
                    still = page.capture(box)
                    self._hold_live(page)
                    live = page.capture(box)
                    page.js("doc.getElementById('mode-lens-still').hidden = false;")
                    diffs = sorted(
                        max(abs(a - b) for a, b in zip(still.at(x, y), live.at(x, y)))
                        for x in range(live.width) for y in range(live.height)
                    )
                    with self.subTest(theme=theme, tab=tab):
                        self.assertLess(sum(diffs) / len(diffs), 1.5)
                        self.assertLess(diffs[int(len(diffs) * 0.98)], 12)

    def test_lens_bends_the_label_it_passes_but_not_its_own(self) -> None:
        with self.open() as page:
            page.js("doc.getElementById('tab-max').click();")
            page.settle()
            self._hold_live(page)
            box = page.box("#tab-high > span")

            def dark_pixels() -> int:
                shot = page.capture(box)
                return sum(luminance(shot.at(x, y)) < 0.05 for x in range(shot.width) for y in range(shot.height))

            clear = dark_pixels()
            own = page.js("const z = (id) => +win.getComputedStyle(doc.getElementById(id)).zIndex || 0;"
                          " return z('tab-max') > z('mode-lens') && z('mode-lens') > z('tab-high');")
            page.js(
                "const t = doc.getElementById('tab-high');"
                " doc.getElementById('mode-lens').style.transform = `translate(${t.offsetLeft}px, ${t.offsetTop}px)`;"
                " await sleep(60);"
            )
            under = dark_pixels()
        self.assertGreater(clear, 50)
        self.assertLess(under, clear * 0.7, "A label under the passing lens must be frosted and bent")
        self.assertTrue(own, "The selected label must sit above the lens")

    def test_lower_rim_picks_up_nearby_color(self) -> None:
        with self.open() as page:
            rims = []
            for color in ("#f00", "#00f"):
                page.js(f"doc.getElementById('mode-tabs').style.background = '{color}'; await sleep(60);")
                x, y, w, h = page.box(LENS)
                rims.append(page.capture((x + w / 2, y + h - 2, 1, 1)).at(0, 0))
        self.assertGreater(rims[0][0], rims[0][2] + 80)
        self.assertGreater(rims[1][2], rims[1][0] + 80)

    # ── Motion and rest ──

    def test_the_backdrop_is_filtered_only_while_the_lens_moves(self) -> None:
        """A live backdrop filter runs again on every frame the conversation scrolls, which stalls it."""
        with self.open() as page:
            rest, moving, after = page.js(
                """
                const read = () => [
                  [...doc.querySelectorAll("*")].filter((el) => win.getComputedStyle(el).backdropFilter !== "none").map((el) => el.id),
                  doc.getElementById("mode-lens-still").hidden,
                ];
                const rest = read();
                doc.getElementById("tab-max").click();
                await sleep(80);
                const moving = read();
                await sleep(1000);
                return [rest, moving, read()];
                """
            )
        self.assertEqual(rest, [[], False])
        self.assertEqual(moving, [["mode-lens"], True])
        self.assertEqual(after, rest)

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

    def test_a_late_frame_does_not_slow_the_motion(self) -> None:
        with self.open() as page:
            x, target = page.js(
                """
                doc.getElementById("tab-quick").click();
                await sleep(900);
                doc.getElementById("tab-max").click();
                await new Promise((r) => win.requestAnimationFrame(r));
                const until = performance.now() + 420;
                while (performance.now() < until);  // One long frame, longer than the spring needs
                await new Promise((r) => win.requestAnimationFrame(() => win.requestAnimationFrame(r)));
                return [
                  new win.DOMMatrix(doc.getElementById("mode-lens").style.transform).e,
                  doc.getElementById("tab-max").offsetLeft,
                ];
                """
            )
        self.assertAlmostEqual(x, target, delta=2)

    def _launch_state(self, page: ChromePage) -> dict[str, Any]:
        return page.js(
            """
            const b = doc.getElementById("btn-launch"), glass = doc.getElementById("launch-glass");
            return {
              phase: b.dataset.phase, label: b.textContent.trim(), busy: b.getAttribute("aria-busy"),
              // The outline has a second and third part once the droplet and its neck show
              parts: glass.style.clipPath.split("M").length - 1,
              width: b.offsetWidth, height: b.offsetHeight,
              announced: doc.getElementById("live-announcer").textContent,
              summary: !doc.getElementById("view-launched").hidden,
            };
            """
        )

    def test_launch_buds_a_droplet_while_working_then_confirms(self) -> None:
        with self.open(hold_reply=True) as page:
            idle = self._launch_state(page)
            page.js("doc.getElementById('btn-launch').click();")
            page.js("await sleep(700);")
            working = self._launch_state(page)
            x, y, w, h = page.box(LAUNCH)
            row = page.capture((x - 60, y + h / 2, 70, 1))
            corner = page.capture((x + w - 2, y + 1, 1, 1)).at(0, 0)
            page.js("window.releaseReply(); await sleep(400);")
            succeeded = self._launch_state(page)
            page.js("await sleep(600);")
            done = self._launch_state(page)

        self.assertEqual((idle["phase"], idle["parts"], idle["height"]), ("idle", 1, 40))
        self.assertEqual((working["phase"], working["label"], working["busy"]), ("working", "Launching…", "true"))
        self.assertEqual(working["parts"], 3, "The droplet must stay joined by its neck")
        self.assertAlmostEqual(working["width"], idle["width"], delta=1)
        blue = [r + 60 < b for r, _, b in (row.at(col, 0) for col in range(row.width))]
        self.assertFalse(any(blue[: 22 * SCALE]), "Nothing shows beyond the droplet")
        self.assertTrue(all(blue[26 * SCALE : 31 * SCALE] + blue[50 * SCALE :]), "Droplet, neck, and pill are one shape")
        for got, page_color in zip(corner, (248, 250, 253)):
            self.assertAlmostEqual(got, page_color, delta=6, msg="No color may show outside the outline")
        self.assertEqual((succeeded["phase"], succeeded["label"], succeeded["parts"]), ("succeeded", "Launched", 1))
        self.assertEqual(succeeded["announced"], "Swarm launched.")
        self.assertFalse(succeeded["summary"])
        self.assertTrue(done["summary"])

    def test_a_failed_launch_stays_until_retried(self) -> None:
        with self.open(reply="is_error") as page:
            shifts = page.js(
                """
                const b = doc.getElementById("btn-launch"), xs = [];
                b.click();
                const end = performance.now() + 700;
                while (performance.now() < end) {
                  await new Promise((r) => win.requestAnimationFrame(r));
                  xs.push(new win.DOMMatrix(b.style.transform).e);
                }
                return xs;
                """
            )
            page.js("await sleep(1200);")
            failed = self._launch_state(page)
            contrast_failed = self._worst_contrast(page, LAUNCH, LAUNCH_LABEL)
            copyable = page.js("return !doc.getElementById('fallback-box').hidden;")
            page.js("doc.getElementById('tab-max').click();")
            edited = self._launch_state(page)
        self.assertGreater(max(shifts), 1, "The pill must shake")
        self.assertLess(min(shifts), -0.5)
        self.assertAlmostEqual(shifts[-1], 0, delta=0.6)
        self.assertEqual((failed["phase"], failed["label"], failed["parts"]), ("failed", "Retry launch", 1))
        self.assertIn("Retry", failed["announced"])
        self.assertTrue(copyable)
        self.assertGreaterEqual(contrast_failed, 4.5)
        self.assertEqual(edited["phase"], "idle", "Editing the roster acts on the failure")

    # ── Cost ──

    def test_glass_starts_quickly_and_does_not_shift_the_layout(self) -> None:
        with self.open() as page:
            wait, shift = page.js(
                """
                // Replay the first paint: solid forms, then glass
                const root = doc.documentElement;
                const boxes = () => JSON.stringify(["mode-lens", "btn-launch", "root"].map(
                  (id) => doc.getElementById(id).getBoundingClientRect()));
                const glass = boxes();
                delete root.dataset.glass;
                const solid = boxes();
                const paint = win.performance.getEntriesByName("first-contentful-paint")[0].startTime;
                const map = win.performance.getEntriesByName("glass-ready")[0].startTime;
                return [map - paint, glass !== solid];
                """
            )
        self.assertLess(wait, 500)
        self.assertFalse(shift)

    def test_repeated_use_does_not_pile_up_lenses(self) -> None:
        with self.open() as page:
            before, after = page.js(
                """
                const count = () => [doc.querySelectorAll("#lens-filters filter").length, doc.querySelectorAll("*").length];
                const plus = doc.querySelector('.card.selected .step-btn[title="Add duplicate seat"]');
                const minus = doc.querySelector('.card.selected .step-btn[title="Remove seat"]');
                // 9 to 10 seats changes the width of the Launch pill
                for (let i = 0; i < 6; i++) plus.click();
                await sleep(1200);
                const before = count();
                for (let i = 0; i < 20; i++) {
                  plus.click();
                  await sleep(40);
                  minus.click();
                  await sleep(40);
                }
                await sleep(1200);
                return [before, count()];
                """
            )
        self.assertEqual(before[0], 1, "One lens, for the tabs")
        self.assertEqual(after, before)

    # ── Dimensions ──

    def test_layout_is_dense(self) -> None:
        with self.open(width=752) as page:  # A 720 px card, as in a conversation
            sizes = page.js(
                """
                const css = (sel, ...props) => {
                  const s = win.getComputedStyle(doc.querySelector(sel));
                  return props.map((p) => s.getPropertyValue(p));
                };
                const height = (sel) => doc.querySelector(sel).offsetHeight;
                const rows = (el) => new Set([...el.children].map((c) => c.offsetTop)).size;
                return {
                  toolbar: [...doc.querySelectorAll(".toolbar .btn:not([hidden]), .toolbar .btn-group")].map((el) => el.offsetHeight),
                  toolbarRows: rows(doc.querySelector(".toolbar")),
                  tabs: [height(".mode-tabs"), height(".mode-tab")], chip: height(".chip"), field: height(".field"),
                  columns: css(".grid", "grid-template-columns")[0].split(" ").length,
                  card: css(".card", "padding-top", "border-top-left-radius"),
                  cardHeight: Math.max(...[...doc.querySelectorAll(".card:not(.selected)")].map(
                    (c) => c.lastElementChild.getBoundingClientRect().bottom - c.getBoundingClientRect().top + 10)),
                  levelRows: Math.max(...[...doc.querySelectorAll(".card:not(.selected) .levels")].map(rows)),
                  counter: [...doc.querySelectorAll(".card.selected .step-btn")].slice(0, 2).map((el) => el.offsetHeight),
                };
                """
            )
        self.assertLessEqual(sizes.pop("cardHeight"), 72)
        self.assertEqual(
            sizes,
            {
                "toolbar": [32, 32, 32], "toolbarRows": 1, "tabs": [40, 32], "chip": 32, "field": 44,
                "columns": 3, "card": ["10px", "12px"], "levelRows": 1, "counter": [24, 24],
            },
        )

    def test_height_is_reported_without_animation_frames(self) -> None:
        """Chrome gives no frames to a card outside the viewport; its height must be right before it scrolls in."""
        frozen = "<head><script>window.requestAnimationFrame = () => 1;</script>"
        original = self.html
        try:
            type(self).html = original.replace("<head>", frozen, 1)
            with self.open(live=False) as page:
                frame, root = page.js(
                    "return [frame.clientHeight, doc.getElementById('root').getBoundingClientRect().height];"
                )
        finally:
            type(self).html = original
        self.assertGreater(root, 400)
        self.assertAlmostEqual(frame, root, delta=3)

    def test_counter_is_a_spin_button(self) -> None:
        with self.open() as page:
            result = page.js(
                """
                const card = doc.querySelector(".card.selected"), spin = card.querySelector('[role="spinbutton"]');
                const key = (k) => spin.dispatchEvent(new win.KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true }));
                const read = () => ["aria-valuenow", "aria-valuemin", "aria-valuemax"].map((a) => +spin.getAttribute(a));
                const name = spin.getAttribute("aria-label");
                spin.focus();
                const start = read();
                key("ArrowUp");
                const up = read();
                for (let i = 0; i < 20; i++) key("ArrowUp");
                const top = read();
                for (let i = 0; i < 20; i++) key("ArrowDown");
                return { name, start, up, top, end: read(), focus: doc.activeElement.getAttribute("role") };
                """
            )
        self.assertEqual(result["name"], "Gemini Test 1 seats")
        self.assertEqual((result["start"], result["up"], result["top"]), ([1, 0, 10], [2, 0, 10], [10, 0, 10]))
        self.assertEqual(result["end"][0], 0)
        self.assertEqual(result["focus"], "checkbox", "Focus moves to the card when the counter leaves")

    def test_touch_layout_moves_rows_up_and_keeps_targets_large(self) -> None:
        with self.open(width=400, height=900, touch=True) as page:
            sizes = page.js(
                """
                const reach = (sel) => {
                  // Height that responds to touch around the control's center
                  const el = doc.querySelector(sel);
                  el.scrollIntoView({ block: "center" });
                  const r = el.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + r.height / 2;
                  let n = 0;
                  for (let d = -40; d <= 40; d++) n += el.contains(doc.elementFromPoint(x, y + d + 0.5));
                  return n;
                };
                return [
                  doc.querySelector(".mode-tabs").offsetHeight,
                  [".mode-tab", ".chip", ".segment", ".step-btn"].map(reach),
                  doc.documentElement.scrollWidth - doc.documentElement.clientWidth,
                ];
                """
            )
        self.assertEqual(sizes[0], 48)
        for target in sizes[1]:
            self.assertGreaterEqual(target, 44)
        self.assertLessEqual(sizes[2], 0)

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

    def _worst_contrast(self, page: ChromePage, control: str, label: str | None = None) -> float:
        """Lowest contrast between a control's ink and any captured pixel behind its label."""
        ink = tuple(
            int(v) for v in re.findall(r"\d+", page.js(
                f"return win.getComputedStyle(doc.querySelector({json.dumps(control)})).color;"
            ))[:3]
        )
        label = label or f"{control} > :last-child"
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
                        self.assertGreaterEqual(self._worst_contrast(page, LAUNCH, LAUNCH_LABEL), 4.5)
                page.mouse("mouseMoved", 5, 5)
                page.mouse("mouseReleased", 5, 5)
                for phase in ("succeeded", "failed"):
                    page.js(f"doc.getElementById('btn-launch').dataset.phase = '{phase}';")
                    page.settle()
                    with self.subTest(theme=theme, launch=phase):
                        self.assertGreaterEqual(self._worst_contrast(page, LAUNCH, LAUNCH_LABEL), 4.5)

    # ── Fallbacks ──

    def test_reduced_transparency_uses_solid_tonal_surfaces(self) -> None:
        with self.open() as page:
            page.emulate(prefers_reduced_transparency="reduce")
            page.settle()
            styles = page.js(
                """
                return ["mode-lens", "launch-glass", "tab-high"].map((id) => {
                  const s = win.getComputedStyle(doc.getElementById(id));
                  return [s.backdropFilter, s.backgroundColor, s.color];
                });
                """
            )
            x, y, w, h = page.box(LAUNCH)
            launch_pixel = page.capture((x + 10, y + h / 2, 1, 1)).at(0, 0)
        # A travelling lens rests as a secondary container with its paired ink
        self.assertEqual(styles[0][:2], ["none", "rgb(194, 231, 255)"])
        self.assertEqual(styles[2][2], "rgb(0, 29, 53)")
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
        self.assertEqual((glass, lens, filters), ("off", "rgb(194, 231, 255)", "none"))
        self.assertEqual(selected, "tab-max")


if __name__ == "__main__":
    unittest.main()

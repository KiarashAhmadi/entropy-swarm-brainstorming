from __future__ import annotations

import html
import http.server
import json
import os
import re
import subprocess
import tempfile
import threading
import unittest
from pathlib import Path
from typing import Any

REPO_ROOT = Path(__file__).resolve().parent.parent
SHORTLIST_HTML_PATH = REPO_ROOT / "plugins" / "entropy-swarm" / "mcp" / "shortlist.html"
CHROME_BIN = Path(os.environ.get("CHROME_BIN", "/usr/bin/google-chrome"))

LIGHT_HOST_CONTEXT: dict[str, Any] = {
    "theme": "light",
    "styles": {
        "variables": {
            "--color-background-primary": "#ffffff",
            "--color-background-secondary": "#f7f7f8",
            "--color-background-tertiary": "#ececef",
            "--color-background-inverse": "#18181b",
            "--color-text-primary": "#18181b",
            "--color-text-secondary": "#52525b",
            "--color-text-tertiary": "#71717a",
            "--color-text-inverse": "#ffffff",
            "--color-border-primary": "#d4d4d8",
            "--color-border-secondary": "#e4e4e7",
            "--color-ring-info": "#2563eb",
        }
    },
}

DARK_HOST_CONTEXT: dict[str, Any] = {
    "theme": "dark",
    "styles": {
        "variables": {
            "--color-background-primary": "#111318",
            "--color-background-secondary": "#1a1d24",
            "--color-background-tertiary": "#252932",
            "--color-background-inverse": "#f1f5f9",
            "--color-text-primary": "#f1f5f9",
            "--color-text-secondary": "#a1a8b8",
            "--color-text-tertiary": "#7c8496",
            "--color-text-inverse": "#111318",
            "--color-border-primary": "#383e4c",
            "--color-border-secondary": "#262b36",
            "--color-ring-info": "#60a5fa",
        }
    },
}

SAMPLE_SHORTLIST: dict[str, Any] = {
    "snapshotId": "s1",
    "goal": "Find the cause of a slow database request without adding production overhead",
    "favoriteId": "twin",
    "parentId": "",
    "changedId": "",
    # Intentionally place favorite ("twin") at index 1 to verify UI reorders it first.
    "ideas": [
        {
            "id": "replay",
            "title": "Replay in staging",
            "summary": "Replay the slow request in staging and remove one database call at a time until latency drops.",
            "how": "Capture the request parameters, run them against a staging snapshot, and drop individual queries in sequence to measure each call's contribution.",
            "fit": "Avoids touching production while giving direct causal proof of which database interaction slows the request.",
            "tradeoff": "Staging data skew and cache warmth can hide production lock contention or plan regressions.",
        },
        {
            "id": "twin",
            "title": "Find its fast twin",
            "summary": "Compare existing traces of a slow request and a nearly identical fast one to pinpoint where timings diverge.",
            "how": "Pull an existing trace for a slow request and match it against a recent fast trace on the same endpoint and tenant shape, then diff span durations and row counts side by side.",
            "fit": "Uses telemetry you already collect, adding zero production load while isolating the slow step faster than reproducing traffic elsewhere.",
            "tradeoff": "Depends on having comparable fast traces; rare endpoints or cold-cache outliers may not have a clean twin.",
        },
        {
            "id": "change",
            "title": "Trace the change",
            "summary": "Align the first latency spike with recent query plan, schema, or deployment changes to narrow the search.",
            "how": "Plot the onset of tail latency against recent migrations, index updates, and release commits, then inspect only the queries touched in that window.",
            "fit": "Works entirely from existing logs and deployment history with no extra runtime instrumentation.",
            "tradeoff": "Less effective for gradual data-growth slowdowns that have no single triggering deploy.",
        },
    ],
}


def _js_json(obj: Any) -> str:
    """Serialize JSON safely for embedding inside a <script> tag."""
    return json.dumps(obj).replace("</", "<\\/")


def _build_host_html(
    shortlist_html: str,
    *,
    payload: dict[str, Any],
    scenario_js: str,
    host_capabilities: dict[str, Any] | None = None,
    host_context: dict[str, Any] | None = None,
    message_mode: str = "ok",
    message_delay_ms: int = 0,
    clipboard_mode: str = "resolve",
    screenshot_mode: bool = False,
    canvas_bg: str = "#f1f3f5",
    card_border: str = "#d4d4d8",
    frame_padding: int = 16,
    frame_width: int | None = None,
) -> str:
    """Build a mock SEP-1865 MCP host page hosting shortlist.html in <iframe srcdoc>."""
    if host_capabilities is None:
        host_capabilities = {"message": True}
    if host_context is None:
        host_context = LIGHT_HOST_CONTEXT

    escaped_srcdoc = html.escape(shortlist_html, quote=True)
    config = {
        "payload": payload,
        "hostCapabilities": host_capabilities,
        "hostContext": host_context,
        "messageMode": message_mode,
        "messageDelayMs": message_delay_ms,
        "clipboardMode": clipboard_mode,
    }

    result_tag = (
        '<pre id="test-result" style="display:none"></pre>'
        if screenshot_mode
        else '<pre id="test-result"></pre>'
    )
    width_css = f"{frame_width}px" if frame_width is not None else "100%"
    frame_style = (
        f"width:{width_css};height:700px;border:1px solid {card_border};border-radius:12px;"
        "display:block;overflow:hidden;background:transparent;"
    )
    body_style = (
        f"margin:0;padding:{frame_padding}px;background:{canvas_bg};"
        "font-family:system-ui,-apple-system,sans-serif;"
    )

    return f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Mock SEP-1865 MCP Host</title>
<script>
(() => {{
  "use strict";
  const CFG = {_js_json(config)};
  const rpcLog = [];
  const sentMessages = [];
  const sizeEvents = [];
  const hostPending = new Map();
  const clipboardWrites = [];
  let nextHostId = 1000;
  let scenarioStarted = false;
  let dynamicMessageMode = CFG.messageMode;

  function getFrame() {{
    return document.getElementById("app-frame");
  }}

  function postToApp(msg) {{
    getFrame().contentWindow.postMessage(msg, "*");
  }}

  function sendHostRequest(method, params) {{
    return new Promise((resolve, reject) => {{
      const id = nextHostId++;
      hostPending.set(id, {{ resolve, reject }});
      postToApp({{ jsonrpc: "2.0", id, method, params: params || {{}} }});
    }});
  }}

  function sleep(ms) {{
    return new Promise((r) => setTimeout(r, ms));
  }}

  function waitFrames(n) {{
    // Advance virtual time cleanly so rAF, ResizeObserver, and postMessage settle deterministically.
    return sleep((n || 2) * 25);
  }}

  function patchClipboard(win) {{
    if (CFG.clipboardMode === "none") {{
      try {{
        Object.defineProperty(win.navigator, "clipboard", {{
          configurable: true,
          value: undefined,
        }});
      }} catch (_) {{}}
      return;
    }}
    const mockClipboard = {{
      writeText(text) {{
        if (CFG.clipboardMode === "reject") {{
          return Promise.reject(new Error("Clipboard access denied"));
        }}
        clipboardWrites.push(String(text));
        return Promise.resolve();
      }},
    }};
    try {{
      Object.defineProperty(win.navigator, "clipboard", {{
        configurable: true,
        value: mockClipboard,
      }});
    }} catch (_) {{}}
  }}

  function finish(obj) {{
    const el = document.getElementById("test-result");
    el.textContent = JSON.stringify(obj);
    document.documentElement.setAttribute("data-test-done", "true");
  }}

  window.addEventListener("message", (event) => {{
    const msg = event.data;
    if (!msg || typeof msg !== "object" || msg.jsonrpc !== "2.0") return;
    rpcLog.push(msg);

    // Response to host-initiated request (e.g. ping, ui/resource-teardown)
    if (msg.id !== undefined && !msg.method) {{
      const entry = hostPending.get(msg.id);
      if (entry) {{
        hostPending.delete(msg.id);
        if (msg.error) entry.reject(new Error(msg.error.message || "Host RPC error"));
        else entry.resolve(msg.result);
      }}
      return;
    }}

    if (msg.method === "ui/initialize") {{
      patchClipboard(getFrame().contentWindow);
      postToApp({{
        jsonrpc: "2.0",
        id: msg.id,
        result: {{
          protocolVersion: "2026-01-26",
          hostCapabilities: CFG.hostCapabilities,
          hostContext: CFG.hostContext,
        }},
      }});
      return;
    }}

    if (msg.method === "ui/notifications/initialized") {{
      postToApp({{
        jsonrpc: "2.0",
        method: "ui/notifications/tool-result",
        params: {{
          structuredContent: CFG.payload,
        }},
      }});
      if (!scenarioStarted) {{
        scenarioStarted = true;
        setTimeout(runScenario, 60);
      }}
      return;
    }}

    if (msg.method === "ui/notifications/size-changed") {{
      const h = msg.params && msg.params.height;
      if (typeof h === "number" && h > 0) {{
        sizeEvents.push(h);
        getFrame().style.height = Math.ceil(h) + "px";
      }}
      return;
    }}

    if (msg.method === "ui/message") {{
      const rec = {{
        id: msg.id,
        role: msg.params && msg.params.role,
        content: msg.params && msg.params.content,
        text: msg.params && msg.params.content && msg.params.content[0] ? msg.params.content[0].text : "",
      }};
      sentMessages.push(rec);
      const reply = () => {{
        if (dynamicMessageMode === "is_error") {{
          postToApp({{
            jsonrpc: "2.0",
            id: msg.id,
            result: {{
              isError: true,
              error: "Host rejected message",
            }},
          }});
        }} else if (dynamicMessageMode === "rpc_error") {{
          postToApp({{
            jsonrpc: "2.0",
            id: msg.id,
            error: {{ code: -32000, message: "Transport unavailable" }},
          }});
        }} else {{
          postToApp({{
            jsonrpc: "2.0",
            id: msg.id,
            result: {{ ok: true }},
          }});
        }}
      }};
      if (CFG.messageDelayMs > 0) {{
        setTimeout(reply, CFG.messageDelayMs);
      }} else {{
        reply();
      }}
      return;
    }}
  }});

  async function runScenario() {{
    const frame = getFrame();
    const doc = frame.contentDocument;
    const win = frame.contentWindow;
    const ctx = {{
      frame,
      doc,
      win,
      rpcLog,
      sentMessages,
      sizeEvents,
      clipboardWrites,
      sleep,
      waitFrames,
      postToApp,
      sendHostRequest,
      setMessageMode(mode) {{ dynamicMessageMode = mode; }},
      sendHostContext(hostContext) {{
        postToApp({{
          jsonrpc: "2.0",
          method: "ui/notifications/host-context-changed",
          params: hostContext,
        }});
      }},
      setInputValue(input, value) {{
        input.focus();
        input.value = value;
        input.dispatchEvent(new win.Event("input", {{ bubbles: true }}));
      }},
      pressKey(target, key) {{
        const evt = new win.KeyboardEvent("keydown", {{ key, bubbles: true, cancelable: true }});
        target.dispatchEvent(evt);
      }},
      async waitForHeightSync(timeoutMs) {{
        const limit = timeoutMs || 1200;
        let waited = 0;
        while (waited < limit) {{
          const root = doc.getElementById("root");
          const expected = root ? Math.ceil(root.getBoundingClientRect().height) : 0;
          const current = parseInt(frame.style.height || "0", 10);
          if (expected > 100 && Math.abs(expected - current) <= 2) {{
            return expected;
          }}
          await sleep(40);
          waited += 40;
        }}
        return parseInt(frame.style.height || "0", 10);
      }},
    }};
    try {{
      await waitFrames(3);
      const data = await (async () => {{
        {scenario_js}
      }})();
      await waitFrames(2);
      finish({{ ok: true, data }});
    }} catch (err) {{
      finish({{
        ok: false,
        error: String(err && err.stack ? err.stack : err),
      }});
    }}
  }}
}})();
</script>
</head>
<body style="{body_style}">
<iframe id="app-frame" style="{frame_style}" srcdoc="{escaped_srcdoc}"></iframe>
{result_tag}
</body>
</html>
"""


class _SinglePageServer:
    """Ephemeral localhost HTTP server serving one HTML document per run."""

    def __init__(self, html_doc: str) -> None:
        self._body = html_doc.encode("utf-8")
        body = self._body

        class Handler(http.server.BaseHTTPRequestHandler):
            def do_GET(self) -> None:
                self.send_response(200)
                self.send_header("Content-Type", "text/html; charset=utf-8")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            def log_message(self, format: str, *args: Any) -> None:
                return

        self._server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.url = f"http://127.0.0.1:{self._server.server_address[1]}/"
        self._thread = threading.Thread(target=self._server.serve_forever, daemon=True)

    def __enter__(self) -> "_SinglePageServer":
        self._thread.start()
        return self

    def __exit__(self, *exc: Any) -> None:
        self._server.shutdown()
        self._server.server_close()
        self._thread.join(timeout=5)


class HeadlessShortlistHarness:
    """Runs shortlist.html inside headless Chrome via a mock SEP-1865 MCP host."""

    def __init__(self, html_path: Path = SHORTLIST_HTML_PATH) -> None:
        self.shortlist_html = html_path.read_text(encoding="utf-8")

    def run_scenario(
        self,
        *,
        payload: dict[str, Any],
        scenario_js: str,
        width: int = 900,
        height: int = 900,
        virtual_time_budget_ms: int = 4000,
        host_capabilities: dict[str, Any] | None = None,
        host_context: dict[str, Any] | None = None,
        message_mode: str = "ok",
        message_delay_ms: int = 0,
        clipboard_mode: str = "resolve",
        frame_width: int | None = None,
    ) -> dict[str, Any]:
        host_html = _build_host_html(
            self.shortlist_html,
            payload=payload,
            scenario_js=scenario_js,
            host_capabilities=host_capabilities,
            host_context=host_context,
            message_mode=message_mode,
            message_delay_ms=message_delay_ms,
            clipboard_mode=clipboard_mode,
            screenshot_mode=False,
            frame_width=frame_width,
        )
        with _SinglePageServer(host_html) as srv, tempfile.TemporaryDirectory(
            prefix="shortlist-chrome-dom-"
        ) as tmpdir:
            profile_dir = Path(tmpdir) / "profile"
            cmd = [
                str(CHROME_BIN),
                "--headless",
                f"--user-data-dir={profile_dir}",
                f"--window-size={width},{height}",
                "--dump-dom",
                f"--virtual-time-budget={virtual_time_budget_ms}",
                srv.url,
            ]
            proc = subprocess.run(
                cmd,
                capture_output=True,
                text=True,
                timeout=45,
                check=False,
            )
            if proc.returncode != 0:
                raise AssertionError(
                    f"Headless Chrome failed (rc={proc.returncode}): {proc.stderr[:600]}"
                )
            match = re.search(
                r'<pre id="test-result"[^>]*>(.*?)</pre>',
                proc.stdout,
                re.DOTALL,
            )
            if not match or not match.group(1).strip():
                raise AssertionError(
                    f"Missing #test-result in Chrome DOM output. stderr={proc.stderr[:400]}"
                )
            parsed = json.loads(html.unescape(match.group(1)))
            if not parsed.get("ok"):
                raise AssertionError(f"Browser scenario failed: {parsed.get('error')}")
            return parsed["data"]

    def capture_screenshot(
        self,
        output_path: Path,
        *,
        payload: dict[str, Any],
        scenario_js: str = "return {};",
        width: int = 900,
        height: int = 800,
        virtual_time_budget_ms: int = 3500,
        host_context: dict[str, Any] | None = None,
        canvas_bg: str = "#f1f3f5",
        card_border: str = "#d4d4d8",
        frame_padding: int = 16,
        frame_width: int | None = None,
    ) -> None:
        host_html = _build_host_html(
            self.shortlist_html,
            payload=payload,
            scenario_js=scenario_js,
            host_capabilities={"message": True},
            host_context=host_context,
            screenshot_mode=True,
            canvas_bg=canvas_bg,
            card_border=card_border,
            frame_padding=frame_padding,
            frame_width=frame_width,
        )
        output_path.parent.mkdir(parents=True, exist_ok=True)
        with _SinglePageServer(host_html) as srv, tempfile.TemporaryDirectory(
            prefix="shortlist-chrome-shot-"
        ) as tmpdir:
            profile_dir = Path(tmpdir) / "profile"
            cmd = [
                str(CHROME_BIN),
                "--headless",
                f"--user-data-dir={profile_dir}",
                f"--window-size={width},{height}",
                f"--screenshot={output_path}",
                f"--virtual-time-budget={virtual_time_budget_ms}",
                srv.url,
            ]
            proc = subprocess.run(
                cmd,
                capture_output=True,
                text=True,
                timeout=45,
                check=False,
            )
            if proc.returncode != 0:
                raise AssertionError(
                    f"Headless Chrome screenshot failed (rc={proc.returncode}): {proc.stderr[:600]}"
                )


class TestShortlistUI(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        if not CHROME_BIN.is_file():
            raise unittest.SkipTest(f"Chrome binary not found at {CHROME_BIN}")
        if not SHORTLIST_HTML_PATH.is_file():
            raise AssertionError(f"shortlist.html missing at {SHORTLIST_HTML_PATH}")
        cls.harness = HeadlessShortlistHarness(SHORTLIST_HTML_PATH)

    def test_initial_render_favorite_first_protocol_and_xss_escaping(self) -> None:
        xss_script = '<script>window.__xss=1;alert(1)</script>'
        xss_img = '<img src=x onerror="window.__xss=2">'
        payload = {
            "snapshotId": "s-xss",
            "goal": f'Goal with "quotes" & \'apostrophes\' {xss_script} · 日本語 λ→∞',
            "favoriteId": "twin",
            "parentId": "",
            "changedId": "",
            "ideas": [
                {
                    "id": "replay",
                    "title": f"Replay & <verify> {xss_img}",
                    "summary": "Replay the slow request in staging with 'safe' quoting.",
                    "how": "Run against staging snapshot.",
                    "fit": "Avoids production load.",
                    "tradeoff": "Staging cache differs.",
                },
                {
                    "id": "twin",
                    "title": f'Find "fast twin" {xss_script}',
                    "summary": f"Compare traces safely · café · {xss_img}",
                    "how": f"Diff spans side by side {xss_script} & check row counts.",
                    "fit": 'Zero overhead with "existing" telemetry · 日本語.',
                    "tradeoff": "Needs a comparable fast trace ('rare' endpoints lack one).",
                },
                {
                    "id": "change",
                    "title": "Trace the change",
                    "summary": "Align spikes with recent query plan or deploy changes.",
                    "how": "Plot latency onset against recent releases.",
                    "fit": "Uses existing deploy logs.",
                    "tradeoff": "Weaker on gradual data growth.",
                },
            ],
        }

        data = self.harness.run_scenario(
            payload=payload,
            scenario_js="""
                const pingRes = await ctx.sendHostRequest("ping", {});
                const teardownRes = await ctx.sendHostRequest("ui/resource-teardown", {});
                await ctx.waitFrames(2);

                const initReq = ctx.rpcLog.find((m) => m.method === "ui/initialize");
                const initializedNotif = ctx.rpcLog.find((m) => m.method === "ui/notifications/initialized");

                const rows = Array.from(ctx.doc.querySelectorAll(".idea-row"));
                const rowIds = rows.map((r) => r.getAttribute("data-idea-id"));
                const favPills = rows.map((r) => {
                  const p = r.querySelector('[data-role="favorite-pill"]');
                  return p ? p.textContent : null;
                });
                const summaries = rows.map((r) => r.querySelector(".idea-summary").textContent);
                const lastRowRect = rows[rows.length - 1].getBoundingClientRect();
                const detailPanel = ctx.doc.getElementById("detail-panel");
                const detailRect = detailPanel.getBoundingClientRect();

                const root = ctx.doc.getElementById("root");
                return {
                  initParams: initReq ? initReq.params : null,
                  hasInitialized: Boolean(initializedNotif),
                  pingRes,
                  teardownRes,
                  sizeEvents: ctx.sizeEvents,
                  rowIds,
                  favPills,
                  summaries,
                  summariesAboveDetail: lastRowRect.bottom <= detailRect.top + 2,
                  detailMode: detailPanel.getAttribute("data-mode"),
                  detailActiveId: detailPanel.getAttribute("data-active-id"),
                  goalText: ctx.doc.querySelector(".goal-heading").textContent,
                  detailTitle: detailPanel.querySelector(".detail-title").textContent,
                  howText: detailPanel.querySelector('[data-field="how"]').textContent,
                  fitText: detailPanel.querySelector('[data-field="fit"]').textContent,
                  tradeoffText: detailPanel.querySelector('[data-field="tradeoff"]').textContent,
                  xssFlag: ctx.win.__xss || null,
                  injectedScriptCount: root.querySelectorAll("script").length,
                  injectedImgCount: root.querySelectorAll("img").length,
                };
            """,
        )

        self.assertEqual(data["initParams"]["appInfo"]["name"], "entropy-swarm-shortlist")
        self.assertEqual(data["initParams"]["appInfo"]["version"], "0.2.0")
        self.assertEqual(data["initParams"]["protocolVersion"], "2026-01-26")
        self.assertTrue(data["hasInitialized"])
        self.assertEqual(data["pingRes"], {})
        self.assertEqual(data["teardownRes"], {})
        self.assertTrue(any(h > 100 for h in data["sizeEvents"]))

        # Favorite ("twin") must be reordered FIRST with single "Best fit" badge
        self.assertEqual(data["rowIds"], ["twin", "replay", "change"])
        self.assertEqual(data["favPills"], ["Best fit", None, None])
        self.assertEqual(len(data["summaries"]), 3)
        self.assertTrue(data["summariesAboveDetail"])
        self.assertEqual(data["detailMode"], "single")
        self.assertEqual(data["detailActiveId"], "twin")

        # XSS safety & exact textContent rendering
        self.assertIsNone(data["xssFlag"])
        self.assertEqual(data["injectedScriptCount"], 0)
        self.assertEqual(data["injectedImgCount"], 0)
        self.assertEqual(data["goalText"], payload["goal"])
        self.assertEqual(data["detailTitle"], payload["ideas"][1]["title"])
        self.assertEqual(data["summaries"][0], payload["ideas"][1]["summary"])
        self.assertEqual(data["howText"], payload["ideas"][1]["how"])
        self.assertEqual(data["fitText"], payload["ideas"][1]["fit"])
        self.assertEqual(data["tradeoffText"], payload["ideas"][1]["tradeoff"])

    def test_switching_collapse_accessibility_escape_and_updated_indicator(self) -> None:
        payload = json.loads(json.dumps(SAMPLE_SHORTLIST))
        payload["snapshotId"] = "s2"
        payload["parentId"] = "s1"
        payload["changedId"] = "change"

        data = self.harness.run_scenario(
            payload=payload,
            scenario_js="""
                const getRowExpanded = () =>
                  Object.fromEntries(
                    Array.from(ctx.doc.querySelectorAll('[data-action="select-idea"]'))
                      .map((b) => [b.getAttribute("data-idea-id"), b.getAttribute("aria-expanded")])
                  );

                const updatedPills = Array.from(ctx.doc.querySelectorAll(".idea-row")).map((r) => ({
                  id: r.getAttribute("data-idea-id"),
                  updated: r.querySelector('[data-role="updated-pill"]')?.textContent || null,
                }));
                const snapshotTag = ctx.doc.querySelector('[data-role="snapshot-tag"]')?.textContent || null;
                const initialExpanded = getRowExpanded();

                // Switch to "replay"
                ctx.doc.querySelector('[data-action="select-idea"][data-idea-id="replay"]').click();
                await ctx.waitFrames(2);
                const afterSwitchActive = ctx.doc.getElementById("detail-panel").getAttribute("data-active-id");
                const afterSwitchExpanded = getRowExpanded();

                // Click active row to collapse
                ctx.doc.querySelector('[data-action="select-idea"][data-idea-id="replay"]').click();
                await ctx.waitFrames(2);
                const collapsedMode = ctx.doc.getElementById("detail-panel").getAttribute("data-mode");
                const collapsedRowStates = getRowExpanded();
                const expandBtn = ctx.doc.querySelector('[data-action="toggle-collapse"]');
                const expandBtnAria = expandBtn.getAttribute("aria-expanded");

                // Re-expand via Expand button
                expandBtn.click();
                await ctx.waitFrames(2);
                const reexpandedMode = ctx.doc.getElementById("detail-panel").getAttribute("data-mode");
                const collapseBtnAria = ctx.doc.querySelector('[data-action="toggle-collapse"]').getAttribute("aria-expanded");

                // Switch to "change", open Refine form, press Escape to cancel Refine
                ctx.doc.querySelector('[data-action="select-idea"][data-idea-id="change"]').click();
                await ctx.waitFrames(2);
                ctx.doc.querySelector('[data-action="refine"]').click();
                await ctx.waitFrames(2);
                const refineOpenBeforeEsc = Boolean(ctx.doc.querySelector('[data-role="refine-form"]'));
                ctx.pressKey(ctx.doc, "Escape");
                await ctx.waitFrames(2);
                const refineOpenAfterEsc = Boolean(ctx.doc.querySelector('[data-role="refine-form"]'));

                // Enter Compare mode (twin + replay), open Combine form, Escape cancels Combine first, second Escape exits Compare back to "change"
                ctx.doc.querySelector('[data-action="toggle-compare"][data-idea-id="twin"]').click();
                ctx.doc.querySelector('[data-action="toggle-compare"][data-idea-id="replay"]').click();
                await ctx.waitFrames(2);
                ctx.doc.querySelector('[data-action="combine"]').click();
                await ctx.waitFrames(2);
                const combineOpenBeforeEsc = Boolean(ctx.doc.querySelector('[data-role="combine-form"]'));

                ctx.pressKey(ctx.doc, "Escape");
                await ctx.waitFrames(2);
                const combineOpenAfterFirstEsc = Boolean(ctx.doc.querySelector('[data-role="combine-form"]'));
                const modeAfterFirstEsc = ctx.doc.getElementById("detail-panel").getAttribute("data-mode");

                ctx.pressKey(ctx.doc, "Escape");
                await ctx.waitFrames(2);
                const modeAfterSecondEsc = ctx.doc.getElementById("detail-panel").getAttribute("data-mode");
                const activeAfterSecondEsc = ctx.doc.getElementById("detail-panel").getAttribute("data-active-id");

                // Verify interactive controls are real <button> elements (keyboard accessible)
                const interactiveTags = Array.from(ctx.doc.querySelectorAll("[data-action]")).map((n) => n.tagName);

                return {
                  updatedPills,
                  snapshotTag,
                  initialExpanded,
                  afterSwitchActive,
                  afterSwitchExpanded,
                  collapsedMode,
                  collapsedRowStates,
                  expandBtnAria,
                  reexpandedMode,
                  collapseBtnAria,
                  refineOpenBeforeEsc,
                  refineOpenAfterEsc,
                  combineOpenBeforeEsc,
                  combineOpenAfterFirstEsc,
                  modeAfterFirstEsc,
                  modeAfterSecondEsc,
                  activeAfterSecondEsc,
                  allButtons: interactiveTags.every((t) => t === "BUTTON"),
                };
            """,
        )

        self.assertEqual(data["snapshotTag"], "Refined snapshot")
        self.assertEqual(
            data["updatedPills"],
            [
                {"id": "twin", "updated": None},
                {"id": "replay", "updated": None},
                {"id": "change", "updated": "Updated"},
            ],
        )
        self.assertEqual(data["initialExpanded"], {"twin": "true", "replay": "false", "change": "false"})
        self.assertEqual(data["afterSwitchActive"], "replay")
        self.assertEqual(data["afterSwitchExpanded"], {"twin": "false", "replay": "true", "change": "false"})
        self.assertEqual(data["collapsedMode"], "collapsed")
        self.assertEqual(data["collapsedRowStates"], {"twin": "false", "replay": "false", "change": "false"})
        self.assertEqual(data["expandBtnAria"], "false")
        self.assertEqual(data["reexpandedMode"], "single")
        self.assertEqual(data["collapseBtnAria"], "true")

        self.assertTrue(data["refineOpenBeforeEsc"])
        self.assertFalse(data["refineOpenAfterEsc"])
        self.assertTrue(data["combineOpenBeforeEsc"])
        self.assertFalse(data["combineOpenAfterFirstEsc"])
        self.assertEqual(data["modeAfterFirstEsc"], "compare")
        self.assertEqual(data["modeAfterSecondEsc"], "single")
        self.assertEqual(data["activeAfterSecondEsc"], "change")
        self.assertTrue(data["allButtons"])

    def test_live_light_and_dark_theme_updates(self) -> None:
        data = self.harness.run_scenario(
            payload=SAMPLE_SHORTLIST,
            host_context=LIGHT_HOST_CONTEXT,
            scenario_js=f"""
                const readColors = () => {{
                  const cs = ctx.win.getComputedStyle(ctx.doc.body);
                  return {{
                    themeAttr: ctx.doc.documentElement.getAttribute("data-theme"),
                    bg: cs.backgroundColor,
                    color: cs.color,
                  }};
                }};

                const initialLight = readColors();

                // Live dark theme update with host CSS vars
                ctx.sendHostContext({_js_json(DARK_HOST_CONTEXT)});
                await ctx.waitFrames(3);
                const liveDarkVars = readColors();

                // Theme-only light switch (must clear stale inline dark vars)
                ctx.sendHostContext({{ theme: "light" }});
                await ctx.waitFrames(3);
                const liveLightFallback = readColors();

                // Theme-only dark switch (must apply dark fallback tokens)
                ctx.sendHostContext({{ theme: "dark" }});
                await ctx.waitFrames(3);
                const liveDarkFallback = readColors();

                return {{ initialLight, liveDarkVars, liveLightFallback, liveDarkFallback }};
            """,
        )

        self.assertEqual(data["initialLight"]["themeAttr"], "light")
        self.assertEqual(data["initialLight"]["bg"], "rgb(255, 255, 255)")
        self.assertEqual(data["initialLight"]["color"], "rgb(24, 24, 27)")

        self.assertEqual(data["liveDarkVars"]["themeAttr"], "dark")
        self.assertEqual(data["liveDarkVars"]["bg"], "rgb(17, 19, 24)")
        self.assertEqual(data["liveDarkVars"]["color"], "rgb(241, 245, 249)")

        self.assertEqual(data["liveLightFallback"]["themeAttr"], "light")
        self.assertEqual(data["liveLightFallback"]["bg"], "rgb(255, 255, 255)")
        self.assertEqual(data["liveLightFallback"]["color"], "rgb(24, 24, 27)")

        self.assertEqual(data["liveDarkFallback"]["themeAttr"], "dark")
        self.assertEqual(data["liveDarkFallback"]["bg"], "rgb(20, 20, 22)")
        self.assertEqual(data["liveDarkFallback"]["color"], "rgb(244, 244, 245)")

    def test_compare_mode_wide_and_narrow_layouts_and_exit(self) -> None:
        compare_js = """
            // Focus "replay" first so we verify exiting Compare restores "replay"
            ctx.doc.querySelector('[data-action="select-idea"][data-idea-id="replay"]').click();
            await ctx.waitFrames(2);

            // Toggle first compare item -> hint strip appears
            ctx.doc.querySelector('[data-action="toggle-compare"][data-idea-id="twin"]').click();
            await ctx.waitFrames(2);
            const hintVisible = Boolean(ctx.doc.querySelector('[data-role="compare-hint"]'));

            // Toggle second compare item -> Compare mode opens
            ctx.doc.querySelector('[data-action="toggle-compare"][data-idea-id="change"]').click();
            await ctx.waitFrames(3);

            const panel = ctx.doc.getElementById("detail-panel");
            const mode = panel.getAttribute("data-mode");
            const colHeadersDisplay = ctx.win.getComputedStyle(
              panel.querySelector(".compare-col-headers")
            ).display;
            const groups = Array.from(panel.querySelectorAll(".compare-group")).map((g) => {
              const cells = Array.from(g.querySelectorAll(".compare-cell"));
              const r0 = cells[0].getBoundingClientRect();
              const r1 = cells[1].getBoundingClientRect();
              const labelDisplay = ctx.win.getComputedStyle(
                cells[0].querySelector(".compare-cell-idea")
              ).display;
              return {
                criterion: g.getAttribute("data-criterion"),
                ids: cells.map((c) => c.getAttribute("data-idea-id")),
                r0: { left: r0.left, right: r0.right, top: r0.top, bottom: r0.bottom, width: r0.width },
                r1: { left: r1.left, right: r1.right, top: r1.top, bottom: r1.bottom, width: r1.width },
                labelDisplay,
              };
            });
            const scrollWidth = ctx.doc.documentElement.scrollWidth;
            const clientWidth = ctx.doc.documentElement.clientWidth;

            // Exit compare via button
            ctx.doc.querySelector('[data-action="exit-compare"]').click();
            await ctx.waitFrames(2);
            const afterExitMode = ctx.doc.getElementById("detail-panel").getAttribute("data-mode");
            const afterExitActiveId = ctx.doc.getElementById("detail-panel").getAttribute("data-active-id");

            return {
              hintVisible,
              mode,
              colHeadersDisplay,
              groups,
              scrollWidth,
              clientWidth,
              afterExitMode,
              afterExitActiveId,
            };
        """

        wide = self.harness.run_scenario(
            payload=SAMPLE_SHORTLIST,
            scenario_js=compare_js,
            width=900,
            height=900,
        )
        self.assertTrue(wide["hintVisible"])
        self.assertEqual(wide["mode"], "compare")
        self.assertNotEqual(wide["colHeadersDisplay"], "none")
        self.assertEqual([g["criterion"] for g in wide["groups"]], ["how", "fit", "tradeoff"])
        for g in wide["groups"]:
            self.assertEqual(g["ids"], ["twin", "change"])
            # 2-column horizontal alignment: second column starts to the right of first, same top row
            self.assertGreater(g["r1"]["left"], g["r0"]["right"] - 2)
            self.assertLessEqual(abs(g["r0"]["top"] - g["r1"]["top"]), 4)
            self.assertEqual(g["labelDisplay"], "none")
        self.assertLessEqual(wide["scrollWidth"], wide["clientWidth"] + 2)
        self.assertEqual(wide["afterExitMode"], "single")
        self.assertEqual(wide["afterExitActiveId"], "replay")

        narrow = self.harness.run_scenario(
            payload=SAMPLE_SHORTLIST,
            scenario_js=compare_js,
            width=420,
            height=1360,
            frame_width=400,
        )
        self.assertEqual(narrow["mode"], "compare")
        self.assertEqual(narrow["colHeadersDisplay"], "none")
        self.assertEqual([g["criterion"] for g in narrow["groups"]], ["how", "fit", "tradeoff"])
        for g in narrow["groups"]:
            self.assertEqual(g["ids"], ["twin", "change"])
            # Stacked by criterion: second idea is vertically below the first within each criterion
            self.assertGreaterEqual(g["r1"]["top"], g["r0"]["bottom"] - 2)
            self.assertLessEqual(abs(g["r0"]["left"] - g["r1"]["left"]), 4)
            self.assertNotEqual(g["labelDisplay"], "none")
        self.assertLessEqual(narrow["scrollWidth"], narrow["clientWidth"] + 2)
        self.assertEqual(narrow["afterExitMode"], "single")
        self.assertEqual(narrow["afterExitActiveId"], "replay")

    def test_combine_requires_explicit_slot_and_emits_exact_payload(self) -> None:
        data = self.harness.run_scenario(
            payload=SAMPLE_SHORTLIST,
            scenario_js="""
                // Compare "twin" and "replay"
                ctx.doc.querySelector('[data-action="toggle-compare"][data-idea-id="twin"]').click();
                ctx.doc.querySelector('[data-action="toggle-compare"][data-idea-id="replay"]').click();
                await ctx.waitFrames(2);

                ctx.doc.querySelector('[data-action="combine"]').click();
                await ctx.waitFrames(2);

                const form = ctx.doc.querySelector('[data-role="combine-form"]');
                const slotLabels = Array.from(form.querySelectorAll(".slot-option-title")).map((n) => n.textContent);
                const radios = Array.from(form.querySelectorAll('input[type="radio"][name="combine-replace"]'));
                const anyPrechecked = radios.some((r) => r.checked);
                const confirmBtn = form.querySelector('[data-action="combine-confirm"]');
                const disabledBeforeSelect = confirmBtn.disabled;

                // Attempt submit before picking slot -> should not emit ui/message
                confirmBtn.click();
                await ctx.waitFrames(2);
                const msgsBeforeSelect = ctx.sentMessages.length;

                // Explicitly select 3rd slot ("change": Trace the change)
                const changeRadio = form.querySelector('input[type="radio"][value="change"]');
                changeRadio.click();
                await ctx.waitFrames(2);
                const disabledAfterSelect = confirmBtn.disabled;

                const instrInput = form.querySelector("#combine-instructions-input");
                ctx.setInputValue(instrInput, "  Keep zero production overhead  ");
                confirmBtn.click();
                await ctx.sleep(60);

                return {
                  slotLabels,
                  anyPrechecked,
                  disabledBeforeSelect,
                  msgsBeforeSelect,
                  disabledAfterSelect,
                  sentMessages: ctx.sentMessages,
                };
            """,
        )

        self.assertEqual(
            data["slotLabels"],
            [
                "1. Find its fast twin",
                "2. Replay in staging",
                "3. Trace the change",
            ],
        )
        self.assertFalse(data["anyPrechecked"])
        self.assertTrue(data["disabledBeforeSelect"])
        self.assertEqual(data["msgsBeforeSelect"], 0)
        self.assertFalse(data["disabledAfterSelect"])
        self.assertEqual(len(data["sentMessages"]), 1)
        self.assertEqual(data["sentMessages"][0]["role"], "user")
        self.assertEqual(
            data["sentMessages"][0]["text"],
            "\n".join(
                [
                    "Entropy Swarm follow-up:",
                    "- Action: combine",
                    "- Snapshot: s1",
                    "- Sources: twin, replay",
                    "- Replace: change",
                    "- Instructions: Keep zero production overhead",
                ]
            ),
        )

    def test_refine_challenge_surprise_double_send_error_and_capability_fallback(self) -> None:
        # 1. Refine, Challenge, Surprise me exact payloads
        actions = self.harness.run_scenario(
            payload=SAMPLE_SHORTLIST,
            scenario_js="""
                // Refine favorite ("twin")
                ctx.doc.querySelector('[data-action="refine"]').click();
                await ctx.waitFrames(2);
                const sendBtn = ctx.doc.querySelector('[data-action="refine-submit"]');
                const disabledEmpty = sendBtn.disabled;
                const input = ctx.doc.querySelector("#refine-instructions-input");
                ctx.setInputValue(input, "   ");
                const disabledWhitespace = sendBtn.disabled;
                ctx.setInputValue(input, "  Focus on p99 tail latency  ");
                const disabledFilled = sendBtn.disabled;
                sendBtn.click();
                await ctx.sleep(50);

                // Challenge favorite ("twin")
                ctx.doc.querySelector('[data-action="challenge"]').click();
                await ctx.sleep(50);

                // Switch to "change" and trigger Surprise me
                ctx.doc.querySelector('[data-action="select-idea"][data-idea-id="change"]').click();
                await ctx.waitFrames(2);
                ctx.doc.querySelector('[data-action="surprise"]').click();
                await ctx.sleep(50);

                return {
                  disabledEmpty,
                  disabledWhitespace,
                  disabledFilled,
                  texts: ctx.sentMessages.map((m) => m.text),
                };
            """,
        )
        self.assertTrue(actions["disabledEmpty"])
        self.assertTrue(actions["disabledWhitespace"])
        self.assertFalse(actions["disabledFilled"])
        self.assertEqual(
            actions["texts"],
            [
                "\n".join(
                    [
                        "Entropy Swarm follow-up:",
                        "- Action: refine",
                        "- Snapshot: s1",
                        "- Target: twin",
                        "- Instructions: Focus on p99 tail latency",
                    ]
                ),
                "\n".join(
                    [
                        "Entropy Swarm follow-up:",
                        "- Action: challenge",
                        "- Snapshot: s1",
                        "- Target: twin",
                    ]
                ),
                "\n".join(
                    [
                        "Entropy Swarm follow-up:",
                        "- Action: surprise",
                        "- Snapshot: s1",
                        "- Target: change",
                    ]
                ),
            ],
        )

        # 2. Double-send prevention while request is pending
        pending = self.harness.run_scenario(
            payload=SAMPLE_SHORTLIST,
            message_delay_ms=400,
            scenario_js="""
                ctx.doc.querySelector('[data-action="challenge"]').click();
                await ctx.waitFrames(2);
                const refineDisabled = ctx.doc.querySelector('[data-action="refine"]').disabled;
                const challengeDisabled = ctx.doc.querySelector('[data-action="challenge"]').disabled;
                const surpriseDisabled = ctx.doc.querySelector('[data-action="surprise"]').disabled;

                // Attempt rapid duplicate clicks while in flight
                ctx.doc.querySelector('[data-action="challenge"]').click();
                ctx.doc.querySelector('[data-action="surprise"]').click();
                await ctx.sleep(500);
                await ctx.waitFrames(2);

                const challengeEnabledAfter = !ctx.doc.querySelector('[data-action="challenge"]').disabled;
                return {
                  refineDisabled,
                  challengeDisabled,
                  surpriseDisabled,
                  challengeEnabledAfter,
                  sentCount: ctx.sentMessages.length,
                };
            """,
        )
        self.assertTrue(pending["refineDisabled"])
        self.assertTrue(pending["challengeDisabled"])
        self.assertTrue(pending["surpriseDisabled"])
        self.assertTrue(pending["challengeEnabledAfter"])
        self.assertEqual(pending["sentCount"], 1)

        # 3. Error recovery when host returns isError: true
        err_recovery = self.harness.run_scenario(
            payload=SAMPLE_SHORTLIST,
            message_mode="is_error",
            scenario_js="""
                ctx.doc.querySelector('[data-action="challenge"]').click();
                await ctx.sleep(60);
                await ctx.waitFrames(2);

                const noticeText = ctx.doc.querySelector('[data-role="status-notice"]')?.textContent || "";
                const fallbackText = ctx.doc.querySelector('[data-role="fallback-pre"]')?.textContent || "";
                const challengeRestored = !ctx.doc.querySelector('[data-action="challenge"]').disabled;

                // Retry succeeds once host recovers
                ctx.setMessageMode("ok");
                ctx.doc.querySelector('[data-action="challenge"]').click();
                await ctx.sleep(60);
                await ctx.waitFrames(2);
                const fallbackAfterRetry = ctx.doc.querySelector('[data-role="fallback-pre"]');
                const noticeAfterRetry = ctx.doc.querySelector('[data-role="status-notice"]')?.textContent || "";

                return {
                  noticeText,
                  fallbackText,
                  challengeRestored,
                  fallbackClearedAfterRetry: fallbackAfterRetry === null,
                  noticeAfterRetry,
                  sentCount: ctx.sentMessages.length,
                };
            """,
        )
        self.assertIn("Host rejected message", err_recovery["noticeText"])
        self.assertEqual(
            err_recovery["fallbackText"],
            "Entropy Swarm follow-up:\n- Action: challenge\n- Snapshot: s1\n- Target: twin",
        )
        self.assertTrue(err_recovery["challengeRestored"])
        self.assertTrue(err_recovery["fallbackClearedAfterRetry"])
        self.assertIn("Sent Challenge", err_recovery["noticeAfterRetry"])
        self.assertEqual(err_recovery["sentCount"], 2)

        # 4. Fallback copyable box when hostCapabilities.message is absent
        no_cap = self.harness.run_scenario(
            payload=SAMPLE_SHORTLIST,
            host_capabilities={},
            scenario_js="""
                ctx.doc.querySelector('[data-action="surprise"]').click();
                await ctx.waitFrames(2);
                return {
                  sentCount: ctx.sentMessages.length,
                  noticeText: ctx.doc.querySelector('[data-role="status-notice"]')?.textContent || "",
                  fallbackText: ctx.doc.querySelector('[data-role="fallback-pre"]')?.textContent || "",
                  hasCopyBtn: Boolean(ctx.doc.querySelector('[data-action="copy-fallback"]')),
                  surpriseEnabled: !ctx.doc.querySelector('[data-action="surprise"]').disabled,
                };
            """,
        )
        self.assertEqual(no_cap["sentCount"], 0)
        self.assertIn("copy and paste", no_cap["noticeText"].lower())
        self.assertEqual(
            no_cap["fallbackText"],
            "Entropy Swarm follow-up:\n- Action: surprise\n- Snapshot: s1\n- Target: twin",
        )
        self.assertTrue(no_cap["hasCopyBtn"])
        self.assertTrue(no_cap["surpriseEnabled"])

    def test_copy_brief_local_formatting_and_clipboard_fallback(self) -> None:
        # 1. Clipboard write succeeds locally (zero ui/message calls)
        ok_data = self.harness.run_scenario(
            payload=SAMPLE_SHORTLIST,
            clipboard_mode="resolve",
            scenario_js="""
                ctx.doc.querySelector('[data-action="copy-brief"]').click();
                await ctx.sleep(50);
                await ctx.waitFrames(2);
                return {
                  sentCount: ctx.sentMessages.length,
                  clipboardWrites: ctx.clipboardWrites,
                  btnText: ctx.doc.querySelector('[data-action="copy-brief"]').textContent,
                  noticeText: ctx.doc.querySelector('[data-role="status-notice"]')?.textContent || "",
                };
            """,
        )
        self.assertEqual(ok_data["sentCount"], 0)
        self.assertEqual(len(ok_data["clipboardWrites"]), 1)
        brief = ok_data["clipboardWrites"][0]
        self.assertIn(f"Goal: {SAMPLE_SHORTLIST['goal']}", brief)
        self.assertIn("Title: Find its fast twin", brief)
        self.assertIn("Summary:\nCompare existing traces", brief)
        self.assertIn("How it works:\nPull an existing trace", brief)
        self.assertIn("Why it fits:\nUses telemetry you already collect", brief)
        self.assertIn("Main trade-off:\nDepends on having comparable fast traces", brief)
        self.assertIn("Suggested planning prompt:\n", brief)
        prompt_line = brief.split("Suggested planning prompt:\n", 1)[1].strip()
        self.assertTrue(prompt_line)
        self.assertFalse(prompt_line.startswith("/"))
        self.assertEqual(ok_data["btnText"], "Copied brief")

        # 2. Clipboard write fails -> selectable fallback <pre> revealed
        fail_data = self.harness.run_scenario(
            payload=SAMPLE_SHORTLIST,
            clipboard_mode="reject",
            scenario_js="""
                ctx.doc.querySelector('[data-action="copy-brief"]').click();
                await ctx.sleep(50);
                await ctx.waitFrames(2);
                const box = ctx.doc.querySelector('[data-role="brief-box"]');
                const pre = ctx.doc.querySelector('[data-role="brief-pre"]');
                const title = box ? box.querySelector(".copy-box-title").textContent : "";
                return {
                  sentCount: ctx.sentMessages.length,
                  hasBox: Boolean(box),
                  title,
                  preText: pre ? pre.textContent : "",
                };
            """,
        )
        self.assertEqual(fail_data["sentCount"], 0)
        self.assertTrue(fail_data["hasBox"])
        self.assertIn("Clipboard", fail_data["title"])
        self.assertEqual(fail_data["preText"], brief)

    def test_visual_screenshots_render_cleanly(self) -> None:
        export_dir = os.environ.get("ENTROPY_SWARM_UI_SCREENSHOT_DIR", "").strip()
        if export_dir:
            out_dir = Path(export_dir)
            self._render_all_screenshots(out_dir)
        else:
            with tempfile.TemporaryDirectory(prefix="shortlist-shots-") as tmpdir:
                self._render_all_screenshots(Path(tmpdir))

    def _render_all_screenshots(self, out_dir: Path) -> None:
        shots = [
            (
                "shortlist-light-default.png",
                dict(
                    payload=SAMPLE_SHORTLIST,
                    scenario_js="await ctx.waitForHeightSync(); return {};",
                    width=900,
                    height=780,
                    host_context=LIGHT_HOST_CONTEXT,
                    canvas_bg="#f1f3f5",
                    card_border="#d4d4d8",
                ),
            ),
            (
                "shortlist-dark-default.png",
                dict(
                    payload=SAMPLE_SHORTLIST,
                    scenario_js=f"""
                        ctx.sendHostContext({_js_json(DARK_HOST_CONTEXT)});
                        await ctx.sleep(300);
                        await ctx.waitForHeightSync();
                        await ctx.waitFrames(2);
                        return {{}};
                    """,
                    width=900,
                    height=780,
                    host_context=LIGHT_HOST_CONTEXT,
                    canvas_bg="#090b0f",
                    card_border="#262b36",
                ),
            ),
            (
                "shortlist-wide-compare-combine.png",
                dict(
                    payload=SAMPLE_SHORTLIST,
                    scenario_js="""
                        ctx.doc.querySelector('[data-action="toggle-compare"][data-idea-id="twin"]').click();
                        ctx.doc.querySelector('[data-action="toggle-compare"][data-idea-id="replay"]').click();
                        await ctx.waitFrames(2);
                        ctx.doc.querySelector('[data-action="combine"]').click();
                        await ctx.waitFrames(2);
                        ctx.doc.querySelector('input[type="radio"][value="change"]').click();
                        const instr = ctx.doc.querySelector("#combine-instructions-input");
                        ctx.setInputValue(instr, "Keep zero production overhead");
                        instr.blur();
                        await ctx.waitForHeightSync();
                        await ctx.waitFrames(2);
                        return {};
                    """,
                    width=900,
                    height=1120,
                    host_context=LIGHT_HOST_CONTEXT,
                    canvas_bg="#f1f3f5",
                    card_border="#d4d4d8",
                ),
            ),
            (
                "shortlist-narrow-compare.png",
                dict(
                    payload=SAMPLE_SHORTLIST,
                    scenario_js="""
                        ctx.doc.querySelector('[data-action="toggle-compare"][data-idea-id="twin"]').click();
                        ctx.doc.querySelector('[data-action="toggle-compare"][data-idea-id="change"]').click();
                        await ctx.waitForHeightSync(1500);
                        await ctx.sleep(200);
                        return {};
                    """,
                    width=420,
                    height=1300,
                    host_context=LIGHT_HOST_CONTEXT,
                    canvas_bg="#f1f3f5",
                    card_border="#d4d4d8",
                    frame_padding=10,
                    frame_width=398,
                ),
            ),
        ]

        for filename, kwargs in shots:
            dest = out_dir / filename
            self.harness.capture_screenshot(dest, **kwargs)
            self.assertTrue(dest.is_file(), f"Screenshot not created: {dest}")
            raw = dest.read_bytes()
            self.assertGreater(len(raw), 4096, f"Screenshot unexpectedly small: {dest}")
            self.assertTrue(raw.startswith(b"\x89PNG\r\n\x1a\n"), f"Invalid PNG header: {dest}")


if __name__ == "__main__":
    unittest.main()

from __future__ import annotations

import html
import http.server
import json
import os
import re
import subprocess
import sys
import tempfile
import threading
import unittest
from pathlib import Path
from typing import Any

REPO_ROOT = Path(__file__).resolve().parent.parent
PLUGIN_ROOT = REPO_ROOT / "plugins" / "entropy-swarm"
SERVER_SCRIPT = PLUGIN_ROOT / "mcp" / "server.py"
SELECTOR_APP_URI = "ui://entropy-swarm/model-selector.html"
CHROME_BIN = Path(os.environ.get("CHROME_BIN", "/usr/bin/google-chrome"))

OFFLINE_MCP_APP_CSP = (
    "default-src 'none'; "
    "script-src 'unsafe-inline'; "
    "style-src 'unsafe-inline'; "
    "img-src data: blob:; "
    "font-src data: blob:; "
    "media-src data: blob:;"
)

RICH_MODELS: dict[str, Any] = {
    "models": [
        "gemini-test-1-low",
        "gemini-test-1-medium",
        "gemini-test-1-high",
        "gemini-test-1-max",
        "gemini-test-2-medium",
        "gemini-test-2-high",
        "claude-test-1-medium",
        "claude-test-1-high",
        "claude-test-1-max",
        "claude-test-2-high",
        "gpt-test-1-low",
        "gpt-test-1-medium",
        "gpt-test-1-high",
        "gpt-test-1-xhigh",
        "gpt-test-2-high",
        "gpt-exhausted-high",
    ],
    "display_names": {
        "gemini-test-1-low": "Gemini Test 1 (Low)",
        "gemini-test-1-medium": "Gemini Test 1 (Medium)",
        "gemini-test-1-high": "Gemini Test 1 (High)",
        "gemini-test-1-max": "Gemini Test 1 (Max)",
        "gemini-test-2-medium": "Gemini Test 2 (Medium)",
        "gemini-test-2-high": "Gemini Test 2 (High)",
        "claude-test-1-medium": "Claude Test 1 (Medium)",
        "claude-test-1-high": "Claude Test 1 (High)",
        "claude-test-1-max": "Claude Test 1 (Max)",
        "claude-test-2-high": "Claude Test 2 (High)",
        "gpt-test-1-low": "GPT Test 1 (Low)",
        "gpt-test-1-medium": "GPT Test 1 (Medium)",
        "gpt-test-1-high": "GPT Test 1 (High)",
        "gpt-test-1-xhigh": "GPT Test 1 (XHigh)",
        "gpt-test-2-high": "GPT Test 2 (High)",
        "gpt-exhausted-high": "GPT Exhausted (High)",
    },
    "quotas": {
        "gemini-test-1-low": {"quota_remaining": "95%"},
        "gemini-test-1-medium": {"quota_remaining": "95%"},
        "gemini-test-1-high": {"quota_remaining": "95%"},
        "gemini-test-1-max": {"quota_remaining": "95%"},
        "gemini-test-2-medium": {"quota_remaining": "88%"},
        "gemini-test-2-high": {"quota_remaining": "88%"},
        "claude-test-1-medium": {"quota_remaining": "82%"},
        "claude-test-1-high": {"quota_remaining": "82%"},
        "claude-test-1-max": {"quota_remaining": "82%"},
        "claude-test-2-high": {"quota_remaining": "70%"},
        "gpt-test-1-low": {"quota_remaining": "76%"},
        "gpt-test-1-medium": {"quota_remaining": "76%"},
        "gpt-test-1-high": {"quota_remaining": "76%"},
        "gpt-test-1-xhigh": {"quota_remaining": "76%"},
        "gpt-test-2-high": {"quota_remaining": "60%"},
        "gpt-exhausted-high": {"quota_remaining": "0%"},
    },
}

SINGLE_MODEL_CATALOG: dict[str, Any] = {
    "models": [
        "gemini-solo-medium",
        "gemini-solo-high",
    ],
    "display_names": {
        "gemini-solo-medium": "Gemini Solo (Medium)",
        "gemini-solo-high": "Gemini Solo (High)",
    },
    "quotas": {
        "gemini-solo-medium": {"quota_remaining": "90%"},
        "gemini-solo-high": {"quota_remaining": "90%"},
    },
}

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
            "--color-ring-info": "#0b57d0",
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
            "--color-ring-info": "#a8c7fa",
        }
    },
}


def _js_json(obj: Any) -> str:
    return json.dumps(obj).replace("</", "<\\/")


def _call_server(
    requests: list[dict[str, Any]],
    *,
    last_selection: dict[str, Any] | None = None,
) -> dict[Any, dict[str, Any]]:
    stdin_payload = "\n".join(json.dumps(req) for req in requests) + "\n"
    with tempfile.TemporaryDirectory(prefix="selector-ui-srv-") as data_dir:
        if last_selection is not None:
            (Path(data_dir) / "last_selection.json").write_text(
                json.dumps(last_selection),
                encoding="utf-8",
            )
        env = os.environ.copy()
        env.pop("ENTROPY_SWARM_SELECTOR_HTML", None)
        env.pop("ENTROPY_SWARM_SHORTLIST_HTML", None)
        proc = subprocess.run(
            [sys.executable, str(SERVER_SCRIPT), "--data-dir", data_dir],
            input=stdin_payload,
            capture_output=True,
            text=True,
            env=env,
            timeout=15,
            check=False,
        )
    if proc.returncode != 0:
        raise AssertionError(f"server.py failed (rc={proc.returncode}): {proc.stderr[:600]}")
    lines = [line for line in proc.stdout.splitlines() if line.strip()]
    return {msg["id"]: msg for msg in (json.loads(line) for line in lines)}


def fetch_selector_bundle(
    *,
    topic: str = "Rethinking developer onboarding for a distributed database",
    models: dict[str, Any] | None = None,
    level: str | None = "quick",
    workers: int | None = None,
    effort: str | None = None,
    seed: str | None = None,
    taboo: list[str] | None = None,
    last_selection: dict[str, Any] | None = None,
) -> tuple[str, dict[str, Any]]:
    if models is None:
        models = RICH_MODELS
    tool_args: dict[str, Any] = {
        "topic": topic,
        "models_json": json.dumps(models),
    }
    if effort is not None:
        tool_args["effort"] = effort
    if level is not None:
        tool_args["level"] = level
    if workers is not None:
        tool_args["workers"] = workers
    if seed is not None:
        tool_args["seed"] = seed
    if taboo is not None:
        tool_args["taboo"] = taboo

    responses = _call_server(
        [
            {
                "jsonrpc": "2.0",
                "id": 1,
                "method": "initialize",
                "params": {"protocolVersion": "2025-11-25", "capabilities": {}, "clientInfo": {"name": "test"}},
            },
            {"jsonrpc": "2.0", "method": "notifications/initialized"},
            {"jsonrpc": "2.0", "id": 2, "method": "resources/read", "params": {"uri": SELECTOR_APP_URI}},
            {
                "jsonrpc": "2.0",
                "id": 3,
                "method": "tools/call",
                "params": {"name": "open_model_selector", "arguments": tool_args},
            },
        ],
        last_selection=last_selection,
    )
    app_html = responses[2]["result"]["contents"][0]["text"]
    structured = responses[3]["result"]["structuredContent"]
    return app_html, structured


def _inject_offline_csp(app_html: str) -> str:
    csp_meta = f'<meta http-equiv="Content-Security-Policy" content="{OFFLINE_MCP_APP_CSP}">'
    if "<head>" in app_html:
        return app_html.replace("<head>", f"<head>\n{csp_meta}", 1)
    return csp_meta + app_html


def _build_host_html(
    selector_html: str,
    *,
    payload: dict[str, Any],
    scenario_js: str,
    host_capabilities: dict[str, Any] | None = None,
    host_context: dict[str, Any] | None = None,
    message_mode: str = "ok",
    save_tool_mode: str = "ok",
    clipboard_mode: str = "resolve",
    enforce_csp: bool = True,
    screenshot_mode: bool = False,
    canvas_bg: str = "#f1f3f5",
    card_border: str = "#d4d4d8",
    frame_padding: int = 16,
    frame_width: int | None = None,
) -> str:
    if host_capabilities is None:
        host_capabilities = {"message": True, "serverTools": True}
    if host_context is None:
        host_context = LIGHT_HOST_CONTEXT

    framed_html = _inject_offline_csp(selector_html) if enforce_csp else selector_html
    escaped_srcdoc = html.escape(framed_html, quote=True)
    config = {
        "payload": payload,
        "hostCapabilities": host_capabilities,
        "hostContext": host_context,
        "messageMode": message_mode,
        "saveToolMode": save_tool_mode,
        "clipboardMode": clipboard_mode,
    }

    result_tag = (
        '<pre id="test-result" style="display:none"></pre>'
        if screenshot_mode
        else '<pre id="test-result"></pre>'
    )
    width_css = f"{frame_width}px" if frame_width is not None else "100%"
    frame_style = (
        f"width:{width_css};height:760px;border:1px solid {card_border};border-radius:12px;"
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
<title>Mock SEP-1865 MCP Host — Model Selector</title>
<script>
(() => {{
  "use strict";
  const CFG = {_js_json(config)};
  const rpcLog = [];
  const sentMessages = [];
  const toolCalls = [];
  const sizeEvents = [];
  const hostPending = new Map();
  const clipboardWrites = [];
  const consoleErrors = [];
  const pageErrors = [];
  const cspViolations = [];
  let nextHostId = 1000;
  let scenarioStarted = false;
  let dynamicMessageMode = CFG.messageMode;
  let dynamicSaveToolMode = CFG.saveToolMode;
  let instrumented = false;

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

  function nextRaf(targetWin, maxMs) {{
    const w = targetWin || (getFrame() && getFrame().contentWindow) || window;
    const timeout = typeof maxMs === "number" ? maxMs : 80;
    return new Promise((resolve) => {{
      let done = false;
      const finish = () => {{ if (!done) {{ done = true; resolve(); }} }};
      if (w && typeof w.requestAnimationFrame === "function") {{
        w.requestAnimationFrame(finish);
      }}
      setTimeout(finish, timeout);
    }});
  }}

  function waitFrames(n) {{
    return sleep((n || 2) * 30);
  }}

  function instrumentFrame(win, doc) {{
    if (instrumented || !win) return;
    instrumented = true;
    const origError = win.console && win.console.error ? win.console.error.bind(win.console) : null;
    if (win.console) {{
      win.console.error = (...args) => {{
        consoleErrors.push(args.map((a) => String(a)).join(" "));
        if (origError) origError(...args);
      }};
    }}
    win.addEventListener("error", (ev) => {{
      pageErrors.push(String(ev.message || ev.error || "window error"));
    }});
    win.addEventListener("unhandledrejection", (ev) => {{
      pageErrors.push("unhandledrejection: " + String(ev.reason));
    }});
    if (doc) {{
      doc.addEventListener("securitypolicyviolation", (ev) => {{
        cspViolations.push({{
          violatedDirective: ev.violatedDirective,
          blockedURI: ev.blockedURI,
        }});
      }});
    }}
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
      const f = getFrame();
      instrumentFrame(f.contentWindow, f.contentDocument);
      patchClipboard(f.contentWindow);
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
        setTimeout(runScenario, 80);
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

    if (msg.method === "tools/call") {{
      toolCalls.push(msg.params);
      if (dynamicSaveToolMode === "rpc_error") {{
        postToApp({{
          jsonrpc: "2.0",
          id: msg.id,
          error: {{ code: -32000, message: "save_selection failed" }},
        }});
      }} else {{
        postToApp({{
          jsonrpc: "2.0",
          id: msg.id,
          result: {{
            content: [{{ type: "text", text: JSON.stringify({{ saved: true }}) }}],
            structuredContent: {{ saved: true }},
          }},
        }});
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
      if (dynamicMessageMode === "is_error") {{
        postToApp({{
          jsonrpc: "2.0",
          id: msg.id,
          result: {{ isError: true, error: "Host rejected message" }},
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
      return;
    }}
  }});

  async function runScenario() {{
    const frame = getFrame();
    const doc = frame.contentDocument;
    const win = frame.contentWindow;
    instrumentFrame(win, doc);

    const ctx = {{
      frame,
      doc,
      win,
      rpcLog,
      sentMessages,
      toolCalls,
      sizeEvents,
      clipboardWrites,
      consoleErrors,
      pageErrors,
      cspViolations,
      sleep,
      nextRaf,
      waitFrames,
      postToApp,
      sendHostRequest,
      setMessageMode(mode) {{ dynamicMessageMode = mode; }},
      setSaveToolMode(mode) {{ dynamicSaveToolMode = mode; }},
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
      getExternalResources() {{
        const entries = win.performance && win.performance.getEntriesByType
          ? win.performance.getEntriesByType("resource")
          : [];
        return entries
          .map((e) => e.name)
          .filter((name) => /^https?:\\/\\//i.test(name) && !/^https?:\\/\\/127\\.0\\.0\\.1[:\\/]/i.test(name));
      }},
      async waitForHeightSync(timeoutMs) {{
        const limit = timeoutMs || 2500;
        let waited = 0;
        while (waited < limit) {{
          const root = doc.getElementById("root");
          const expected = root ? Math.ceil(root.getBoundingClientRect().height) : 0;
          const current = parseInt(frame.style.height || "0", 10);
          if (expected > 200 && Math.abs(expected - current) <= 2) {{
            return expected;
          }}
          await nextRaf(win);
          await sleep(25);
          waited += 40;
        }}
        return parseInt(frame.style.height || "0", 10);
      }},
    }};

    try {{
      await waitFrames(4);
      const data = await (async () => {{
        {scenario_js}
      }})();
      await waitFrames(2);
      finish({{
        ok: true,
        data,
        consoleErrors,
        pageErrors,
        cspViolations,
        externalResources: ctx.getExternalResources(),
      }});
    }} catch (err) {{
      finish({{
        ok: false,
        error: String(err && err.stack ? err.stack : err),
        consoleErrors,
        pageErrors,
        cspViolations,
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


class HeadlessSelectorHarness:
    """Runs the exact HTML served by server.py inside headless Chrome via a mock SEP-1865 MCP host."""

    def run_scenario(
        self,
        *,
        selector_html: str,
        payload: dict[str, Any],
        scenario_js: str,
        width: int = 920,
        height: int = 960,
        virtual_time_budget_ms: int = 5000,
        host_capabilities: dict[str, Any] | None = None,
        host_context: dict[str, Any] | None = None,
        message_mode: str = "ok",
        save_tool_mode: str = "ok",
        clipboard_mode: str = "resolve",
        frame_width: int | None = None,
        reduced_motion: bool = False,
        assert_clean: bool = True,
        timeout_s: float = 60.0,
    ) -> dict[str, Any]:
        host_html = _build_host_html(
            selector_html,
            payload=payload,
            scenario_js=scenario_js,
            host_capabilities=host_capabilities,
            host_context=host_context,
            message_mode=message_mode,
            save_tool_mode=save_tool_mode,
            clipboard_mode=clipboard_mode,
            screenshot_mode=False,
            frame_width=frame_width,
        )
        with _SinglePageServer(host_html) as srv, tempfile.TemporaryDirectory(
            prefix="selector-chrome-dom-"
        ) as tmpdir:
            profile_dir = Path(tmpdir) / "profile"
            cmd = [
                str(CHROME_BIN),
                "--headless",
                f"--user-data-dir={profile_dir}",
                f"--window-size={width},{height}",
                "--dump-dom",
                f"--virtual-time-budget={virtual_time_budget_ms}",
            ]
            if reduced_motion:
                cmd.append("--force-prefers-reduced-motion")
            cmd.append(srv.url)

            proc = subprocess.run(
                cmd,
                capture_output=True,
                text=True,
                timeout=timeout_s,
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
                raise AssertionError(
                    f"Browser scenario failed: {parsed.get('error')} "
                    f"(consoleErrors={parsed.get('consoleErrors')}, "
                    f"pageErrors={parsed.get('pageErrors')}, "
                    f"cspViolations={parsed.get('cspViolations')})"
                )
            if assert_clean:
                if parsed.get("consoleErrors"):
                    raise AssertionError(f"Unexpected console.error: {parsed['consoleErrors']}")
                if parsed.get("pageErrors"):
                    raise AssertionError(f"Unexpected page errors: {parsed['pageErrors']}")
                if parsed.get("cspViolations"):
                    raise AssertionError(f"Unexpected CSP violations: {parsed['cspViolations']}")
                if parsed.get("externalResources"):
                    raise AssertionError(f"Unexpected external network requests: {parsed['externalResources']}")
            return parsed["data"]


class TestSelectorUI(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        if not CHROME_BIN.is_file():
            raise unittest.SkipTest(f"Chrome binary not found at {CHROME_BIN}")
        cls.harness = HeadlessSelectorHarness()
        cls.selector_html, cls.default_payload = fetch_selector_bundle(level=None)

    def test_server_contract_mode_selections_explicit_workers_and_offline_html(self) -> None:
        # Served HTML checks: small, self-contained, zero external URLs
        self.assertLess(len(self.selector_html.encode("utf-8")), 150 * 1024)
        self.assertNotRegex(self.selector_html, r'<link[^>]+href=["\']https?://')
        self.assertNotRegex(self.selector_html, r'<script[^>]+src=["\']https?://')
        self.assertNotRegex(self.selector_html, r'import\s+[^;]+\s+from\s+["\']\./')

        # Default level when omitted is "quick"
        self.assertEqual(self.default_payload["level"], "quick")
        self.assertEqual(self.default_payload["workers"], 3)

        # modeSelections: 3 / 3 / 5 seats, exhausted excluded
        ms = self.default_payload["modeSelections"]
        self.assertEqual(set(ms.keys()), {"quick", "high", "max"})
        self.assertEqual(len(ms["quick"]["ideators"]), 3)
        self.assertEqual(len(ms["high"]["ideators"]), 3)
        self.assertEqual(len(ms["max"]["ideators"]), 5)
        for mode_key in ("quick", "high", "max"):
            self.assertNotIn("gpt-exhausted-high", ms[mode_key]["ideators"])
            self.assertNotEqual(ms[mode_key]["escalator"], "gpt-exhausted-high")
            self.assertTrue(ms[mode_key]["escalator"])

        # explicitWorkers rule & legacy "balanced" normalization
        cases = [
            (None, None, "quick", 3, False),
            ("balanced", None, "quick", 3, False),
            ("quick", None, "quick", 3, False),
            ("quick", 3, "quick", 3, False),
            ("quick", 4, "quick", 4, True),
            ("high", None, "high", 3, False),
            ("high", 3, "high", 3, False),
            ("high", 4, "high", 4, True),
            ("high", 5, "high", 5, True),
            ("max", None, "max", 5, False),
            ("max", 5, "max", 5, False),
            ("max", 3, "max", 3, True),
        ]
        for level, workers, exp_level, exp_workers, exp_explicit in cases:
            with self.subTest(level=level, workers=workers):
                _, sc = fetch_selector_bundle(level=level, workers=workers)
                self.assertEqual(sc["level"], exp_level)
                self.assertEqual(sc["workers"], exp_workers)
                self.assertIs(sc["explicitWorkers"], exp_explicit)
                self.assertEqual(len(sc["defaultSelection"]["ideators"]), exp_workers)

    def test_mode_switching_untouched_defaults_strategy_copy_and_tabular_counts(self) -> None:
        # Test BOTH omitted level/workers and explicit standard `level="quick", workers=3`
        for label, level_arg, workers_arg in (
            ("omitted", None, None),
            ("standard_quick_3", "quick", 3),
        ):
            with self.subTest(case=label):
                app_html, payload = fetch_selector_bundle(level=level_arg, workers=workers_arg)
                self.assertFalse(payload["explicitWorkers"])
                data = self.harness.run_scenario(
                    selector_html=app_html,
                    payload=payload,
                    scenario_js="""
                        const snap = () => {
                          const headline = ctx.doc.getElementById("strategy-headline");
                          const metrics = ctx.doc.getElementById("strategy-metrics");
                          const desc = ctx.doc.getElementById("strategy-desc");
                          const costBadge = ctx.doc.getElementById("strategy-cost-badge");
                          const resetBtn = ctx.doc.getElementById("btn-reset-mode");
                          const pills = Array.from(ctx.doc.querySelectorAll(".roster-pill"));
                          return {
                            activeTab: ctx.doc.querySelector('#mode-tabs [aria-selected="true"]')?.dataset.value,
                            seatCount: pills.length,
                            badgeText: ctx.doc.getElementById("roster-badge").textContent,
                            headlineText: headline.textContent,
                            headlineTabular: ctx.win.getComputedStyle(headline).fontVariantNumeric,
                            metricsText: metrics.textContent,
                            descText: desc.textContent,
                            costKey: costBadge.getAttribute("data-cost"),
                            costText: ctx.doc.getElementById("strategy-cost-text").textContent,
                            customHidden: ctx.doc.getElementById("custom-roster-badge").hidden,
                            tabooHidden: ctx.doc.getElementById("taboo-input").hidden,
                            resetLabel: resetBtn.textContent.trim(),
                            resetDisabled: resetBtn.disabled,
                            launchLabel: ctx.doc.getElementById("btn-launch").textContent.trim(),
                            hasLegacyBtn: Array.from(ctx.doc.querySelectorAll("button"))
                              .some((b) => b.textContent.includes("3-Family High")),
                          };
                        };

                        const quickInit = snap();
                        ctx.doc.getElementById("tab-high").click();
                        await ctx.waitFrames(3);
                        const highState = snap();

                        ctx.doc.getElementById("tab-max").click();
                        await ctx.waitFrames(3);
                        const maxState = snap();

                        ctx.doc.getElementById("tab-quick").click();
                        await ctx.waitFrames(3);
                        const backQuick = snap();

                        return { quickInit, highState, maxState, backQuick };
                    """,
                )

                # Initial Quick (default): 3 seats -> 3 initial ideas, taboo hidden
                qk = data["quickInit"]
                self.assertEqual(qk["activeTab"], "quick")
                self.assertEqual(qk["seatCount"], 3)
                self.assertIn("3 ideators → 3 initial ideas", qk["headlineText"])
                self.assertIn("tabular-nums", qk["headlineTabular"])
                self.assertIn("1 idea per ideator", qk["metricsText"])
                self.assertIn("1 round (+ dedup if needed)", qk["metricsText"])
                self.assertIn("Shortlists 3", qk["metricsText"])
                self.assertEqual(qk["costKey"], "low")
                self.assertEqual(qk["costText"], "Low time & token cost")
                self.assertIn("no added entropy", qk["descText"].lower())
                self.assertTrue(qk["customHidden"])
                self.assertTrue(qk["tabooHidden"])
                self.assertEqual(qk["resetLabel"], "Reset to Quick default")
                self.assertTrue(qk["resetDisabled"])
                self.assertEqual(qk["launchLabel"], "Launch swarm (3 + 1)")
                self.assertFalse(qk["hasLegacyBtn"])

                # High (slimmer): 3 seats -> 9 initial ideas, taboo visible, no radical constraints
                hi = data["highState"]
                self.assertEqual(hi["activeTab"], "high")
                self.assertEqual(hi["seatCount"], 3)
                self.assertIn("3 ideators → 9 initial ideas", hi["headlineText"])
                self.assertIn("3 ideas per ideator", hi["metricsText"])
                self.assertIn("1–2 rounds", hi["metricsText"])
                self.assertIn("Shortlists 3", hi["metricsText"])
                self.assertEqual(hi["costKey"], "medium")
                self.assertEqual(hi["costText"], "Medium time & token cost")
                self.assertIn("topic-matched lenses", hi["descText"].lower())
                self.assertNotIn("radical constraints", hi["descText"].lower())
                self.assertTrue(hi["customHidden"])
                self.assertFalse(hi["tabooHidden"])
                self.assertEqual(hi["resetLabel"], "Reset to High default")
                self.assertTrue(hi["resetDisabled"])

                # Max: auto-switches 3 -> 5 seats -> 15 initial ideas, taboo visible
                mx = data["maxState"]
                self.assertEqual(mx["activeTab"], "max")
                self.assertEqual(mx["seatCount"], 5)
                self.assertIn("5 ideators → 15 initial ideas", mx["headlineText"])
                self.assertIn("3 ideas per ideator", mx["metricsText"])
                self.assertIn("3 creative stages", mx["metricsText"])
                self.assertIn("Shortlists 3", mx["metricsText"])
                self.assertEqual(mx["costKey"], "high")
                self.assertEqual(mx["costText"], "High time & token cost")
                self.assertIn("constraints", mx["descText"].lower())
                self.assertIn("crossover", mx["descText"].lower())
                self.assertTrue(mx["customHidden"])
                self.assertFalse(mx["tabooHidden"])
                self.assertEqual(mx["resetLabel"], "Reset to Max default")
                self.assertTrue(mx["resetDisabled"])
                self.assertEqual(mx["launchLabel"], "Launch swarm (5 + 1)")

                # No fabricated dollar or minute estimates, and #strategy-desc must not repeat metrics/cost boilerplate (#13)
                for state_obj in (qk, hi, mx):
                    combined = f"{state_obj['headlineText']} {state_obj['metricsText']} {state_obj['descText']} {state_obj['costText']}"
                    self.assertNotRegex(combined, r"\$\d+|\b\d+\s*(min|minute|sec|second)s?\b")
                    self.assertNotIn("Shortlists 3", state_obj["descText"])
                    self.assertNotIn("time & token cost", state_obj["descText"])

                # Back to Quick: auto-switches 5 -> 3 seats -> 3 initial ideas, taboo hidden
                bq = data["backQuick"]
                self.assertEqual(bq["activeTab"], "quick")
                self.assertEqual(bq["seatCount"], 3)
                self.assertIn("3 ideators → 3 initial ideas", bq["headlineText"])
                self.assertTrue(bq["tabooHidden"])

    def test_manual_customizations_explicit_workers_and_reset_preserves_thinking(self) -> None:
        # 1. Manual seat customizations starting from clean default (toggle, stepper +, pill remove, Clear)
        app_html, payload = fetch_selector_bundle(level="high")
        data = self.harness.run_scenario(
            selector_html=app_html,
            payload=payload,
            scenario_js="""
                const getSeats = () => Array.from(ctx.doc.querySelectorAll(".roster-pill-text")).map((n) => n.textContent);
                const headline = () => ctx.doc.getElementById("strategy-headline").textContent;
                const customVisible = () => !ctx.doc.getElementById("custom-roster-badge").hidden;

                // Toggle on an unselected card (gemini-test-2) -> 4 seats, customRoster=true
                ctx.doc.querySelector('.card[data-base-id="gemini-test-2"]').click();
                await ctx.waitFrames(2);
                const afterToggle = { seats: getSeats(), headline: headline(), custom: customVisible() };

                // Add duplicate via stepper '+' on gemini-test-1 -> 5 seats
                ctx.doc.querySelector('.card[data-base-id="gemini-test-1"] .step-btn[title="Add duplicate seat"]').click();
                await ctx.waitFrames(2);
                const afterDup = { seats: getSeats(), headline: headline(), custom: customVisible() };

                // Remove one seat via roster pill '×' -> 4 seats
                ctx.doc.querySelector('#roster-pills-row .roster-pill button').click();
                await ctx.waitFrames(2);
                const afterPillRemove = { seats: getSeats(), headline: headline(), custom: customVisible() };

                // Switch to Quick & Max: custom 4 seats must be preserved, idea counts recalculate
                ctx.doc.getElementById("tab-quick").click();
                await ctx.waitFrames(2);
                const customInQuick = { seats: getSeats(), headline: headline(), custom: customVisible() };

                ctx.doc.getElementById("tab-max").click();
                await ctx.waitFrames(2);
                const customInMax = { seats: getSeats(), headline: headline(), custom: customVisible() };

                // Set all thinking to Med, then click "Reset to Max default" -> restores 5 seats AT Med thinking!
                const setMedBtn = Array.from(ctx.doc.querySelectorAll("#set-all-buttons button"))
                  .find((b) => b.textContent.trim() === "Med");
                setMedBtn.click();
                await ctx.waitFrames(2);
                const escBeforeReset = ctx.doc.getElementById("escalator-select").value;

                ctx.doc.getElementById("btn-reset-mode").click();
                await ctx.waitFrames(2);
                const afterResetMax = {
                  seats: getSeats(),
                  headline: headline(),
                  custom: customVisible(),
                  resetDisabled: ctx.doc.getElementById("btn-reset-mode").disabled,
                  escAfterReset: ctx.doc.getElementById("escalator-select").value,
                  escBeforeReset,
                };

                // Clear -> 0 seats, custom=true, launch disabled
                ctx.doc.getElementById("btn-clear").click();
                await ctx.waitFrames(2);
                const afterClear = {
                  seats: getSeats(),
                  headline: headline(),
                  custom: customVisible(),
                  launchDisabled: ctx.doc.getElementById("btn-launch").disabled,
                };

                return {
                  afterToggle,
                  afterDup,
                  afterPillRemove,
                  customInQuick,
                  customInMax,
                  afterResetMax,
                  afterClear,
                };
            """,
        )

        self.assertEqual(len(data["afterToggle"]["seats"]), 4)
        self.assertTrue(data["afterToggle"]["custom"])
        self.assertIn("4 ideators → 12 initial ideas", data["afterToggle"]["headline"])

        self.assertEqual(len(data["afterDup"]["seats"]), 5)
        self.assertEqual(len(data["afterPillRemove"]["seats"]), 4)

        self.assertEqual(data["customInQuick"]["seats"], data["afterPillRemove"]["seats"])
        self.assertIn("4 ideators → 4 initial ideas", data["customInQuick"]["headline"])

        self.assertEqual(data["customInMax"]["seats"], data["afterPillRemove"]["seats"])
        self.assertIn("4 ideators → 12 initial ideas", data["customInMax"]["headline"])

        # Reset to Max default restores 5 seats while keeping Med thinking & escalator
        rm = data["afterResetMax"]
        self.assertEqual(len(rm["seats"]), 5)
        self.assertFalse(rm["custom"])
        self.assertTrue(rm["resetDisabled"])
        self.assertIn("5 ideators → 15 initial ideas", rm["headline"])
        self.assertEqual(rm["escAfterReset"], rm["escBeforeReset"])
        # Models that support Medium must stay at Medium after reset
        self.assertTrue(any("Gemini Test 1 (Medium)" in s for s in rm["seats"]))
        self.assertTrue(any("Claude Test 1 (Medium)" in s for s in rm["seats"]))
        self.assertTrue(any("GPT Test 1 (Medium)" in s for s in rm["seats"]))

        # Clear
        self.assertEqual(data["afterClear"]["seats"], [])
        self.assertIn("0 ideators → 0 initial ideas", data["afterClear"]["headline"])
        self.assertTrue(data["afterClear"]["custom"])
        self.assertTrue(data["afterClear"]["launchDisabled"])

        # 2. Explicit non-standard initial `workers=4` override on High (#8)
        app_html_4, payload_4 = fetch_selector_bundle(level="high", workers=4)
        self.assertTrue(payload_4["explicitWorkers"])
        data_4 = self.harness.run_scenario(
            selector_html=app_html_4,
            payload=payload_4,
            scenario_js="""
                const snap = () => ({
                  seats: ctx.doc.querySelectorAll(".roster-pill").length,
                  headline: ctx.doc.getElementById("strategy-headline").textContent,
                  custom: !ctx.doc.getElementById("custom-roster-badge").hidden,
                  resetDisabled: ctx.doc.getElementById("btn-reset-mode").disabled,
                });
                const init4 = snap();
                ctx.doc.getElementById("tab-quick").click();
                await ctx.waitFrames(2);
                const inQuick = snap();
                ctx.doc.getElementById("tab-max").click();
                await ctx.waitFrames(2);
                const inMax = snap();
                // Reset to Max default -> 5 seats & untouched again
                ctx.doc.getElementById("btn-reset-mode").click();
                await ctx.waitFrames(2);
                const afterReset = snap();
                // Now switching back to High auto-updates 5 -> 3
                ctx.doc.getElementById("tab-high").click();
                await ctx.waitFrames(2);
                const backHigh = snap();
                return { init4, inQuick, inMax, afterReset, backHigh };
            """,
        )
        self.assertEqual(data_4["init4"]["seats"], 4)
        self.assertTrue(data_4["init4"]["custom"])
        self.assertFalse(data_4["init4"]["resetDisabled"])
        self.assertEqual(data_4["inQuick"]["seats"], 4)
        self.assertIn("4 ideators → 4 initial ideas", data_4["inQuick"]["headline"])
        self.assertEqual(data_4["inMax"]["seats"], 4)
        self.assertIn("4 ideators → 12 initial ideas", data_4["inMax"]["headline"])
        self.assertEqual(data_4["afterReset"]["seats"], 5)
        self.assertFalse(data_4["afterReset"]["custom"])
        self.assertEqual(data_4["backHigh"]["seats"], 3)

    def test_reviewer_thinking_chips_set_all_seed_and_taboo_preserved_across_modes(self) -> None:
        app_html, payload = fetch_selector_bundle(
            level="high",
            seed="421337",
            taboo=["blockchain", "uber for X"],
        )
        data = self.harness.run_scenario(
            selector_html=app_html,
            payload=payload,
            scenario_js="""
                // Change per-card thinking chip on an ALREADY-selected card (should NOT mark customRoster)
                const geminiLowBtn = Array.from(
                  ctx.doc.querySelectorAll('.card[data-base-id="gemini-test-1"] .lvl-btn')
                ).find((b) => b.textContent.trim() === "Low");
                geminiLowBtn.click();
                await ctx.waitFrames(2);
                const customAfterChip = !ctx.doc.getElementById("custom-roster-badge").hidden;

                // Change @escalator explicitly
                const escSel = ctx.doc.getElementById("escalator-select");
                escSel.value = "gpt-test-2-high";
                escSel.dispatchEvent(new ctx.win.Event("change", { bubbles: true }));
                await ctx.waitFrames(2);

                // Edit taboo text
                const tabooInput = ctx.doc.getElementById("taboo-input");
                ctx.setInputValue(tabooInput, "blockchain, gamification, AI wrapper");
                await ctx.waitFrames(2);

                // Switch High -> Max -> Quick -> Max
                const highTabooHidden = tabooInput.hidden;
                ctx.doc.getElementById("tab-max").click();
                await ctx.waitFrames(2);
                const maxSeats = Array.from(ctx.doc.querySelectorAll(".roster-pill-text")).map((n) => n.textContent);
                const maxEsc = escSel.value;
                const maxTaboo = tabooInput.value;
                const maxTabooHidden = tabooInput.hidden;

                ctx.doc.getElementById("tab-quick").click();
                await ctx.waitFrames(2);
                const quickSeats = Array.from(ctx.doc.querySelectorAll(".roster-pill-text")).map((n) => n.textContent);
                const quickTabooHidden = tabooInput.hidden;

                // Click Set all: Max
                const setMaxBtn = Array.from(ctx.doc.querySelectorAll("#set-all-buttons button"))
                  .find((b) => b.textContent.trim() === "Max");
                setMaxBtn.click();
                await ctx.waitFrames(2);

                ctx.doc.getElementById("tab-max").click();
                await ctx.waitFrames(2);
                const restoredTabooHidden = tabooInput.hidden;
                ctx.doc.getElementById("btn-launch").click();
                await ctx.sleep(80);

                return {
                  customAfterChip,
                  highTabooHidden,
                  maxSeats,
                  maxEsc,
                  maxTaboo,
                  maxTabooHidden,
                  quickSeats,
                  quickTabooHidden,
                  restoredTabooHidden,
                  sentMessages: ctx.sentMessages,
                };
            """,
        )

        # Changing thinking chip on selected card must keep untouched default auto-switching (3 -> 5 -> 3)
        self.assertFalse(data["customAfterChip"])
        self.assertEqual(len(data["maxSeats"]), 5)
        self.assertTrue(any("Gemini Test 1 (Low)" in s for s in data["maxSeats"]))
        self.assertFalse(data["highTabooHidden"])
        self.assertFalse(data["maxTabooHidden"])
        self.assertTrue(data["quickTabooHidden"])
        self.assertFalse(data["restoredTabooHidden"])
        self.assertEqual(data["maxEsc"], "gpt-test-2-high")
        self.assertEqual(data["maxTaboo"], "blockchain, gamification, AI wrapper")
        self.assertEqual(len(data["quickSeats"]), 3)
        self.assertTrue(any("Gemini Test 1 (Low)" in s for s in data["quickSeats"]))

        # Final launch message preserves Set-all Max thinking, escalator, taboo, and seed
        self.assertEqual(len(data["sentMessages"]), 1)
        msg = data["sentMessages"][0]["text"]
        self.assertIn("- Level: max", msg)
        self.assertIn("- Ideators (5):", msg)
        self.assertIn("`gemini-test-1-max`", msg)
        self.assertIn("`claude-test-1-max`", msg)
        self.assertIn("- Escalator: `gpt-test-2-high`", msg)
        self.assertIn("- Taboo: blockchain, gamification, AI wrapper", msg)
        self.assertIn("- Seed: 421337", msg)

    def test_mode_min_seat_validation_blocks_launch_in_quick_and_max(self) -> None:
        high_html, high_payload = fetch_selector_bundle(level="high")
        data = self.harness.run_scenario(
            selector_html=high_html,
            payload=high_payload,
            scenario_js="""
                // Clear all, then select exactly 1 model
                ctx.doc.getElementById("btn-clear").click();
                await ctx.waitFrames(2);
                ctx.doc.querySelector('.card[data-base-id="gemini-test-1"]').click();
                await ctx.waitFrames(2);

                const readState = () => ({
                  mode: ctx.doc.querySelector('#mode-tabs [aria-selected="true"]')?.dataset.value,
                  seats: ctx.doc.querySelectorAll(".roster-pill").length,
                  bannerHidden: ctx.doc.getElementById("validation-banner").hidden,
                  bannerRole: ctx.doc.getElementById("validation-banner").getAttribute("role"),
                  bannerText: ctx.doc.getElementById("validation-text").textContent,
                  resetBtnText: ctx.doc.getElementById("btn-val-reset-mode").textContent,
                  launchDisabled: ctx.doc.getElementById("btn-launch").disabled,
                  statusText: ctx.doc.getElementById("footer-status").textContent,
                });

                // 1 seat in High -> allowed
                const highOne = readState();

                // 1 seat in Quick -> BLOCKED (requires 3)
                ctx.doc.getElementById("tab-quick").click();
                await ctx.waitFrames(2);
                const quickOne = readState();
                ctx.doc.getElementById("btn-launch").click();
                await ctx.sleep(60);
                const sentAfterQuickOneBlocked = ctx.sentMessages.length;

                // 2 seats in Quick -> still BLOCKED
                ctx.doc.querySelector('.card[data-base-id="claude-test-1"]').click();
                await ctx.waitFrames(2);
                const quickTwo = readState();

                // Test "Reset to Quick default (3)" quick-fix button -> unblocks immediately
                ctx.doc.getElementById("btn-val-reset-mode").click();
                await ctx.waitFrames(2);
                const quickThreeReset = readState();

                // Launch in Quick with 3 seats succeeds
                ctx.doc.getElementById("btn-launch").click();
                await ctx.sleep(900);  // The pill confirms before the summary replaces it
                const quickSent = ctx.sentMessages.length;
                ctx.doc.getElementById("btn-edit-roster").click();
                await ctx.waitFrames(2);

                // Drop back to 1 seat in Quick and test "Switch to High" quick-fix button
                ctx.doc.querySelector('.card[data-base-id="gpt-test-1"]').click();
                ctx.doc.querySelector('.card[data-base-id="claude-test-1"]').click();
                await ctx.waitFrames(2);
                ctx.doc.getElementById("btn-val-switch-high").click();
                await ctx.waitFrames(2);
                const afterQuickSwitchHigh = readState();

                // 1 seat in Max -> BLOCKED with actionable alert (directs to High, not Quick)
                ctx.doc.getElementById("tab-max").click();
                await ctx.waitFrames(2);
                const maxOne = readState();

                // Clicking disabled Launch must NOT emit ui/message
                ctx.doc.getElementById("btn-launch").click();
                await ctx.sleep(60);
                const sentAfterBlockedClick = ctx.sentMessages.length;

                // Add a 2nd seat in Max -> unblocks immediately
                ctx.doc.querySelector('.card[data-base-id="claude-test-1"]').click();
                await ctx.waitFrames(2);
                const maxTwo = readState();

                // Remove back to 1 seat and test "Reset to Max default" quick-fix button
                ctx.doc.querySelector('.card[data-base-id="claude-test-1"]').click();
                await ctx.waitFrames(2);
                ctx.doc.getElementById("btn-val-reset-mode").click();
                await ctx.waitFrames(2);
                const afterValResetMax = readState();

                return {
                  highOne,
                  quickOne,
                  sentAfterQuickOneBlocked,
                  quickTwo,
                  quickThreeReset,
                  quickSent,
                  afterQuickSwitchHigh,
                  maxOne,
                  sentAfterBlockedClick,
                  maxTwo,
                  afterValResetMax,
                };
            """,
        )

        self.assertTrue(data["highOne"]["bannerHidden"])
        self.assertFalse(data["highOne"]["launchDisabled"])

        q1 = data["quickOne"]
        self.assertEqual(q1["mode"], "quick")
        self.assertEqual(q1["seats"], 1)
        self.assertFalse(q1["bannerHidden"])
        self.assertEqual(q1["bannerRole"], "alert")
        self.assertIn("at least 3 ideators", q1["bannerText"].lower())
        self.assertEqual(q1["resetBtnText"], "Reset to Quick default (3)")
        self.assertTrue(q1["launchDisabled"])
        self.assertIn("add 2 more ideators", q1["statusText"].lower())
        self.assertEqual(data["sentAfterQuickOneBlocked"], 0)

        q2 = data["quickTwo"]
        self.assertEqual(q2["seats"], 2)
        self.assertFalse(q2["bannerHidden"])
        self.assertTrue(q2["launchDisabled"])
        self.assertIn("add 1 more ideator", q2["statusText"].lower())

        self.assertEqual(data["quickThreeReset"]["seats"], 3)
        self.assertTrue(data["quickThreeReset"]["bannerHidden"])
        self.assertFalse(data["quickThreeReset"]["launchDisabled"])
        self.assertEqual(data["quickSent"], 1)

        self.assertEqual(data["afterQuickSwitchHigh"]["mode"], "high")
        self.assertTrue(data["afterQuickSwitchHigh"]["bannerHidden"])
        self.assertFalse(data["afterQuickSwitchHigh"]["launchDisabled"])

        m1 = data["maxOne"]
        self.assertEqual(m1["mode"], "max")
        self.assertEqual(m1["seats"], 1)
        self.assertFalse(m1["bannerHidden"])
        self.assertEqual(m1["bannerRole"], "alert")
        self.assertIn("at least 2 ideators", m1["bannerText"].lower())
        self.assertIn("switch to high", m1["bannerText"].lower())
        self.assertNotIn("quick or high", m1["bannerText"].lower())
        self.assertEqual(m1["resetBtnText"], "Reset to Max default (5)")
        self.assertTrue(m1["launchDisabled"])
        self.assertEqual(data["sentAfterBlockedClick"], 1)

        self.assertEqual(data["maxTwo"]["seats"], 2)
        self.assertTrue(data["maxTwo"]["bannerHidden"])
        self.assertFalse(data["maxTwo"]["launchDisabled"])

        self.assertEqual(data["afterValResetMax"]["seats"], 5)
        self.assertTrue(data["afterValResetMax"]["bannerHidden"])
        self.assertFalse(data["afterValResetMax"]["launchDisabled"])

    def test_empty_and_limited_catalog_handling(self) -> None:
        # 1. Empty catalog (all exhausted)
        empty_models = {
            "models": ["gpt-dead-high"],
            "display_names": {"gpt-dead-high": "GPT Dead (High)"},
            "quotas": {"gpt-dead-high": {"quota_remaining": "0%"}},
        }
        empty_html, empty_payload = fetch_selector_bundle(models=empty_models, level="high")
        self.assertEqual(empty_payload["catalog"], [])
        self.assertEqual(empty_payload["modeSelections"]["max"]["ideators"], [])

        empty_data = self.harness.run_scenario(
            selector_html=empty_html,
            payload=empty_payload,
            scenario_js="""
                return {
                  emptyHidden: ctx.doc.getElementById("view-empty").hidden,
                  emptyText: ctx.doc.getElementById("view-empty").textContent,
                  selectorHidden: ctx.doc.getElementById("view-selector").hidden,
                  loadingHidden: ctx.doc.getElementById("view-loading").hidden,
                };
            """,
        )
        self.assertFalse(empty_data["emptyHidden"])
        self.assertIn("no available models", empty_data["emptyText"].lower())
        self.assertTrue(empty_data["selectorHidden"])
        self.assertTrue(empty_data["loadingHidden"])

        # 2. Single-model, single-family catalog (defaults to Quick with 3 round-robin seats)
        solo_html, solo_payload = fetch_selector_bundle(models=SINGLE_MODEL_CATALOG, level="quick")
        solo_data = self.harness.run_scenario(
            selector_html=solo_html,
            payload=solo_payload,
            scenario_js="""
                const famFilterHidden = ctx.doc.getElementById("family-filter-row").hidden;
                const initSeats = ctx.doc.querySelectorAll(".roster-pill").length;
                const initHeadline = ctx.doc.getElementById("strategy-headline").textContent;
                const initBlocked = ctx.doc.getElementById("btn-launch").disabled;

                // Reduce to 2 seats in Quick -> blocked
                ctx.doc.querySelector('.card[data-base-id="gemini-solo"] .step-btn[title="Remove seat"]').click();
                await ctx.waitFrames(2);
                const quickTwoBlocked = ctx.doc.getElementById("btn-launch").disabled;

                // Reduce to 1 seat and switch to Max -> blocked
                ctx.doc.querySelector('.card[data-base-id="gemini-solo"] .step-btn[title="Remove seat"]').click();
                await ctx.waitFrames(2);
                ctx.doc.getElementById("tab-max").click();
                await ctx.waitFrames(2);
                const maxOneBlocked = ctx.doc.getElementById("btn-launch").disabled;
                const maxOneAlertVisible = !ctx.doc.getElementById("validation-banner").hidden;

                // Add duplicate via stepper '+' -> 2 seats -> unblocked
                ctx.doc.querySelector('.card[data-base-id="gemini-solo"] .step-btn[title="Add duplicate seat"]').click();
                await ctx.waitFrames(2);
                const maxTwoBlocked = ctx.doc.getElementById("btn-launch").disabled;
                const maxTwoHeadline = ctx.doc.getElementById("strategy-headline").textContent;

                return {
                  famFilterHidden,
                  initSeats,
                  initHeadline,
                  initBlocked,
                  quickTwoBlocked,
                  maxOneBlocked,
                  maxOneAlertVisible,
                  maxTwoBlocked,
                  maxTwoHeadline,
                };
            """,
        )
        self.assertTrue(solo_data["famFilterHidden"])
        self.assertEqual(solo_data["initSeats"], 3)
        self.assertIn("3 ideators → 3 initial ideas", solo_data["initHeadline"])
        self.assertFalse(solo_data["initBlocked"])
        self.assertTrue(solo_data["quickTwoBlocked"])
        self.assertTrue(solo_data["maxOneBlocked"])
        self.assertTrue(solo_data["maxOneAlertVisible"])
        self.assertFalse(solo_data["maxTwoBlocked"])
        self.assertIn("2 ideators → 6 initial ideas", solo_data["maxTwoHeadline"])

    def test_exact_launch_payload_save_selection_and_capability_fallbacks(self) -> None:
        # 1. Exact wire format with quick/high + save_selection call (and resilient if save_selection errors)
        app_html, payload = fetch_selector_bundle(
            topic="Zero-downtime schema migrations",
            level="quick",
            seed="987654",
            taboo=["big bang cutover"],
        )
        data = self.harness.run_scenario(
            selector_html=app_html,
            payload=payload,
            save_tool_mode="rpc_error",
            scenario_js="""
                const quickTabooHidden = ctx.doc.getElementById("taboo-input").hidden;
                // Launch in Quick even when save_selection RPC fails (omits Taboo & Seed)
                ctx.doc.getElementById("btn-launch").click();
                await ctx.sleep(900);  // The pill confirms before the summary replaces it
                const launchedHiddenAfter = ctx.doc.getElementById("view-launched").hidden;
                const launchedTitle = ctx.doc.getElementById("launched-title").textContent;
                const launchedSub = ctx.doc.getElementById("launched-sub").textContent;

                // Click Edit roster, switch to High (preserves taboo & seed and re-shows taboo input), launch again
                ctx.doc.getElementById("btn-edit-roster").click();
                await ctx.waitFrames(3);
                ctx.doc.getElementById("tab-high").click();
                await ctx.waitFrames(2);
                const highTabooHidden = ctx.doc.getElementById("taboo-input").hidden;
                const highTabooValue = ctx.doc.getElementById("taboo-input").value;
                ctx.doc.getElementById("btn-launch").click();
                await ctx.sleep(80);

                return {
                  quickTabooHidden,
                  launchedHiddenAfter,
                  launchedTitle,
                  launchedSub,
                  highTabooHidden,
                  highTabooValue,
                  toolCalls: ctx.toolCalls,
                  sentMessages: ctx.sentMessages,
                };
            """,
        )
        self.assertTrue(data["quickTabooHidden"])
        self.assertFalse(data["highTabooHidden"])
        self.assertEqual(data["highTabooValue"], "big bang cutover")
        self.assertFalse(data["launchedHiddenAfter"])
        self.assertIn("3 ideators + @escalator", data["launchedTitle"])
        self.assertIn("· Quick ·", data["launchedSub"])
        self.assertNotIn("Quick (quick)", data["launchedSub"])
        self.assertEqual(len(data["toolCalls"]), 2)
        self.assertEqual(data["toolCalls"][0]["name"], "save_selection")
        self.assertEqual(data["toolCalls"][0]["arguments"]["level"], "quick")
        self.assertEqual(len(data["toolCalls"][0]["arguments"]["ideators"]), 3)

        self.assertEqual(len(data["sentMessages"]), 2)
        self.assertEqual(
            data["sentMessages"][0]["text"],
            "\n".join([
                "Launch /entropy-swarm with my selected models:",
                "- Topic: Zero-downtime schema migrations",
                "- Level: quick",
                "- Ideators (3): `gemini-test-1-high`, `claude-test-1-high`, `gpt-test-1-high`",
                "- Escalator: `claude-test-2-high`",
            ]),
        )
        self.assertEqual(
            data["sentMessages"][1]["text"],
            "\n".join([
                "Launch /entropy-swarm with my selected models:",
                "- Topic: Zero-downtime schema migrations",
                "- Level: high",
                "- Ideators (3): `gemini-test-1-high`, `claude-test-1-high`, `gpt-test-1-high`",
                "- Escalator: `claude-test-2-high`",
                "- Taboo: big bang cutover",
                "- Seed: 987654",
            ]),
        )

        # 2. Fallback copyable command box when hostCapabilities.message is absent
        no_msg = self.harness.run_scenario(
            selector_html=app_html,
            payload=payload,
            host_capabilities={"serverTools": False},
            scenario_js="""
                ctx.doc.getElementById("btn-launch").click();
                await ctx.sleep(60);
                const fallbackHidden = ctx.doc.getElementById("fallback-box").hidden;
                const fallbackText = ctx.doc.getElementById("fallback-pre").textContent;
                ctx.doc.getElementById("btn-copy-fallback").click();
                await ctx.sleep(60);
                return {
                  sentCount: ctx.sentMessages.length,
                  toolCallCount: ctx.toolCalls.length,
                  fallbackHidden,
                  fallbackText,
                  copied: ctx.clipboardWrites,
                  copyBtnText: ctx.doc.getElementById("btn-copy-fallback").textContent,
                };
            """,
        )
        self.assertEqual(no_msg["sentCount"], 0)
        self.assertEqual(no_msg["toolCallCount"], 0)
        self.assertFalse(no_msg["fallbackHidden"])
        self.assertIn("Launch /entropy-swarm with my selected models:", no_msg["fallbackText"])
        self.assertEqual(no_msg["copied"], [no_msg["fallbackText"]])
        self.assertIn("Copied", no_msg["copyBtnText"])

    def test_theme_switching_keyboard_a11y_and_viewports(self) -> None:
        # 1. Themes, keyboard operation, semantics, and launch state
        data = self.harness.run_scenario(
            selector_html=self.selector_html,
            payload=self.default_payload,
            host_context=LIGHT_HOST_CONTEXT,
            scenario_js=f"""
                const $ = (id) => ctx.doc.getElementById(id);
                const pingRes = await ctx.sendHostRequest("ping", {{}});
                const readTheme = () => ({{
                  attr: ctx.doc.documentElement.getAttribute("data-theme"),
                  bg: ctx.win.getComputedStyle(ctx.doc.body).backgroundColor,
                  title: ctx.win.getComputedStyle(ctx.doc.querySelector(".title")).color,
                }});
                const readTabs = () => ({{
                  focused: ctx.doc.activeElement && ctx.doc.activeElement.id,
                  selected: ctx.doc.querySelector('#mode-tabs [aria-selected="true"]')?.id,
                  tabStops: ctx.doc.querySelectorAll('#mode-tabs [tabindex="0"]').length,
                  panelLabel: $("strategy-panel").getAttribute("aria-labelledby"),
                  seats: ctx.doc.querySelectorAll(".roster-pill").length,
                  liveText: $("live-announcer").textContent,
                }});

                const light = readTheme();
                $("tab-quick").focus();
                const keys = {{}};
                for (const key of ["ArrowRight", "End", "Home"]) {{
                  ctx.pressKey(ctx.doc.activeElement, key);
                  await ctx.waitFrames(2);
                  keys[key] = readTabs();
                }}

                // Card checkbox toggles by keyboard and keeps focus
                const box = ctx.doc.querySelector('.card[data-base-id="gemini-test-2"] [role="checkbox"]');
                box.focus();
                ctx.pressKey(box, " ");
                await ctx.waitFrames(2);
                const checkbox = {{ focused: ctx.doc.activeElement === box, checked: box.getAttribute("aria-checked") }};
                const nestedInCheckbox = ctx.doc.querySelectorAll('[role="checkbox"] button').length;

                // Thinking levels are one tab stop; arrows move focus without changing the level
                const levels = ctx.doc.querySelector('.card[data-base-id="gemini-test-1"] [role="toolbar"]');
                const active = levels.querySelector('[aria-pressed="true"]');
                active.focus();
                ctx.pressKey(active, "ArrowRight");
                await ctx.waitFrames(1);
                const levelKeys = {{
                  from: active.textContent,
                  to: ctx.doc.activeElement.textContent,
                  pressed: levels.querySelector('[aria-pressed="true"]').textContent,
                  tabStops: levels.querySelectorAll('[tabindex="0"]').length,
                }};

                const unnamed = Array.from(ctx.doc.querySelectorAll("button, select, input"))
                  .filter((el) => !(el.getAttribute("aria-label") || el.textContent.trim() || (el.labels && el.labels.length)))
                  .map((el) => el.id || el.className);

                ctx.sendHostContext({_js_json(DARK_HOST_CONTEXT)});
                await ctx.sleep(60);
                const dark = readTheme();
                ctx.sendHostContext({{ theme: "light" }});
                await ctx.sleep(60);
                const lightOnly = readTheme();
                ctx.sendHostContext({{ theme: "dark" }});
                await ctx.sleep(60);
                const darkOnly = readTheme();

                const buttons = Array.from(ctx.doc.querySelectorAll(".toolbar .toolbar-group:first-child button"))
                  .filter((b) => !b.hidden).map((b) => b.getBoundingClientRect());
                const minBtnGap = Math.min(...buttons.slice(1).map((b, i) => b.left - buttons[i].right));
                const wideOverflow = ctx.doc.documentElement.scrollWidth - ctx.doc.documentElement.clientWidth;

                // Launch is busy but keeps focus while it sends
                $("btn-launch").focus();
                $("btn-launch").click();
                const sending = {{
                  busy: $("btn-launch").getAttribute("aria-busy"),
                  disabled: $("btn-launch").disabled,
                  focused: ctx.doc.activeElement === $("btn-launch"),
                }};
                $("btn-launch").click();
                await ctx.sleep(80);
                const sent = ctx.sentMessages.length;
                const teardownRes = await ctx.sendHostRequest("ui/resource-teardown", {{}});

                return {{
                  pingRes, teardownRes, light, dark, lightOnly, darkOnly, keys, checkbox, nestedInCheckbox,
                  levelKeys, unnamed, minBtnGap, wideOverflow, sending, sent,
                }};
            """,
        )
        self.assertEqual(data["pingRes"], {})
        self.assertEqual(data["teardownRes"], {})

        self.assertEqual(data["light"], {"attr": "light", "bg": "rgb(248, 250, 253)", "title": "rgb(31, 31, 31)"})
        self.assertEqual(data["dark"], {"attr": "dark", "bg": "rgb(14, 18, 24)", "title": "rgb(227, 227, 227)"})
        self.assertEqual(data["lightOnly"], data["light"])
        self.assertEqual(data["darkOnly"], data["dark"])

        for key, tab, seats, label in (
            ("ArrowRight", "tab-high", 3, "High"),
            ("End", "tab-max", 5, "Max"),
            ("Home", "tab-quick", 3, "Quick"),
        ):
            with self.subTest(key=key):
                got = data["keys"][key]
                self.assertEqual((got["focused"], got["selected"], got["panelLabel"]), (tab, tab, tab))
                self.assertEqual(got["tabStops"], 1)
                self.assertEqual(got["seats"], seats)
                self.assertIn(label, got["liveText"])

        self.assertEqual(data["checkbox"], {"focused": True, "checked": "true"})
        self.assertEqual(data["nestedInCheckbox"], 0)
        self.assertEqual(data["levelKeys"], {"from": "High", "to": "Max", "pressed": "High", "tabStops": 1})
        self.assertEqual(data["unnamed"], [])
        self.assertGreaterEqual(data["minBtnGap"], 8)
        self.assertLessEqual(data["wideOverflow"], 2)
        self.assertEqual(data["sending"], {"busy": "true", "disabled": False, "focused": True})
        self.assertEqual(data["sent"], 1)

        # 2. Narrow viewport (420px window, 396px iframe) zero horizontal overflow
        narrow_data = self.harness.run_scenario(
            selector_html=self.selector_html,
            payload=self.default_payload,
            width=420,
            height=1300,
            frame_width=396,
            scenario_js="""
                ctx.doc.getElementById("tab-max").click();
                await ctx.waitFrames(3);
                return {
                  scrollWidth: ctx.doc.documentElement.scrollWidth,
                  clientWidth: ctx.doc.documentElement.clientWidth,
                  tabsRect: ctx.doc.getElementById("mode-tabs").getBoundingClientRect().right,
                  panelRect: ctx.doc.getElementById("strategy-panel").getBoundingClientRect().right,
                };
            """,
        )
        self.assertLessEqual(narrow_data["scrollWidth"], narrow_data["clientWidth"] + 2)
        self.assertLessEqual(narrow_data["tabsRect"], narrow_data["clientWidth"] + 2)
        self.assertLessEqual(narrow_data["panelRect"], narrow_data["clientWidth"] + 2)

    def test_auto_restore_last_selection_and_override_precedence(self) -> None:
        # 1. Plain open restores custom Max setup (4 models, mixed thinking levels, custom reviewer)
        custom_max = {
            "ideators": [
                "gemini-test-1-medium",
                "gemini-test-2-high",
                "claude-test-1-max",
                "gpt-test-1-xhigh",
            ],
            "escalator": "gpt-test-2-high",
            "level": "max",
        }
        app_html, payload = fetch_selector_bundle(level=None, last_selection=custom_max)
        res1 = self.harness.run_scenario(
            selector_html=app_html,
            payload=payload,
            width=752,
            height=1100,
            frame_width=720,
            scenario_js="""
                const snap = () => ({
                  tab: ctx.doc.querySelector('#mode-tabs [aria-selected="true"]')?.dataset.value,
                  seats: Array.from(ctx.doc.querySelectorAll(".roster-pill-text")).map((n) => n.textContent),
                  esc: ctx.doc.getElementById("escalator-select").value,
                  custom: !ctx.doc.getElementById("custom-roster-badge").hidden,
                  resetDisabled: ctx.doc.getElementById("btn-reset-mode").disabled,
                  lastHidden: ctx.doc.getElementById("btn-last-used").hidden,
                  lastDisabled: ctx.doc.getElementById("btn-last-used").disabled,
                  status: ctx.doc.getElementById("footer-status").textContent,
                  overflow: ctx.doc.documentElement.scrollWidth - ctx.doc.documentElement.clientWidth,
                });
                const init = snap();
                // Editing re-enables Last used and clears the "Using your last setup" notice
                ctx.doc.querySelector('.card[data-base-id="gemini-test-2"]').click();
                await ctx.waitFrames(2);
                const afterEdit = snap();
                // Launching updates in-memory lastSelection so Edit roster starts with Last used disabled
                ctx.doc.getElementById("btn-launch").click();
                await ctx.sleep(900);
                ctx.doc.getElementById("btn-edit-roster").click();
                await ctx.waitFrames(2);
                const afterRelaunchEdit = snap();
                return { init, afterEdit, afterRelaunchEdit, sent: ctx.sentMessages };
            """,
        )
        i1 = res1["init"]
        self.assertEqual(i1["tab"], "max")
        self.assertEqual(
            i1["seats"],
            [
                "1. Gemini Test 1 (Medium)",
                "2. Gemini Test 2 (High)",
                "3. Claude Test 1 (Max)",
                "4. GPT Test 1 (XHigh)",
            ],
        )
        self.assertEqual(i1["esc"], "gpt-test-2-high")
        self.assertTrue(i1["custom"])
        self.assertFalse(i1["resetDisabled"])
        self.assertFalse(i1["lastHidden"])
        self.assertTrue(i1["lastDisabled"])
        self.assertIn("Using your last setup", i1["status"])
        self.assertLessEqual(i1["overflow"], 2)

        self.assertEqual(len(res1["afterEdit"]["seats"]), 3)
        self.assertFalse(res1["afterEdit"]["lastDisabled"])
        self.assertNotIn("Using your last setup", res1["afterEdit"]["status"])

        self.assertEqual(len(res1["afterRelaunchEdit"]["seats"]), 3)
        self.assertFalse(res1["afterRelaunchEdit"]["lastHidden"])
        self.assertTrue(res1["afterRelaunchEdit"]["lastDisabled"])

        # 2. Saved setup matching built-in Quick base models (at Medium) keeps customRoster=False
        matching_quick = {
            "ideators": ["gemini-test-1-medium", "claude-test-1-medium", "gpt-test-1-medium"],
            "escalator": "claude-test-2-high",
            "level": "quick",
        }
        app_html2, payload2 = fetch_selector_bundle(level=None, last_selection=matching_quick)
        res2 = self.harness.run_scenario(
            selector_html=app_html2,
            payload=payload2,
            scenario_js="""
                const init = {
                  tab: ctx.doc.querySelector('#mode-tabs [aria-selected="true"]')?.dataset.value,
                  seats: Array.from(ctx.doc.querySelectorAll(".roster-pill-text")).map((n) => n.textContent),
                  custom: !ctx.doc.getElementById("custom-roster-badge").hidden,
                  resetDisabled: ctx.doc.getElementById("btn-reset-mode").disabled,
                };
                ctx.doc.getElementById("tab-max").click();
                await ctx.waitFrames(2);
                const inMax = {
                  seats: Array.from(ctx.doc.querySelectorAll(".roster-pill-text")).map((n) => n.textContent),
                  custom: !ctx.doc.getElementById("custom-roster-badge").hidden,
                };
                return { init, inMax };
            """,
        )
        self.assertEqual(res2["init"]["tab"], "quick")
        self.assertFalse(res2["init"]["custom"])
        self.assertTrue(res2["init"]["resetDisabled"])
        self.assertTrue(all("(Medium)" in s for s in res2["init"]["seats"]))
        self.assertEqual(len(res2["inMax"]["seats"]), 5)
        self.assertFalse(res2["inMax"]["custom"])
        self.assertTrue(any("Gemini Test 1 (Medium)" in s for s in res2["inMax"]["seats"]))

        # 3. Explicit different mode (level="max") switches tab only and keeps saved models; Last used restores Quick
        app_html3, payload3 = fetch_selector_bundle(level="max", last_selection=matching_quick)
        res3 = self.harness.run_scenario(
            selector_html=app_html3,
            payload=payload3,
            scenario_js="""
                const init = {
                  tab: ctx.doc.querySelector('#mode-tabs [aria-selected="true"]')?.dataset.value,
                  seats: Array.from(ctx.doc.querySelectorAll(".roster-pill-text")).map((n) => n.textContent),
                  custom: !ctx.doc.getElementById("custom-roster-badge").hidden,
                  resetDisabled: ctx.doc.getElementById("btn-reset-mode").disabled,
                  lastDisabled: ctx.doc.getElementById("btn-last-used").disabled,
                };
                ctx.doc.getElementById("btn-last-used").click();
                await ctx.waitFrames(2);
                const afterLast = {
                  tab: ctx.doc.querySelector('#mode-tabs [aria-selected="true"]')?.dataset.value,
                  seats: Array.from(ctx.doc.querySelectorAll(".roster-pill-text")).map((n) => n.textContent),
                  custom: !ctx.doc.getElementById("custom-roster-badge").hidden,
                  lastDisabled: ctx.doc.getElementById("btn-last-used").disabled,
                };
                return { init, afterLast };
            """,
        )
        self.assertEqual(res3["init"]["tab"], "max")
        self.assertEqual(len(res3["init"]["seats"]), 3)
        self.assertTrue(res3["init"]["custom"])
        self.assertFalse(res3["init"]["resetDisabled"])
        self.assertFalse(res3["init"]["lastDisabled"])
        self.assertEqual(res3["afterLast"]["tab"], "quick")
        self.assertEqual(len(res3["afterLast"]["seats"]), 3)
        self.assertFalse(res3["afterLast"]["custom"])
        self.assertTrue(res3["afterLast"]["lastDisabled"])

        # 4. Explicit effort overrides thinking levels on restored models while keeping saved mode & models
        app_html4, payload4 = fetch_selector_bundle(level=None, effort="low", last_selection=matching_quick)
        res4 = self.harness.run_scenario(
            selector_html=app_html4,
            payload=payload4,
            scenario_js="""
                return {
                  tab: ctx.doc.querySelector('#mode-tabs [aria-selected="true"]')?.dataset.value,
                  seats: Array.from(ctx.doc.querySelectorAll(".roster-pill-text")).map((n) => n.textContent),
                  lastDisabled: ctx.doc.getElementById("btn-last-used").disabled,
                };
            """,
        )
        self.assertEqual(res4["tab"], "quick")
        self.assertEqual(
            res4["seats"],
            [
                "1. Gemini Test 1 (Low)",
                "2. Claude Test 1 (Medium)",  # claude-test-1 has no Low, falls back to Medium
                "3. GPT Test 1 (Low)",
            ],
        )
        self.assertFalse(res4["lastDisabled"])

        # 5. Explicit workers=4 keeps saved Max mode, uses 4 default seats, and keeps Last used enabled
        app_html5, payload5 = fetch_selector_bundle(level=None, workers=4, last_selection=custom_max)
        res5 = self.harness.run_scenario(
            selector_html=app_html5,
            payload=payload5,
            scenario_js="""
                return {
                  tab: ctx.doc.querySelector('#mode-tabs [aria-selected="true"]')?.dataset.value,
                  seats: Array.from(ctx.doc.querySelectorAll(".roster-pill-text")).map((n) => n.textContent),
                  custom: !ctx.doc.getElementById("custom-roster-badge").hidden,
                  lastDisabled: ctx.doc.getElementById("btn-last-used").disabled,
                };
            """,
        )
        self.assertEqual(res5["tab"], "max")
        self.assertEqual(len(res5["seats"]), 4)
        self.assertTrue(all("(High)" in s for s in res5["seats"]))
        self.assertTrue(res5["custom"])
        self.assertFalse(res5["lastDisabled"])

        # 6. Partial unavailability: High (stays launchable, footer warns) & Quick (below min 3, banner warns)
        partial_high = {
            "ideators": ["gemini-test-1-medium", "claude-test-1-high", "gpt-exhausted-high"],
            "escalator": "gpt-exhausted-high",
            "level": "high",
        }
        app_html6a, payload6a = fetch_selector_bundle(level=None, last_selection=partial_high)
        res6a = self.harness.run_scenario(
            selector_html=app_html6a,
            payload=payload6a,
            scenario_js="""
                return {
                  tab: ctx.doc.querySelector('#mode-tabs [aria-selected="true"]')?.dataset.value,
                  seats: Array.from(ctx.doc.querySelectorAll(".roster-pill-text")).map((n) => n.textContent),
                  esc: ctx.doc.getElementById("escalator-select").value,
                  bannerHidden: ctx.doc.getElementById("validation-banner").hidden,
                  launchDisabled: ctx.doc.getElementById("btn-launch").disabled,
                  status: ctx.doc.getElementById("footer-status").textContent,
                  statusClass: ctx.doc.getElementById("footer-status").className,
                };
            """,
        )
        self.assertEqual(res6a["tab"], "high")
        self.assertEqual(len(res6a["seats"]), 2)
        self.assertEqual(res6a["esc"], payload6a["modeSelections"]["high"]["escalator"])
        self.assertTrue(res6a["bannerHidden"])
        self.assertFalse(res6a["launchDisabled"])
        self.assertIn("warn", res6a["statusClass"])
        self.assertIn("1 saved model and the saved reviewer are unavailable", res6a["status"])

        partial_quick = {
            "ideators": ["gemini-test-1-medium", "gpt-test-1-low", "gpt-exhausted-high"],
            "escalator": "claude-test-1-medium",
            "level": "balanced",  # legacy alias normalizes to quick
        }
        app_html6b, payload6b = fetch_selector_bundle(level=None, last_selection=partial_quick)
        res6b = self.harness.run_scenario(
            selector_html=app_html6b,
            payload=payload6b,
            scenario_js="""
                const init = {
                  tab: ctx.doc.querySelector('#mode-tabs [aria-selected="true"]')?.dataset.value,
                  seats: Array.from(ctx.doc.querySelectorAll(".roster-pill-text")).map((n) => n.textContent),
                  bannerHidden: ctx.doc.getElementById("validation-banner").hidden,
                  bannerText: ctx.doc.getElementById("validation-text").textContent,
                  launchDisabled: ctx.doc.getElementById("btn-launch").disabled,
                };
                // Clear then click Last used manually -> restores legacy balanced -> quick with 2 seats
                ctx.doc.getElementById("btn-clear").click();
                await ctx.waitFrames(2);
                const lastEnabledAfterClear = !ctx.doc.getElementById("btn-last-used").disabled;
                ctx.doc.getElementById("btn-last-used").click();
                await ctx.waitFrames(2);
                const afterLast = {
                  tab: ctx.doc.querySelector('#mode-tabs [aria-selected="true"]')?.dataset.value,
                  seats: Array.from(ctx.doc.querySelectorAll(".roster-pill-text")).map((n) => n.textContent),
                  esc: ctx.doc.getElementById("escalator-select").value,
                  custom: !ctx.doc.getElementById("custom-roster-badge").hidden,
                };
                return { init, lastEnabledAfterClear, afterLast };
            """,
        )
        self.assertEqual(res6b["init"]["tab"], "quick")
        self.assertEqual(len(res6b["init"]["seats"]), 2)
        self.assertFalse(res6b["init"]["bannerHidden"])
        self.assertIn("1 saved model is unavailable and was skipped", res6b["init"]["bannerText"])
        self.assertTrue(res6b["init"]["launchDisabled"])
        self.assertTrue(res6b["lastEnabledAfterClear"])
        self.assertEqual(res6b["afterLast"]["tab"], "quick")
        self.assertEqual(len(res6b["afterLast"]["seats"]), 2)
        self.assertEqual(res6b["afterLast"]["esc"], "claude-test-1-medium")
        self.assertTrue(res6b["afterLast"]["custom"])

        # 7. All saved models exhausted -> falls back to built-in Quick default, Last used hidden
        all_exhausted = {
            "ideators": ["gpt-exhausted-high"],
            "escalator": "gpt-exhausted-high",
            "level": "max",
        }
        app_html7, payload7 = fetch_selector_bundle(level=None, last_selection=all_exhausted)
        res7 = self.harness.run_scenario(
            selector_html=app_html7,
            payload=payload7,
            scenario_js="""
                return {
                  tab: ctx.doc.querySelector('#mode-tabs [aria-selected="true"]')?.dataset.value,
                  seats: Array.from(ctx.doc.querySelectorAll(".roster-pill-text")).map((n) => n.textContent),
                  custom: !ctx.doc.getElementById("custom-roster-badge").hidden,
                  lastHidden: ctx.doc.getElementById("btn-last-used").hidden,
                };
            """,
        )
        self.assertEqual(res7["tab"], "quick")
        self.assertEqual(len(res7["seats"]), 3)
        self.assertFalse(res7["custom"])
        self.assertTrue(res7["lastHidden"])



if __name__ == "__main__":
    unittest.main()

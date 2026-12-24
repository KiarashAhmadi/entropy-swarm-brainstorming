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
import time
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
    effort: str = "high",
    seed: str | None = None,
    taboo: list[str] | None = None,
    last_selection: dict[str, Any] | None = None,
) -> tuple[str, dict[str, Any]]:
    if models is None:
        models = RICH_MODELS
    tool_args: dict[str, Any] = {
        "topic": topic,
        "models_json": json.dumps(models),
        "effort": effort,
    }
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
    post_done_url: str | None = None,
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
    if ({_js_json(post_done_url)}) {{
      fetch({_js_json(post_done_url)}, {{ method: "POST", body: el.textContent }}).catch(() => {{}});
    }}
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
        done_event = threading.Event()
        done_payload: list[str] = []
        self._done_event = done_event
        self._done_payload = done_payload

        class Handler(http.server.BaseHTTPRequestHandler):
            def do_GET(self) -> None:
                self.send_response(200)
                self.send_header("Content-Type", "text/html; charset=utf-8")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            def do_POST(self) -> None:
                if self.path != "/__done":
                    self.send_response(404)
                    self.end_headers()
                    return
                length = int(self.headers.get("Content-Length", "0"))
                raw = self.rfile.read(length).decode("utf-8")
                if not done_payload:
                    done_payload.append(raw)
                done_event.set()
                self.send_response(204)
                self.end_headers()

            def log_message(self, format: str, *args: Any) -> None:
                return

        self._server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.url = f"http://127.0.0.1:{self._server.server_address[1]}/"
        self._thread = threading.Thread(target=self._server.serve_forever, daemon=True)

    def wait_done(self, timeout: float, proc: subprocess.Popen[str]) -> str | None:
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            if self._done_event.wait(timeout=0.25):
                return self._done_payload[0] if self._done_payload else None
            if proc.poll() is not None:
                return self._done_payload[0] if self._done_payload else None
        return self._done_payload[0] if self._done_payload else None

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
        enable_webgl2: bool = False,
        reduced_motion: bool = False,
        assert_clean: bool = True,
        real_time: bool = False,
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
            post_done_url="/__done" if real_time else None,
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
            ]
            if not real_time:
                cmd.extend([
                    "--dump-dom",
                    f"--virtual-time-budget={virtual_time_budget_ms}",
                ])
            if enable_webgl2:
                cmd.append("--enable-unsafe-swiftshader")
                if real_time:
                    cmd.append("--disable-gpu-vsync")
            if reduced_motion:
                cmd.append("--force-prefers-reduced-motion")
            cmd.append(srv.url)

            if real_time:
                # Run with genuine wall-clock timers and requestAnimationFrame so Blink's
                # virtual-time controller cannot advance timers ahead of SwiftShader WebGL2
                # compositor frames or exhaust budgets while springs/teardown settle.
                stderr_path = Path(tmpdir) / "chrome-stderr.log"
                with stderr_path.open("w+", encoding="utf-8") as stderr_file:
                    proc_rt = subprocess.Popen(
                        cmd,
                        stdout=subprocess.DEVNULL,
                        stderr=stderr_file,
                        text=True,
                    )
                    try:
                        raw_result = srv.wait_done(timeout=timeout_s, proc=proc_rt)
                    finally:
                        if proc_rt.poll() is None:
                            proc_rt.terminate()
                            try:
                                proc_rt.wait(timeout=5)
                            except subprocess.TimeoutExpired:
                                proc_rt.kill()
                                proc_rt.wait(timeout=5)
                    stderr_file.seek(0)
                    stderr_text = stderr_file.read()
                if not raw_result:
                    raise AssertionError(
                        f"Timed out waiting for real-time Chrome scenario result "
                        f"(rc={proc_rt.returncode}, timeout={timeout_s}s). "
                        f"stderr={stderr_text[:600]}"
                    )
                parsed = json.loads(raw_result)
            else:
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

    def capture_screenshot(
        self,
        output_path: Path,
        *,
        selector_html: str,
        payload: dict[str, Any],
        scenario_js: str = "await ctx.waitForHeightSync(); return {};",
        width: int = 920,
        height: int = 920,
        virtual_time_budget_ms: int = 4500,
        host_context: dict[str, Any] | None = None,
        canvas_bg: str = "#f1f3f5",
        card_border: str = "#d4d4d8",
        frame_padding: int = 16,
        frame_width: int | None = None,
        enable_webgl2: bool = True,
    ) -> None:
        host_html = _build_host_html(
            selector_html,
            payload=payload,
            scenario_js=scenario_js,
            host_capabilities={"message": True, "serverTools": True},
            host_context=host_context,
            screenshot_mode=True,
            canvas_bg=canvas_bg,
            card_border=card_border,
            frame_padding=frame_padding,
            frame_width=frame_width,
        )
        output_path.parent.mkdir(parents=True, exist_ok=True)
        with _SinglePageServer(host_html) as srv, tempfile.TemporaryDirectory(
            prefix="selector-chrome-shot-"
        ) as tmpdir:
            profile_dir = Path(tmpdir) / "profile"
            cmd = [
                str(CHROME_BIN),
                "--headless",
                f"--user-data-dir={profile_dir}",
                f"--window-size={width},{height}",
                f"--screenshot={output_path}",
                f"--virtual-time-budget={virtual_time_budget_ms}",
            ]
            if enable_webgl2:
                cmd.append("--enable-unsafe-swiftshader")
            cmd.append(srv.url)
            proc = subprocess.run(
                cmd,
                capture_output=True,
                text=True,
                timeout=60,
                check=False,
            )
            if proc.returncode != 0:
                raise AssertionError(
                    f"Headless Chrome screenshot failed (rc={proc.returncode}): {proc.stderr[:600]}"
                )


class TestSelectorUI(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        if not CHROME_BIN.is_file():
            raise unittest.SkipTest(f"Chrome binary not found at {CHROME_BIN}")
        cls.harness = HeadlessSelectorHarness()
        cls.selector_html, cls.default_payload = fetch_selector_bundle(level=None)

    def test_server_contract_mode_selections_explicit_workers_and_offline_html(self) -> None:
        # Served HTML checks: < 10 MiB, inline GLG assets, zero unresolved placeholders, zero external URLs
        self.assertLess(len(self.selector_html.encode("utf-8")), 10 * 1024 * 1024)
        self.assertNotIn("<!-- __GLG_INLINE_CSS__ -->", self.selector_html)
        self.assertNotIn("<!-- __GLG_INLINE_JS__ -->", self.selector_html)
        self.assertEqual(self.selector_html.count('<style id="glg-inline-css">'), 1)
        self.assertEqual(self.selector_html.count('<script id="glg-inline-js">'), 1)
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
        # 1. Manual seat customizations (toggle, stepper +, pill remove, Clear, Last used)
        last_sel = {
            "ideators": ["gemini-test-1-medium", "gpt-test-1-low"],
            "escalator": "claude-test-1-medium",
            "level": "balanced",
        }
        app_html, payload = fetch_selector_bundle(level="high", last_selection=last_sel)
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

                // Clear -> 0 seats, custom=true, preserved across mode switch
                ctx.doc.getElementById("btn-clear").click();
                await ctx.waitFrames(2);
                const afterClear = {
                  seats: getSeats(),
                  headline: headline(),
                  custom: customVisible(),
                  launchDisabled: ctx.doc.getElementById("btn-launch").disabled,
                };

                // Last used -> restores 2 saved seats and legacy level=balanced -> quick, marks custom, triggers Quick < 3 banner
                ctx.doc.getElementById("btn-last-used").click();
                await ctx.waitFrames(2);
                const afterLastUsed = {
                  activeTab: ctx.doc.querySelector('#mode-tabs [aria-selected="true"]')?.dataset.value,
                  seats: getSeats(),
                  headline: headline(),
                  custom: customVisible(),
                  esc: ctx.doc.getElementById("escalator-select").value,
                  launchDisabled: ctx.doc.getElementById("btn-launch").disabled,
                  bannerHidden: ctx.doc.getElementById("validation-banner").hidden,
                };

                // Switching Last used to Max keeps its 2 seats (6 initial ideas) and unblocks launch
                ctx.doc.getElementById("tab-max").click();
                await ctx.waitFrames(2);
                const lastUsedInMax = {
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
                  afterLastUsed,
                  lastUsedInMax,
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

        # Last used (legacy "balanced" normalizes to "quick"; 2 seats triggers Quick < 3 validation)
        lu = data["afterLastUsed"]
        self.assertEqual(lu["activeTab"], "quick")
        self.assertEqual(len(lu["seats"]), 2)
        self.assertIn("2 ideators → 2 initial ideas", lu["headline"])
        self.assertTrue(lu["custom"])
        self.assertEqual(lu["esc"], "claude-test-1-medium")
        self.assertTrue(lu["launchDisabled"])
        self.assertFalse(lu["bannerHidden"])

        self.assertEqual(len(data["lastUsedInMax"]["seats"]), 2)
        self.assertIn("2 ideators → 6 initial ideas", data["lastUsedInMax"]["headline"])
        self.assertFalse(data["lastUsedInMax"]["launchDisabled"])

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
                await ctx.sleep(60);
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
                await ctx.sleep(80);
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

    def test_theme_switching_keyboard_a11y_reduced_motion_viewports_csp_and_webgl2_audit(self) -> None:
        # 1. Full WebGL2 + Travelling-Lens Settlement + Theme Switching + Keyboard Focus + Section 4 Audit
        # Uses real_time=True (genuine wall-clock timers & requestAnimationFrame) so Blink virtual time
        # does not race ahead of SwiftShader WebGL2 frames during GlassLens spring settling or teardown.
        webgl_data = self.harness.run_scenario(
            selector_html=self.selector_html,
            payload=self.default_payload,
            host_context=LIGHT_HOST_CONTEXT,
            enable_webgl2=True,
            real_time=True,
            timeout_s=90.0,
            scenario_js=f"""
                const GLG = ctx.win.GoogleLiquidGlass;
                const pingRes = await ctx.sendHostRequest("ping", {{}});

                const parseRgb = (str) => {{
                  const m = String(str).match(/rgba?\\((\\d+),\\s*(\\d+),\\s*(\\d+)/i);
                  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
                }};
                const lum = ([r, g, b]) => {{
                  const f = (c) => {{
                    const s = c / 255;
                    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
                  }};
                  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
                }};
                const contrast = (fg, bg) => {{
                  const l1 = lum(fg);
                  const l2 = lum(bg);
                  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
                }};
                const effectiveBg = (el) => {{
                  let cur = el;
                  while (cur && cur.nodeType === 1) {{
                    const bg = ctx.win.getComputedStyle(cur).backgroundColor;
                    if (bg && bg !== "rgba(0, 0, 0, 0)" && bg !== "transparent") return bg;
                    cur = cur.parentElement;
                  }}
                  return ctx.win.getComputedStyle(ctx.doc.body).backgroundColor;
                }};
                const readThemeAudit = () => {{
                  const bodyCs = ctx.win.getComputedStyle(ctx.doc.body);
                  const titleCs = ctx.win.getComputedStyle(ctx.doc.querySelector(".title"));
                  const descEl = ctx.doc.getElementById("strategy-desc");
                  const descCs = ctx.win.getComputedStyle(descEl);
                  const bodyBg = parseRgb(bodyCs.backgroundColor);
                  const titleFg = parseRgb(titleCs.color);
                  const descBg = parseRgb(effectiveBg(descEl));
                  const descFg = parseRgb(descCs.color);
                  return {{
                    themeAttr: ctx.doc.documentElement.getAttribute("data-theme"),
                    bodyBg: bodyCs.backgroundColor,
                    bodyColor: bodyCs.color,
                    titleContrast: bodyBg && titleFg ? contrast(titleFg, bodyBg) : 0,
                    descContrast: descBg && descFg ? contrast(descFg, descBg) : 0,
                    canvasCount: ctx.doc.querySelectorAll("canvas").length,
                  }};
                }};

                const nextFrame = () => new Promise((resolve) => ctx.win.requestAnimationFrame(resolve));
                const measureLens = () => {{
                  const lens = ctx.doc.querySelector(".glg-tabs-lens");
                  const active = ctx.doc.querySelector('#mode-tabs [aria-selected="true"]');
                  if (!lens || !active) return null;
                  const lr = lens.getBoundingClientRect();
                  const ar = active.getBoundingClientRect();
                  return {{
                    active: active.id,
                    dx: Math.round(lr.left - ar.left),
                    dy: Math.round(lr.top - ar.top),
                    dw: Math.round(lr.width - ar.width),
                    dh: Math.round(lr.height - ar.height),
                  }};
                }};
                const waitLensSettled = async (maxFrames = 160) => {{
                  let stable = 0;
                  for (let i = 0; i < maxFrames; i++) {{
                    await nextFrame();
                    const m = measureLens();
                    const st = GLG && GLG.getEngineStats ? GLG.getEngineStats() : null;
                    const aligned = m && Math.abs(m.dx) <= 1 && Math.abs(m.dy) <= 1 && Math.abs(m.dw) <= 1 && Math.abs(m.dh) <= 1;
                    const idle = !st || (st.isIdle && !st.rafActive);
                    if (aligned && idle) {{
                      stable += 1;
                      if (stable >= 2) {{
                        return {{ canvasCount: ctx.doc.querySelectorAll("canvas").length, ...m, idle, frames: i + 1 }};
                      }}
                    }} else {{
                      stable = 0;
                    }}
                  }}
                  const st = GLG && GLG.getEngineStats ? GLG.getEngineStats() : null;
                  return {{
                    canvasCount: ctx.doc.querySelectorAll("canvas").length,
                    ...measureLens(),
                    idle: !st || (st.isIdle && !st.rafActive),
                    frames: maxFrames,
                  }};
                }};
                const waitEngineIdle = async (maxFrames = 120) => {{
                  for (let i = 0; i < maxFrames; i++) {{
                    const st = GLG && GLG.getEngineStats ? GLG.getEngineStats() : null;
                    if (!st || (st.isIdle && !st.rafActive)) return st;
                    await nextFrame();
                  }}
                  return GLG && GLG.getEngineStats ? GLG.getEngineStats() : null;
                }};

                await waitEngineIdle(60);
                const lightAudit = readThemeAudit();

                // Keyboard navigation on #mode-tabs + focus retention + travelling-lens settlement (Quick, High, Max)
                const tabQuick = ctx.doc.getElementById("tab-quick");
                tabQuick.focus();
                ctx.pressKey(tabQuick, "ArrowRight");
                await nextFrame();
                await nextFrame();
                const afterArrowRight = {{
                  activeId: ctx.doc.activeElement ? ctx.doc.activeElement.id : null,
                  selectedTab: ctx.doc.querySelector('#mode-tabs [aria-selected="true"]')?.id,
                  seats: ctx.doc.querySelectorAll(".roster-pill").length,
                  liveText: ctx.doc.getElementById("live-announcer").textContent,
                }};
                const lensHigh = await waitLensSettled();

                ctx.pressKey(ctx.doc.activeElement, "End");
                await nextFrame();
                await nextFrame();
                const afterEnd = {{
                  activeId: ctx.doc.activeElement ? ctx.doc.activeElement.id : null,
                  selectedTab: ctx.doc.querySelector('#mode-tabs [aria-selected="true"]')?.id,
                  seats: ctx.doc.querySelectorAll(".roster-pill").length,
                  liveText: ctx.doc.getElementById("live-announcer").textContent,
                }};
                const lensMax = await waitLensSettled();

                ctx.pressKey(ctx.doc.activeElement, "Home");
                await nextFrame();
                await nextFrame();
                const afterHome = {{
                  activeId: ctx.doc.activeElement ? ctx.doc.activeElement.id : null,
                  selectedTab: ctx.doc.querySelector('#mode-tabs [aria-selected="true"]')?.id,
                  seats: ctx.doc.querySelectorAll(".roster-pill").length,
                  liveText: ctx.doc.getElementById("live-announcer").textContent,
                }};
                const lensQuick = await waitLensSettled();

                // Card keyboard toggle retains focus on card
                const firstCard = ctx.doc.querySelector('.card[data-base-id="gemini-test-2"]');
                firstCard.focus();
                ctx.pressKey(firstCard, " ");
                await nextFrame();
                await nextFrame();
                const cardFocusRetained = ctx.doc.activeElement === firstCard;
                const cardAriaChecked = firstCard.getAttribute("aria-checked");

                // Switch to dark via host-context-changed (full hostContext)
                ctx.sendHostContext({_js_json(DARK_HOST_CONTEXT)});
                await ctx.sleep(100);
                await waitEngineIdle(60);
                const darkAudit = readThemeAudit();

                // Theme-only light switch
                ctx.sendHostContext({{ theme: "light" }});
                await ctx.sleep(100);
                await waitEngineIdle(60);
                const lightOnlyAudit = readThemeAudit();

                // Theme-only dark switch
                ctx.sendHostContext({{ theme: "dark" }});
                await ctx.sleep(100);
                const engineStats = await waitEngineIdle(60);
                const darkOnlyAudit = readThemeAudit();
                const opticalTier = GLG && GLG.getOpticalTier ? GLG.getOpticalTier() : null;

                // Section 4 audit: no glass-on-glass, no stacking-context traps on glass ancestors, >=8px standalone gaps
                const glassSelectors = '.glg-tabs-lens, .glg-btn[data-glg-glass], [data-glg-glass]';
                const glassEls = Array.from(ctx.doc.querySelectorAll(glassSelectors));
                let nestedGlassCount = 0;
                const stackingTraps = [];
                for (const g of glassEls) {{
                  if (g.parentElement && g.parentElement.closest(glassSelectors)) {{
                    nestedGlassCount++;
                  }}
                  let cur = g.parentElement;
                  while (cur && cur !== ctx.doc.body && cur !== ctx.doc.documentElement) {{
                    const cs = ctx.win.getComputedStyle(cur);
                    if (
                      cs.isolation === "isolate" ||
                      cs.zIndex === "0" ||
                      (cs.transform && cs.transform !== "none") ||
                      (cs.opacity && Number(cs.opacity) < 1)
                    ) {{
                      stackingTraps.push({{
                        glassId: g.id || g.className,
                        ancestor: cur.id || cur.className || cur.tagName,
                        isolation: cs.isolation,
                        zIndex: cs.zIndex,
                        transform: cs.transform,
                        opacity: cs.opacity,
                      }});
                    }}
                    cur = cur.parentElement;
                  }}
                }}

                // Standalone toolbar buttons gap >= 8px
                const toolbarBtns = Array.from(ctx.doc.querySelectorAll(".toolbar .toolbar-group:first-child button"))
                  .filter((b) => !b.hidden);
                let minBtnGap = 999;
                for (let i = 1; i < toolbarBtns.length; i++) {{
                  const prev = toolbarBtns[i - 1].getBoundingClientRect();
                  const cur = toolbarBtns[i].getBoundingClientRect();
                  if (Math.abs(prev.top - cur.top) < 6) {{
                    minBtnGap = Math.min(minBtnGap, cur.left - prev.right);
                  }}
                }}

                // Wide viewport overflow check
                const wideOverflow = ctx.doc.documentElement.scrollWidth - ctx.doc.documentElement.clientWidth;

                // A blocked Launch button turns matte: no lens behind its muted label, and the lens returns after
                const launchBtn = ctx.doc.getElementById("btn-launch");
                const waitLaunchLens = async (expected) => {{
                  for (let i = 0; i < 120; i++) {{
                    if (launchBtn.hasAttribute("data-glg-webgl-active") === expected) break;
                    await nextFrame();
                  }}
                  return launchBtn.hasAttribute("data-glg-webgl-active");
                }};
                ctx.doc.getElementById("btn-clear").click();
                const blockedLaunch = {{ disabled: launchBtn.disabled, lens: await waitLaunchLens(false) }};
                ctx.doc.getElementById("btn-reset-mode").click();
                const readyLaunch = {{ disabled: launchBtn.disabled, lens: await waitLaunchLens(true) }};

                // Verify Launch suspends WebGL2 canvas/context while collapsed, and Edit roster restores it
                ctx.doc.getElementById("btn-launch").click();
                await ctx.sleep(250);
                const launchedCanvasCount = ctx.doc.querySelectorAll("canvas").length;
                const launchedStats = GLG && GLG.getEngineStats ? GLG.getEngineStats() : null;
                ctx.doc.getElementById("btn-edit-roster").click();
                await ctx.sleep(200);
                await waitEngineIdle(60);
                const resumedCanvasCount = ctx.doc.querySelectorAll("canvas").length;
                const resumedLens = measureLens();

                // Clean teardown via ui/resource-teardown releases WebGL2 canvas, context, and snapshotter.
                const teardownRes = await ctx.sendHostRequest("ui/resource-teardown", {{}});
                await ctx.sleep(200);
                await waitEngineIdle(30);
                const framesAfterTeardown1 = GLG && GLG.getEngineStats ? GLG.getEngineStats().framesRendered : 0;
                await ctx.sleep(400);
                const canvasAfterTeardown = ctx.doc.querySelectorAll("canvas").length;
                const statsAfterTeardown = GLG && GLG.getEngineStats ? GLG.getEngineStats() : null;

                return {{
                  pingRes,
                  teardownRes,
                  opticalTier,
                  engineStats,
                  lightAudit,
                  darkAudit,
                  lightOnlyAudit,
                  darkOnlyAudit,
                  afterArrowRight,
                  afterEnd,
                  afterHome,
                  lensQuick,
                  lensHigh,
                  lensMax,
                  cardFocusRetained,
                  cardAriaChecked,
                  nestedGlassCount,
                  stackingTraps,
                  minBtnGap,
                  wideOverflow,
                  blockedLaunch,
                  readyLaunch,
                  launchedCanvasCount,
                  launchedStats,
                  resumedCanvasCount,
                  resumedLens,
                  canvasAfterTeardown,
                  framesAfterTeardown1,
                  statsAfterTeardown,
                }};
            """,
        )

        lens_results: dict[str, Any] = {
            "lensQuick": webgl_data["lensQuick"],
            "lensHigh": webgl_data["lensHigh"],
            "lensMax": webgl_data["lensMax"],
        }
        for res in lens_results.values():
            self.assertEqual(res["canvasCount"], 1)

        self.assertEqual(webgl_data["pingRes"], {})
        self.assertEqual(webgl_data["teardownRes"], {})
        self.assertEqual(webgl_data["opticalTier"], "webgl2")

        self.assertEqual(webgl_data["blockedLaunch"], {"disabled": True, "lens": False})
        self.assertEqual(webgl_data["readyLaunch"], {"disabled": False, "lens": True})

        # Launch suspends WebGL2 while collapsed; Edit roster restores canvas and aligned lens
        self.assertEqual(webgl_data["launchedCanvasCount"], 0)
        self.assertIsNotNone(webgl_data["launchedStats"])
        self.assertEqual(webgl_data["launchedStats"]["contextCount"], 0)
        self.assertEqual(webgl_data["launchedStats"]["surfaceCount"], 0)
        self.assertEqual(webgl_data["resumedCanvasCount"], 1)
        self.assertIsNotNone(webgl_data["resumedLens"])
        self.assertLessEqual(abs(webgl_data["resumedLens"]["dx"]), 1)

        # Single WebGL2 canvas invariant across interactions & theme switches; 0 after full teardown
        self.assertEqual(webgl_data["lightAudit"]["canvasCount"], 1)
        self.assertEqual(webgl_data["darkAudit"]["canvasCount"], 1)
        self.assertEqual(webgl_data["lightOnlyAudit"]["canvasCount"], 1)
        self.assertEqual(webgl_data["darkOnlyAudit"]["canvasCount"], 1)
        self.assertEqual(webgl_data["canvasAfterTeardown"], 0)
        self.assertIsNotNone(webgl_data["statsAfterTeardown"])
        self.assertEqual(webgl_data["statsAfterTeardown"]["contextCount"], 0)
        self.assertEqual(webgl_data["statsAfterTeardown"]["surfaceCount"], 0)
        self.assertFalse(
            webgl_data["statsAfterTeardown"]["rafActive"],
            f"Expected rafActive === false after teardown, got: {webgl_data['statsAfterTeardown']}",
        )
        self.assertEqual(
            webgl_data["statsAfterTeardown"]["framesRendered"],
            webgl_data["framesAfterTeardown1"],
            "Expected zero WebGL2 frames rendered after teardown",
        )

        # Settled travelling glass lens aligns cleanly with each active mode tab
        for key in ("lensQuick", "lensHigh", "lensMax"):
            lens = lens_results[key]
            self.assertIsNotNone(lens, f"Missing travelling lens measurement for {key}")
            self.assertTrue(lens["idle"], f"{key} did not settle to idle RAF: {lens}")
            self.assertLessEqual(abs(lens["dx"]), 1, f"{key} x-offset mismatch: {lens}")
            self.assertLessEqual(abs(lens["dy"]), 1, f"{key} y-offset mismatch: {lens}")
            self.assertLessEqual(abs(lens["dw"]), 1, f"{key} width mismatch: {lens}")
            self.assertLessEqual(abs(lens["dh"]), 1, f"{key} height mismatch: {lens}")

        # Idle RAF settles to false (0% idle GPU)
        self.assertIsNotNone(webgl_data["engineStats"])
        self.assertFalse(
            webgl_data["engineStats"]["rafActive"],
            f"Expected idle RAF settled (rafActive === false), got: {webgl_data['engineStats']}",
        )

        # Theme switching & WCAG AA >= 4.5:1 contrast in BOTH light and dark
        self.assertEqual(webgl_data["lightAudit"]["themeAttr"], "light")
        self.assertEqual(webgl_data["darkAudit"]["themeAttr"], "dark")
        self.assertEqual(webgl_data["lightOnlyAudit"]["themeAttr"], "light")
        self.assertEqual(webgl_data["darkOnlyAudit"]["themeAttr"], "dark")
        self.assertNotEqual(webgl_data["lightAudit"]["bodyBg"], webgl_data["darkAudit"]["bodyBg"])
        self.assertEqual(webgl_data["lightOnlyAudit"]["bodyBg"], webgl_data["lightAudit"]["bodyBg"])
        self.assertEqual(webgl_data["darkOnlyAudit"]["bodyBg"], webgl_data["darkAudit"]["bodyBg"])

        for label in ("lightAudit", "darkAudit"):
            self.assertGreaterEqual(
                webgl_data[label]["titleContrast"],
                4.5,
                f"Title contrast failed WCAG AA in {label}: {webgl_data[label]}",
            )
            self.assertGreaterEqual(
                webgl_data[label]["descContrast"],
                4.5,
                f"Strategy desc contrast failed WCAG AA in {label}: {webgl_data[label]}",
            )

        # Keyboard navigation & focus retention
        self.assertEqual(webgl_data["afterArrowRight"]["selectedTab"], "tab-high")
        self.assertEqual(webgl_data["afterArrowRight"]["activeId"], "tab-high")
        self.assertEqual(webgl_data["afterArrowRight"]["seats"], 3)
        self.assertIn("High", webgl_data["afterArrowRight"]["liveText"])

        self.assertEqual(webgl_data["afterEnd"]["selectedTab"], "tab-max")
        self.assertEqual(webgl_data["afterEnd"]["activeId"], "tab-max")
        self.assertEqual(webgl_data["afterEnd"]["seats"], 5)
        self.assertIn("Max", webgl_data["afterEnd"]["liveText"])

        self.assertEqual(webgl_data["afterHome"]["selectedTab"], "tab-quick")
        self.assertEqual(webgl_data["afterHome"]["activeId"], "tab-quick")
        self.assertEqual(webgl_data["afterHome"]["seats"], 3)
        self.assertIn("Quick", webgl_data["afterHome"]["liveText"])

        self.assertTrue(webgl_data["cardFocusRetained"])
        self.assertEqual(webgl_data["cardAriaChecked"], "true")

        # Section 4 layout & optical invariants
        self.assertEqual(webgl_data["nestedGlassCount"], 0)
        self.assertEqual(
            webgl_data["stackingTraps"],
            [],
            f"Found WebGL2 stacking-context traps on glass ancestors: {webgl_data['stackingTraps']}",
        )
        self.assertGreaterEqual(webgl_data["minBtnGap"], 7.5)
        self.assertLessEqual(webgl_data["wideOverflow"], 2)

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

        # 3. prefers-reduced-motion: reduce
        rm_data = self.harness.run_scenario(
            selector_html=self.selector_html,
            payload=self.default_payload,
            reduced_motion=True,
            scenario_js="""
                const GLG = ctx.win.GoogleLiquidGlass;
                ctx.doc.getElementById("tab-max").click();
                await ctx.waitFrames(2);
                ctx.doc.getElementById("tab-quick").click();
                await ctx.waitFrames(2);
                return {
                  mediaMatches: ctx.win.matchMedia("(prefers-reduced-motion: reduce)").matches,
                  glgReducedMotion: GLG && GLG.prefersReducedMotion ? GLG.prefersReducedMotion() : null,
                  activeTab: ctx.doc.querySelector('#mode-tabs [aria-selected="true"]')?.dataset.value,
                  seats: ctx.doc.querySelectorAll(".roster-pill").length,
                };
            """,
        )
        self.assertTrue(rm_data["mediaMatches"])
        self.assertTrue(rm_data["glgReducedMotion"])
        self.assertEqual(rm_data["activeTab"], "quick")
        self.assertEqual(rm_data["seats"], 3)

    def test_visual_screenshots_render_cleanly(self) -> None:
        export_dir = os.environ.get("ENTROPY_SWARM_SELECTOR_SCREENSHOT_DIR", "").strip()
        if export_dir:
            self._render_all_screenshots(Path(export_dir))
        else:
            with tempfile.TemporaryDirectory(prefix="selector-shots-") as tmpdir:
                self._render_all_screenshots(Path(tmpdir))

    def _render_all_screenshots(self, out_dir: Path) -> None:
        wait_settled_js = """
            await ctx.waitForHeightSync(3000);
            const glg = ctx.win.GoogleLiquidGlass;
            const waitRealRaf = () => new Promise((resolve) => {
              let done = false;
              let keepAlive = 0;
              let guard = 0;
              const finish = () => {
                if (done) return;
                done = true;
                if (keepAlive) clearInterval(keepAlive);
                if (guard) clearTimeout(guard);
                resolve();
              };
              keepAlive = setInterval(() => {}, 16);
              guard = setTimeout(finish, 2000);
              ctx.win.requestAnimationFrame(finish);
            });
            for (let i = 0; i < 120; i++) {
              const lens = ctx.doc.querySelector(".glg-tabs-lens");
              const active = ctx.doc.querySelector('#mode-tabs [aria-selected="true"]');
              const st = glg && glg.getEngineStats ? glg.getEngineStats() : null;
              let aligned = true;
              if (lens && active) {
                const lr = lens.getBoundingClientRect();
                const ar = active.getBoundingClientRect();
                aligned = Math.abs(lr.left - ar.left) <= 1 && Math.abs(lr.width - ar.width) <= 1 && Math.abs(lr.top - ar.top) <= 1 && Math.abs(lr.height - ar.height) <= 1;
              }
              const idle = !st || (st.isIdle && !st.rafActive);
              if (aligned && idle) break;
              await waitRealRaf();
            }
            await ctx.waitForHeightSync(3000);
        """
        shots = [
            (
                "after-light-quick.png",
                dict(
                    selector_html=self.selector_html,
                    payload=self.default_payload,
                    scenario_js=wait_settled_js + " return {};",
                    width=920,
                    height=920,
                    virtual_time_budget_ms=9000,
                    host_context=LIGHT_HOST_CONTEXT,
                    canvas_bg="#f1f3f5",
                    card_border="#d4d4d8",
                ),
            ),
            (
                "after-dark-quick.png",
                dict(
                    selector_html=self.selector_html,
                    payload=self.default_payload,
                    scenario_js=wait_settled_js + " return {};",
                    width=920,
                    height=920,
                    virtual_time_budget_ms=9000,
                    host_context=DARK_HOST_CONTEXT,
                    canvas_bg="#090b0f",
                    card_border="#262b36",
                ),
            ),
            (
                "after-light-quick-validation.png",
                dict(
                    selector_html=self.selector_html,
                    payload=self.default_payload,
                    scenario_js=(
                        'ctx.doc.querySelector(\'.card[data-base-id="gpt-test-1"]\').click(); await ctx.waitFrames(2);'
                        + wait_settled_js
                        + " return {};"
                    ),
                    width=920,
                    height=960,
                    virtual_time_budget_ms=9000,
                    host_context=LIGHT_HOST_CONTEXT,
                    canvas_bg="#f1f3f5",
                    card_border="#d4d4d8",
                ),
            ),
            (
                "after-light-high.png",
                dict(
                    selector_html=self.selector_html,
                    payload=self.default_payload,
                    scenario_js='ctx.doc.getElementById("tab-high").click();' + wait_settled_js + " return {};",
                    width=920,
                    height=920,
                    virtual_time_budget_ms=9000,
                    host_context=LIGHT_HOST_CONTEXT,
                    canvas_bg="#f1f3f5",
                    card_border="#d4d4d8",
                ),
            ),
            (
                "after-light-max.png",
                dict(
                    selector_html=self.selector_html,
                    payload=self.default_payload,
                    scenario_js='ctx.doc.getElementById("tab-max").click();' + wait_settled_js + " return {};",
                    width=920,
                    height=960,
                    virtual_time_budget_ms=9000,
                    host_context=LIGHT_HOST_CONTEXT,
                    canvas_bg="#f1f3f5",
                    card_border="#d4d4d8",
                ),
            ),
            (
                "after-dark-max-validation.png",
                dict(
                    selector_html=self.selector_html,
                    payload=self.default_payload,
                    scenario_js=(
                        'ctx.doc.getElementById("btn-clear").click(); await ctx.waitFrames(2);'
                        'ctx.doc.querySelector(\'.card[data-base-id="gemini-test-1"]\').click(); await ctx.waitFrames(2);'
                        'ctx.doc.getElementById("tab-max").click();'
                        + wait_settled_js
                        + " return {};"
                    ),
                    width=920,
                    height=960,
                    virtual_time_budget_ms=9000,
                    host_context=DARK_HOST_CONTEXT,
                    canvas_bg="#090b0f",
                    card_border="#262b36",
                ),
            ),
            (
                "after-light-narrow.png",
                dict(
                    selector_html=self.selector_html,
                    payload=self.default_payload,
                    scenario_js=wait_settled_js + " return {};",
                    width=420,
                    height=1480,
                    virtual_time_budget_ms=9000,
                    host_context=LIGHT_HOST_CONTEXT,
                    canvas_bg="#f1f3f5",
                    card_border="#d4d4d8",
                    frame_padding=10,
                    frame_width=380,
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

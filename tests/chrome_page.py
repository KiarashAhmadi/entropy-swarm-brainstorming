"""Real-time headless Chrome for tests that need real pointer input, live frames, and pixels.

Speaks the DevTools protocol over --remote-debugging-pipe, so it needs nothing beyond the
standard library.
"""

from __future__ import annotations

import base64
import json
import os
import select
import struct
import subprocess
import tempfile
import time
import zlib
from pathlib import Path
from typing import Any

CHROME_BIN = Path(os.environ.get("CHROME_BIN", "/usr/bin/google-chrome"))


class Pixels:
    """An 8-bit RGB or RGBA PNG, decoded, or the x, y, width, height part of it in `box`."""

    def __init__(self, png: bytes, box: tuple[int, int, int, int] | None = None) -> None:
        self.png = png
        pos, idat = 8, b""
        while pos < len(png):
            size, kind = struct.unpack(">I4s", png[pos : pos + 8])
            chunk = png[pos + 8 : pos + 8 + size]
            if kind == b"IHDR":
                self.width, self.height, depth, color, _, _, interlace = struct.unpack(">IIBBBBB", chunk)
                if depth != 8 or color not in (2, 6) or interlace:
                    raise ValueError("unsupported PNG layout")
                self._bpp = 3 if color == 2 else 4
            elif kind == b"IDAT":
                idat += chunk
            pos += size + 12

        raw, stride, bpp = zlib.decompress(idat), self.width * self._bpp, self._bpp
        self._rows: list[bytearray] = []
        prev = bytearray(stride)
        left, top, self.width, self.height = box or (0, 0, self.width, self.height)
        # Each row depends on the one above it, so decoding starts at the top and stops after the box.
        for y in range(top + self.height):
            start = y * (stride + 1)
            mode, row = raw[start], bytearray(raw[start + 1 : start + 1 + stride])
            if mode:
                for i in range(stride):
                    a = row[i - bpp] if i >= bpp else 0
                    b = prev[i]
                    if mode == 1:
                        add = a
                    elif mode == 2:
                        add = b
                    elif mode == 3:
                        add = (a + b) // 2
                    else:
                        c = prev[i - bpp] if i >= bpp else 0
                        pa, pb, pc = abs(b - c), abs(a - c), abs(a + b - 2 * c)
                        add = a if pa <= pb and pa <= pc else b if pb <= pc else c
                    row[i] = (row[i] + add) & 255
            if y >= top:
                self._rows.append(row[left * bpp : (left + self.width) * bpp])
            prev = row

    def at(self, x: int, y: int) -> tuple[int, int, int]:
        i = x * self._bpp
        r, g, b = self._rows[y][i : i + 3]
        return r, g, b


class ChromePage:
    """One headless Chrome tab. JavaScript runs with `win` and `doc` bound to the app's iframe."""

    def __init__(self, url: str, *, width: int = 920, height: int = 1100, scale: int = 2, touch: bool = False) -> None:
        self._profile = tempfile.TemporaryDirectory(prefix="chrome-pipe-", ignore_cleanup_errors=True)
        to_chrome_r, self._out = os.pipe()
        self._in, from_chrome_w = os.pipe()

        def wire_pipe() -> None:
            # Chrome reads commands on fd 3 and writes replies on fd 4.
            r, w = os.dup(to_chrome_r), os.dup(from_chrome_w)
            os.dup2(r, 3)
            os.dup2(w, 4)

        self._proc = subprocess.Popen(
            [
                str(CHROME_BIN),
                "--headless",
                "--remote-debugging-pipe",
                f"--user-data-dir={self._profile.name}",
                "--no-first-run",
                "about:blank",
            ],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            preexec_fn=wire_pipe,
            close_fds=False,
        )
        os.close(to_chrome_r)
        os.close(from_chrome_w)
        self._buffer = b""
        self._next_id = 0
        self._session: str | None = None
        self._scale = scale

        try:
            targets = self.send("Target.getTargets")["targetInfos"]
            page = next(t for t in targets if t["type"] == "page")
            self._session = self.send(
                "Target.attachToTarget", targetId=page["targetId"], flatten=True
            )["sessionId"]
            self.send(
                "Emulation.setDeviceMetricsOverride",
                width=width, height=height, deviceScaleFactor=scale, mobile=touch,
            )
            if touch:
                self.send("Emulation.setTouchEmulationEnabled", enabled=True)
            self.send("Page.navigate", url=url)
            self.wait_until("doc && !doc.getElementById('view-selector').hidden")
        except BaseException:
            self.close()
            raise

    def __enter__(self) -> "ChromePage":
        return self

    def __exit__(self, *exc: Any) -> None:
        self.close()

    def close(self) -> None:
        self._proc.kill()
        self._proc.wait(timeout=10)
        os.close(self._out)
        os.close(self._in)
        self._profile.cleanup()

    def send(self, method: str, **params: Any) -> dict[str, Any]:
        self._next_id += 1
        msg: dict[str, Any] = {"id": self._next_id, "method": method, "params": params}
        if self._session:
            msg["sessionId"] = self._session
        os.write(self._out, json.dumps(msg).encode() + b"\0")
        deadline = time.monotonic() + 30
        while True:
            while b"\0" in self._buffer:
                raw, self._buffer = self._buffer.split(b"\0", 1)
                reply = json.loads(raw)
                if reply.get("id") == self._next_id:
                    if "error" in reply:
                        raise AssertionError(f"{method}: {reply['error']}")
                    return reply["result"]
            if not select.select([self._in], [], [], max(0, deadline - time.monotonic()))[0]:
                raise AssertionError(f"{method} timed out")
            data = os.read(self._in, 1 << 20)
            if not data:
                raise AssertionError("Chrome exited")
            self._buffer += data

    def js(self, body: str) -> Any:
        """Run an async function body and return its JSON-serializable result."""
        res = self.send(
            "Runtime.evaluate",
            expression=(
                "(async () => { const frame = document.getElementById('app-frame');"
                " const win = frame && frame.contentWindow, doc = frame && frame.contentDocument;"
                " const sleep = (ms) => new Promise((r) => setTimeout(r, ms));"
                f" {body} }})()"
            ),
            awaitPromise=True,
            returnByValue=True,
        )
        if "exceptionDetails" in res:
            raise AssertionError(res["exceptionDetails"])
        return res["result"].get("value")

    def wait_until(self, condition: str, timeout: float = 15) -> None:
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            try:
                if self.js(f"return Boolean({condition});"):
                    return
            except AssertionError:
                pass  # The page is still loading
            time.sleep(0.05)
        raise AssertionError(f"Timed out waiting for: {condition}")

    def settle(self) -> None:
        """Wait until every spring and transition has come to rest."""
        self.js(
            """
            let last = "", still = 0;
            for (let i = 0; i < 100 && still < 4; i++) {
              await sleep(40);
              const now = [...doc.querySelectorAll(".glass, .light")].map((g) => g.style.cssText).join() + frame.style.height;
              still = now === last && doc.getAnimations().length === 0 ? still + 1 : 0;
              last = now;
            }
            """
        )

    def emulate(self, **features: str) -> None:
        self.send(
            "Emulation.setEmulatedMedia",
            features=[{"name": k.replace("_", "-"), "value": v} for k, v in features.items()],
        )

    def box(self, selector: str) -> tuple[float, float, float, float]:
        """x, y, width, height in page coordinates."""
        return tuple(self.js(
            f"const a = frame.getBoundingClientRect(), b = doc.querySelector({json.dumps(selector)}).getBoundingClientRect();"
            " return [a.x + frame.clientLeft + b.x, a.y + frame.clientTop + b.y, b.width, b.height];"
        ))

    def mouse(self, kind: str, x: float, y: float) -> None:
        button = {} if kind == "mouseMoved" else {"button": "left", "clickCount": 1}
        self.send("Input.dispatchMouseEvent", type=kind, x=x, y=y, **button)

    def capture(self, box: tuple[float, float, float, float] | None = None) -> Pixels:
        """The pixels on screen, or the part of them inside `box`.

        Always captures the whole viewport: clipping in Chrome can drop backdrop filters that the
        clip cuts through, which would hide the very thing these tests look at.
        """
        png = base64.b64decode(self.send("Page.captureScreenshot", format="png")["data"])
        return Pixels(png, tuple(round(v * self._scale) for v in box) if box else None)

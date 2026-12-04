#!/usr/bin/env python3
"""Serve the Relay landing page and extension zip download."""
from __future__ import annotations

import io
import os
import sys
import zipfile
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse

ROOT = Path(__file__).resolve().parent
EXT = ROOT.parent / "extension"
PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8765
HOST = os.environ.get("RELAY_HOST", "127.0.0.1")


def build_extension_zip(store_root: bool = False) -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        for path in EXT.rglob("*"):
            if not path.is_file():
                continue
            rel = path.relative_to(EXT)
            # Chrome Web Store needs manifest.json at zip root
            arc = rel if store_root else Path("extension") / rel
            zf.write(path, arc.as_posix())
    return buf.getvalue()


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT), **kwargs)

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def do_GET(self):
        path = urlparse(self.path).path.rstrip("/") or "/"

        if path in ("/relay-extension.zip", "/download", "/relay-chrome-store.zip"):
            if not EXT.is_dir():
                self.send_error(404, "extension folder missing")
                return
            # Store package = files at zip root (manifest.json top-level)
            store = path.endswith("relay-chrome-store.zip")
            body = build_extension_zip(store_root=store)
            name = "relay-chrome-store.zip" if store else "relay-by-devkartikey.zip"
            self.send_response(200)
            self.send_header("Content-Type", "application/zip")
            self.send_header("Content-Disposition", f'attachment; filename="{name}"')
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return

        if path == "/extension-icon.png":
            icon = EXT / "icons" / "icon128.png"
            if not icon.is_file():
                self.send_error(404, "icon missing")
                return
            data = icon.read_bytes()
            self.send_response(200)
            self.send_header("Content-Type", "image/png")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)
            return

        return super().do_GET()

    def log_message(self, fmt, *args):
        sys.stderr.write("%s - %s\n" % (self.address_string(), fmt % args))


def main():
    if not EXT.is_dir():
        print(f"Missing extension folder: {EXT}", file=sys.stderr)
        sys.exit(1)
    server = ThreadingHTTPServer((HOST, PORT), Handler)
    print(f"Relay landing  → http://{HOST}:{PORT}/")
    print(f"Download zip   → http://{HOST}:{PORT}/relay-extension.zip")
    print("Ctrl+C to stop")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nStopped.")


if __name__ == "__main__":
    main()

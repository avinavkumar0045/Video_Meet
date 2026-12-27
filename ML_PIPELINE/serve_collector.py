"""Serve only the webcam collector assets on the local loopback interface."""

import argparse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

PIPELINE_DIR = Path(__file__).resolve().parent
FRONTEND_DIR = PIPELINE_DIR.parent / "FRONTEND"

ASSETS = {
    "/": (PIPELINE_DIR / "data_collector.html", "text/html; charset=utf-8"),
    "/data_collector.html": (PIPELINE_DIR / "data_collector.html", "text/html; charset=utf-8"),
    "/data_collector.mjs": (PIPELINE_DIR / "data_collector.mjs", "text/javascript; charset=utf-8"),
    "/landmarkPreprocess.js": (FRONTEND_DIR / "src/utils/landmarkPreprocess.js", "text/javascript; charset=utf-8"),
    "/temporalSampler.js": (FRONTEND_DIR / "src/utils/temporalSampler.js", "text/javascript; charset=utf-8"),
    "/labels.json": (FRONTEND_DIR / "public/model/labels.json", "application/json; charset=utf-8"),
}


def resolve_asset(request_path):
    return ASSETS.get(urlsplit(request_path).path)


class CollectorHandler(BaseHTTPRequestHandler):
    def do_GET(self):
        asset = resolve_asset(self.path)
        if asset is None:
            self.send_error(404)
            return
        path, content_type = asset
        try:
            content = path.read_bytes()
        except OSError:
            self.send_error(404)
            return
        self.send_response(200)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(content)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        self.wfile.write(content)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Serve the consent-based webcam collector locally.")
    parser.add_argument("--port", type=int, default=8001)
    args = parser.parse_args()
    with ThreadingHTTPServer(("127.0.0.1", args.port), CollectorHandler) as server:
        print(f"Collector ready at http://127.0.0.1:{args.port}/", flush=True)
        server.serve_forever()

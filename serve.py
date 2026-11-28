"""Static file server for local development that tells the browser never to cache.

`python -m http.server` sends no cache headers, so browsers keep stale ES modules after edits.
Run from this folder:  python serve.py [port]
"""
import sys
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer


class NoCacheHandler(SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()


if __name__ == "__main__":
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8000
    print(f"Serving on http://localhost:{port}/ (no-store)")
    ThreadingHTTPServer(("", port), NoCacheHandler).serve_forever()

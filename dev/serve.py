#!/usr/bin/env python3
"""Dev server for the integration harness.

Exists for one reason: the browser aggressively caches the extension's
scripts, so editing a file and reloading silently re-runs the old code. That
turns a failing test green, which is the worst possible failure mode for a
test harness. Everything is served with no-store.

    python3 dev/serve.py [port]       # from the repo root
"""
import sys
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer


class NoCacheHandler(SimpleHTTPRequestHandler):
    # The .xpi is served as a plain download. Handing Firefox an
    # x-xpinstall type makes it try to install straight away, which an
    # unsigned build cannot do, and it reports that as the file being
    # corrupt, which it is not.
    extensions_map = {**SimpleHTTPRequestHandler.extensions_map,
                      '.xpi': 'application/octet-stream'}

    def end_headers(self):
        self.send_header("Cache-Control", "no-store, must-revalidate")
        self.send_header("Pragma", "no-cache")
        self.send_header("Expires", "0")
        super().end_headers()

    def log_message(self, *args):
        pass


if __name__ == "__main__":
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8731
    print(f"harness: http://127.0.0.1:{port}/dev/harness.html")
    ThreadingHTTPServer(("127.0.0.1", port), partial(NoCacheHandler)).serve_forever()

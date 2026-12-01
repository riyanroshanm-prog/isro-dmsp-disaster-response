"""Zero-dependency local HTTP server for ISRO DMSP Agentic Disaster Response System."""

import functools
import http.server
import os
import socketserver
import sys
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent


class EsModuleHandler(http.server.SimpleHTTPRequestHandler):
    extensions_map = {
        **http.server.SimpleHTTPRequestHandler.extensions_map,
        '.js': 'application/javascript; charset=utf-8',
        '.mjs': 'application/javascript; charset=utf-8',
        '.css': 'text/css; charset=utf-8',
        '.geojson': 'application/geo+json; charset=utf-8',
        '.html': 'text/html; charset=utf-8',
    }

    def end_headers(self):
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.send_header('Cache-Control', 'no-cache')
        super().end_headers()


def main():
    port = int(os.environ.get('APP_PORT', sys.argv[1] if len(sys.argv) > 1 else 4173))
    host = os.environ.get('APP_HOST', '127.0.0.1')
    handler = functools.partial(EsModuleHandler, directory=str(ROOT_DIR))

    with socketserver.ThreadingTCPServer((host, port), handler) as httpd:
        httpd.allow_reuse_address = True
        print(f'ISRO DMSP Disaster Response server listening at http://{host}:{port}')
        print('Press Ctrl+C to stop.')
        try:
            httpd.serve_forever()
        except KeyboardInterrupt:
            print('\nServer stopped.')


if __name__ == '__main__':
    main()

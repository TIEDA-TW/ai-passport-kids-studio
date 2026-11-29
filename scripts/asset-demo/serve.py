# -*- coding: utf-8 -*-
"""素材示範截圖工具的本機靜態伺服器（只在驗收美術時手動使用；正式建置與測試都不需要它）

用法：
    npx vite build --config scripts/asset-demo/vite.config.ts --outDir <暫存資料夾> --emptyOutDir
    python scripts/asset-demo/serve.py <暫存資料夾> [輸出資料夾，預設 docs/asset-sheet]
    然後用瀏覽器開 http://127.0.0.1:5311/scripts/asset-demo/index.html

頁面會用真正的模擬器跑 6 個內建範本與「內建 vs 組合器」對照畫面，並把 240×320 畫面以 POST /__save 存成 PNG。
全部存完後頁面會呼叫 /__quit，伺服器自動結束。只綁定 127.0.0.1。
"""
import os
import re
import sys
import threading
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

SITE = os.path.abspath(sys.argv[1])
OUT = os.path.abspath(sys.argv[2] if len(sys.argv) > 2 else os.path.join(os.path.dirname(__file__), '..', '..', 'docs', 'asset-sheet'))


class Handler(SimpleHTTPRequestHandler):
    extensions_map = {**SimpleHTTPRequestHandler.extensions_map, '.mjs': 'text/javascript', '.wasm': 'application/wasm', '.js': 'text/javascript'}

    def do_POST(self):
        url = urlparse(self.path)
        length = int(self.headers.get('Content-Length', '0') or 0)
        body = self.rfile.read(length) if length else b''
        if url.path == '/__save':
            name = parse_qs(url.query).get('name', ['out.bin'])[0]
            if not re.fullmatch(r'[A-Za-z0-9_.-]{1,80}', name):
                self.send_error(400)
                return
            os.makedirs(OUT, exist_ok=True)
            with open(os.path.join(OUT, name), 'wb') as f:
                f.write(body)
            self.send_response(204)
            self.end_headers()
        elif url.path == '/__quit':
            self.send_response(204)
            self.end_headers()
            threading.Thread(target=self.server.shutdown, daemon=True).start()
        else:
            self.send_error(404)

    def log_message(self, *args):
        pass


if __name__ == '__main__':
    server = ThreadingHTTPServer(('127.0.0.1', 5311), partial(Handler, directory=SITE))
    print('serving', SITE, '→ saving to', OUT)
    server.serve_forever()

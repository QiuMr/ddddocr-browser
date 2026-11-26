# 本地测试服务器：静态文件 + 接收页面回报
import http.server, socketserver, json, os, sys

ROOT = r"C:\ddddocr_min\browser_ort"
REPORT = os.path.join(ROOT, "report.json")

class H(http.server.SimpleHTTPRequestHandler):
    extensions_map = {
        **http.server.SimpleHTTPRequestHandler.extensions_map,
        '.mjs': 'text/javascript',
        '.js': 'text/javascript',
        '.wasm': 'application/wasm',
        '.onnx': 'application/octet-stream',
        '.f32': 'application/octet-stream',
    }
    def __init__(self, *a, **kw):
        super().__init__(*a, directory=ROOT, **kw)
    def do_POST(self):
        try:
            n = int(self.headers.get('Content-Length', 0))
            body = self.rfile.read(n).decode('utf-8', 'replace')
            data = json.loads(body)
            with open(REPORT, 'w', encoding='utf-8') as f:
                json.dump(data, f, ensure_ascii=False, indent=2)
            print("=== REPORT ===", flush=True)
            print(json.dumps(data, ensure_ascii=False, indent=2), flush=True)
        except Exception as e:
            print("report error:", e, flush=True)
        self.send_response(200)
        self.send_header('Access-Control-Allow-Origin', '*')
        self.end_headers()
        self.wfile.write(b'ok')
    def end_headers(self):
        self.send_header('Access-Control-Allow-Origin', '*')
        self.send_header('Cache-Control', 'no-store')
        self.send_header('Cross-Origin-Opener-Policy', 'same-origin')
        self.send_header('Cross-Origin-Embedder-Policy', 'require-corp')
        self.send_header('Cross-Origin-Resource-Policy', 'same-origin')
        super().end_headers()
    def log_message(self, fmt, *a):
        pass

socketserver.TCPServer.allow_reuse_address = True
port = int(sys.argv[1]) if len(sys.argv) > 1 else 8123
with socketserver.ThreadingTCPServer(('127.0.0.1', port), H) as srv:
    print(f"serving {ROOT} on http://127.0.0.1:{port}", flush=True)
    srv.serve_forever()

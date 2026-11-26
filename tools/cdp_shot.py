"""用 CDP 在任意时刻截图（--screenshot 只在加载瞬间截，截不到推理完成后的界面）。

用法：
  # 跑测试页，等推理完成后截图
  python cdp_shot.py --page http://127.0.0.1:8153/captcha_test.html --wait 12 --out shot.png --size 900x520

  # 先跑测试页把统计喂出来，再打开 popup 截图
  python cdp_shot.py --page http://127.0.0.1:8153/captcha_test.html --wait 14 ^
         --open chrome-extension://<id>/popup.html --then-wait 4 --out popup.png --size 340x760
"""
import argparse, base64, json, os, shutil, subprocess, tempfile, time, urllib.parse, urllib.request

EDGE = r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"


def targets(port):
    try:
        raw = urllib.request.urlopen(f"http://127.0.0.1:{port}/json/list", timeout=2).read()
        return json.loads(raw)
    except Exception:
        return []


def wait_target(port, needle, timeout=25, kind="page"):
    end = time.time() + timeout
    while time.time() < end:
        for t in targets(port):
            if t.get("type") == kind and needle in (t.get("url") or ""):
                return t["webSocketDebuggerUrl"]
        time.sleep(0.4)
    raise SystemExit(f"找不到目标页面：{needle}")


def open_tab(port, url):
    q = f"http://127.0.0.1:{port}/json/new?{urllib.parse.quote(url, safe=':/?=&')}"
    for method in ("PUT", "GET"):
        try:
            req = urllib.request.Request(q, method=method)
            return json.loads(urllib.request.urlopen(req, timeout=5).read())
        except Exception:
            continue
    return None


def cdp(url, expr_list):
    import websocket
    ws = websocket.create_connection(url, timeout=30, max_size=64 * 1024 * 1024)
    out = {}
    for expr in expr_list:
        ws.send(json.dumps(expr))
        while True:
            msg = json.loads(ws.recv())
            if msg.get("id") == expr["id"]:
                out[expr["method"]] = msg
                break
    ws.close()
    return out


def shoot(ws_url, out, w, h, scale):
    res = cdp(ws_url, [
        {"id": 1, "method": "Emulation.setDeviceMetricsOverride",
         "params": {"width": w, "height": h, "deviceScaleFactor": scale, "mobile": False}},
        {"id": 2, "method": "Page.captureScreenshot",
         "params": {"format": "png", "captureBeyondViewport": False}},
    ])
    data = res["Page.captureScreenshot"]["result"]["data"]
    with open(out, "wb") as f:
        f.write(base64.b64decode(data))
    print("saved", out, os.path.getsize(out), "bytes")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--page", required=True, help="先打开的页面")
    ap.add_argument("--wait", type=float, default=10)
    ap.add_argument("--open", default="", help="等待之后再新开的页面（截它）")
    ap.add_argument("--then-wait", type=float, default=4)
    ap.add_argument("--out", required=True)
    ap.add_argument("--size", default="900x700")
    ap.add_argument("--scale", type=float, default=2.0)
    ap.add_argument("--port", type=int, default=9223)
    ap.add_argument("--ext", default=r"C:\ddddocr_min\browser_ort\ext")
    ap.add_argument("--profile", default="")
    a = ap.parse_args()

    w, h = [int(x) for x in a.size.lower().split("x")]
    prof = a.profile or tempfile.mkdtemp(prefix="cdp_prof_")
    args = [EDGE, "--headless=new", "--no-first-run", "--no-default-browser-check",
            f"--remote-debugging-port={a.port}", f"--user-data-dir={prof}",
            f"--window-size={w},{h}"]
    if a.ext:
        args += [f"--disable-extensions-except={a.ext}", f"--load-extension={a.ext}"]
    args.append(a.page)
    proc = subprocess.Popen(args, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)

    try:
        wait_target(a.port, a.page.split("//")[-1][:40])
        time.sleep(a.wait)
        if a.open:
            open_tab(a.port, a.open)
            time.sleep(a.then_wait)
            ws_url = wait_target(a.port, a.open.split("//")[-1])
        else:
            ws_url = wait_target(a.port, a.page.split("//")[-1][:40])
        shoot(ws_url, a.out, w, h, a.scale)
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=5)
        except Exception:
            proc.kill()
        if not a.profile:
            shutil.rmtree(prof, ignore_errors=True)


if __name__ == "__main__":
    main()

# -*- coding: utf-8 -*-
# AI Passport 內建無線傳檔頁 (Captive Portal)
# 具備配對碼保護、檔案大小上限、串流寫入暫存檔與原子替換機制，確保 ESP32-C3 記憶體安全

import gc
import os
import time

try:
    import network
    import socket
    import machine
except ImportError:
    network = socket = machine = None

MAX_UPLOAD_BYTES = 65536
UPLOAD_DEADLINE_MS = 15000

HTML_TEMPLATE = """<!doctype html>
<html lang="zh-Hant">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>AI Passport 無線傳檔</title>
<style>
body{font-family:sans-serif;background:#f0f4ff;margin:0;padding:20px;color:#1e293b;text-align:center}
.card{max-width:420px;margin:0 auto;background:#fff;border-radius:20px;padding:24px;box-shadow:0 8px 24px rgba(99,102,241,.15)}
h1{font-size:22px;color:#4f46e5;margin:0 0 8px}
p{font-size:15px;line-height:1.5;color:#475569}
.btn{display:block;width:100%;padding:16px;margin-top:16px;font-size:18px;font-weight:bold;color:#fff;background:#4f46e5;border:0;border-radius:14px;cursor:pointer}
.btn:disabled{background:#94a3b8}
input[type=file],input[type=text]{width:100%;padding:14px;margin-top:10px;border:2px dashed #a5b4fc;border-radius:12px;background:#eef2ff;font-size:16px;box-sizing:border-box;text-align:center}
#msg{margin-top:16px;font-weight:bold;color:#0f766e}
</style>
</head>
<body>
<div class="card">
  <h1>AI Passport 無線傳檔</h1>
  <p>請輸入螢幕上顯示的 <b>4 位數配對碼</b>，並選擇 <b>.py</b> 作品檔案：</p>
  <input id="pin" type="text" maxlength="4" inputmode="numeric" placeholder="輸入螢幕 4 位數配對碼">
  <input id="f" type="file" accept=".py,text/x-python,text/plain">
  <button id="go" class="btn" onclick="send()">安裝到 AI Passport</button>
  <div id="msg"></div>
</div>
<script>
async function send(){
  var inp=document.getElementById('f');
  var pin=document.getElementById('pin').value.trim();
  var msg=document.getElementById('msg');
  if(!pin){msg.innerText='請輸入螢幕顯示的 4 位數配對碼';return;}
  if(!inp.files||!inp.files[0]){msg.innerText='請先選擇 .py 檔案';return;}
  if(inp.files[0].size>65536){msg.innerText='檔案超過 64KB 安全上限';return;}
  document.getElementById('go').disabled=true;
  msg.innerText='安全傳送中，請稍候...';
  try{
    var txt=await inp.files[0].text();
    var r=await fetch('/upload',{method:'POST',headers:{'Content-Type':'text/plain;charset=utf-8','X-Pairing-Pin':pin},body:txt});
    if(r.ok){msg.innerText='安裝成功！AI Passport 正在重新啟動...';}
    else{msg.innerText='傳送失敗：'+r.status+' '+(await r.text());document.getElementById('go').disabled=false;}
  }catch(e){msg.innerText='連線中斷：'+e;document.getElementById('go').disabled=false;}
}
</script>
</body>
</html>
"""


def _generate_pin_and_pass(mac):
    """產生 4 位數螢幕配對 PIN 與 8 碼熱點密碼，防止附近陌生設備任意覆寫程式"""
    seed = time.ticks_ms() & 0xFFFF
    if mac and len(mac) >= 2:
        seed ^= (mac[-2] << 8) | mac[-1]
    pin = "%04d" % (1000 + (seed % 9000))
    ap_pass = "pass" + pin
    return pin, ap_pass


def _draw_portal_screen(ssid, ap_pass, pin, reason, status="等待連接 Wi-Fi...", error_detail=""):
    try:
        from passport import display, BLACK, WHITE, YELLOW, CYAN, DARK_BLUE, GREEN, RED
        display.clear(BLACK)
        display.rect(0, 0, 240, 44, DARK_BLUE, fill=True)
        display.text_center("無線傳檔模式", 12, WHITE, size=1)
        display.text_center("Wi-Fi:" + ssid, 52, CYAN, size=1)
        display.text_center("密碼:" + ap_pass, 76, GREEN, size=1)
        display.text_center("IP:192.168.4.1", 102, WHITE, size=1)
        display.rect(20, 130, 200, 50, 0x18E3, fill=True)
        display.text_center("配對碼:" + pin, 147, YELLOW, size=1)
        display.text_center(status[:14], 198, WHITE, size=1)
        if reason:
            display.text_center(reason[:14], 236, YELLOW, size=1)
        if error_detail:
            # 於畫面最底部用小號 ASCII 印出最後一行關鍵錯誤，方便離線直接診斷
            lines = [ln.strip() for ln in str(error_detail).splitlines() if ln.strip()]
            if lines:
                summary = lines[-1][:30]
                display.text_center(summary, 286, RED, size=1)
        display.show()
    except Exception:
        pass


def _build_dns_reply(packet):
    """將所有 DNS A 查詢回應為 192.168.4.1 以觸發手機 Captive Portal"""
    if len(packet) < 12:
        return None
    txid = packet[:2]
    flags = b"\x81\x80"
    qdcount = packet[4:6]
    header = txid + flags + qdcount + qdcount + b"\x00\x00\x00\x00"
    idx = 12
    while idx < len(packet) and packet[idx] != 0:
        idx += packet[idx] + 1
    idx += 5
    question = packet[12:idx]
    answer = b"\xc0\x0c\x00\x01\x00\x01\x00\x00\x00\x3c\x00\x04\xc0\xa8\x04\x01"
    return header + question + answer


def _send_http(conn, status_line, body_text, content_type="text/plain; charset=utf-8"):
    body = body_text.encode("utf-8") if isinstance(body_text, str) else body_text
    conn.sendall(
        ("HTTP/1.1 %s\r\nContent-Type: %s\r\nContent-Length: %d\r\nConnection: close\r\n\r\n" % (
            status_line, content_type, len(body)
        )).encode("ascii")
    )
    conn.sendall(body)


def _handle_upload(conn, req, pin, ssid, ap_pass, reason):
    """串流接收並驗證配對碼、長度上限與完整位元組，確認有效後才原子替換 /main.py"""
    header_end = req.find(b"\r\n\r\n")
    if header_end == -1:
        _send_http(conn, "400 Bad Request", "Missing HTTP headers")
        return False

    head = req[:header_end].decode("latin1")
    content_len = -1
    req_pin = ""
    for line in head.split("\r\n"):
        low = line.lower()
        if low.startswith("content-length:"):
            try:
                content_len = int(line.split(":", 1)[1].strip())
            except ValueError:
                content_len = -1
        elif low.startswith("x-pairing-pin:"):
            req_pin = line.split(":", 1)[1].strip()

    if req_pin != pin:
        _send_http(conn, "403 Forbidden", "配對碼錯誤")
        return False

    if content_len <= 0 or content_len > MAX_UPLOAD_BYTES:
        _send_http(conn, "413 Payload Too Large", "檔案大小須介於 1 ~ 65536 bytes")
        return False

    # 逐塊串流寫入暫存檔，避免在 RAM 中堆積整個程式字串
    initial = req[header_end + 4:]
    received = len(initial)
    deadline = time.ticks_add(time.ticks_ms(), UPLOAD_DEADLINE_MS)

    with open("/main.py.tmp", "wb") as f:
        if initial:
            f.write(initial[:content_len])
            received = min(len(initial), content_len)
        while received < content_len:
            if time.ticks_diff(deadline, time.ticks_ms()) <= 0:
                _send_http(conn, "408 Request Timeout", "上傳逾時")
                return False
            chunk = conn.recv(min(1024, content_len - received))
            if not chunk:
                break
            f.write(chunk)
            received += len(chunk)

    if received != content_len:
        try:
            os.remove("/main.py.tmp")
        except OSError:
            pass
        _send_http(conn, "400 Bad Request", "檔案傳輸不完整")
        return False

    os.rename("/main.py.tmp", "/main.py")
    _send_http(conn, "200 OK", "OK")
    _draw_portal_screen(ssid, ap_pass, pin, reason, "安裝成功!重啟中")
    return True


def start(reason="", error_detail=""):
    if network is None or socket is None:
        return

    ap = network.WLAN(network.AP_IF)
    ap.active(True)
    mac = ap.config("mac")
    suffix = "%02X%02X" % (mac[-2], mac[-1]) if mac and len(mac) >= 2 else "0001"
    ssid = "AI-Passport-" + suffix
    pin, ap_pass = _generate_pin_and_pass(mac)
    try:
        # 優先啟用 WPA2-PSK 密碼保護；若舊版驅動不支援則保留開放 AP 並靠螢幕 PIN 保護
        ap.config(essid=ssid, password=ap_pass, authmode=3)
    except Exception:
        try:
            ap.config(essid=ssid, authmode=0)
            ap_pass = "無密碼(需配對碼)"
        except Exception:
            pass

    _draw_portal_screen(ssid, ap_pass, pin, reason, error_detail=error_detail)
    print("Captive Portal SSID:", ssid, "PIN:", pin, "IP: 192.168.4.1")
    if error_detail:
        print(error_detail)

    udp = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    udp.setblocking(False)
    udp.bind(("0.0.0.0", 53))

    tcp = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    tcp.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    tcp.setblocking(False)
    tcp.bind(("0.0.0.0", 80))
    tcp.listen(4)

    while True:
        try:
            data, addr = udp.recvfrom(512)
            resp = _build_dns_reply(data)
            if resp:
                udp.sendto(resp, addr)
        except OSError:
            pass

        try:
            conn, _ = tcp.accept()
            conn.settimeout(3.0)
            req = conn.recv(1536)
            if req.startswith(b"POST /upload"):
                ok = _handle_upload(conn, req, pin, ssid, ap_pass, reason)
                conn.close()
                if ok:
                    time.sleep_ms(1200)
                    machine.reset()
            else:
                _send_http(conn, "200 OK", HTML_TEMPLATE, "text/html; charset=utf-8")
                conn.close()
        except OSError:
            pass

        gc.collect()
        time.sleep_ms(20)

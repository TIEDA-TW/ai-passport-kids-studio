# -*- coding: utf-8 -*-
# AI Passport 內建無線傳檔頁 (Captive Portal)
# 安全與可靠性設計：
# - 熱點一律 WPA2 加密，無法啟用加密時直接停止（絕不降級成開放 AP）
# - AP 密碼（10 碼）與 6 位數配對碼分開、皆以 os.urandom 硬體亂數產生，兩者都顯示在螢幕上
# - 配對碼連續錯誤 5 次會重新產生並暫停受理 30 秒
# - 串流寫入暫存檔（RAM 只放 1 KB 區塊）、驗證長度後才替換 /main.py；任何失敗都會清掉暫存檔
# - 每個連線以 try/finally 保證關閉；主迴圈攔截一般例外，服務不會因單一請求出錯而結束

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
MAX_HEADER_BYTES = 2048
PIN_DIGITS = 6
AP_PASS_LEN = 10
MAX_PIN_FAILURES = 5
PIN_COOLDOWN_MS = 30000
MAIN_PATH = "/main.py"
TMP_PATH = "/main.py.tmp"
CRASH_STATE_PATH = "/crash_state.json"

# 去除易混淆字元（0/O、1/l/I），方便小朋友照著螢幕輸入
_PASS_ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789"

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
  <p>請輸入螢幕上顯示的 <b>6 位數配對碼</b>，並選擇 <b>.py</b> 作品檔案：</p>
  <input id="pin" type="text" maxlength="6" inputmode="numeric" autocomplete="off" placeholder="輸入螢幕 6 位數配對碼">
  <input id="f" type="file" accept=".py,text/x-python,text/plain">
  <button id="go" class="btn" onclick="send()">安裝到 AI Passport</button>
  <div id="msg"></div>
</div>
<script>
async function send(){
  var inp=document.getElementById('f');
  var pin=document.getElementById('pin').value.trim();
  var msg=document.getElementById('msg');
  if(!/^[0-9]{6}$/.test(pin)){msg.innerText='請輸入螢幕顯示的 6 位數配對碼';return;}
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


def _rand_bytes(n):
    """硬體亂數（ESP32 的 os.urandom 由 RF 子系統提供真亂數；需在 Wi-Fi 啟用後呼叫）"""
    if hasattr(os, "urandom"):
        return os.urandom(n)
    # 非 ESP32 環境（例如單元測試）退回 random；正式韌體一定有 os.urandom
    import random
    return bytes([random.getrandbits(8) for _ in range(n)])


def _random_pin():
    """6 位數配對碼（拒絕取樣避免取餘偏差）"""
    limit = (0x100000000 // 1000000) * 1000000
    while True:
        b = _rand_bytes(4)
        n = (b[0] << 24) | (b[1] << 16) | (b[2] << 8) | b[3]
        if n < limit:
            return "%06d" % (n % 1000000)


def _random_ap_pass():
    """10 碼 WPA2 熱點密碼（約 49 bits），與配對碼互相獨立"""
    alpha = _PASS_ALPHABET
    cut = 256 - (256 % len(alpha))
    out = []
    while len(out) < AP_PASS_LEN:
        for b in _rand_bytes(AP_PASS_LEN * 2):
            if b < cut and len(out) < AP_PASS_LEN:
                out.append(alpha[b % len(alpha)])
    return "".join(out)


def _const_eq(a, b):
    if len(a) != len(b):
        return False
    diff = 0
    for i in range(len(a)):
        diff |= ord(a[i]) ^ ord(b[i])
    return diff == 0


def new_state(ssid="", ap_pass="", reason=""):
    return {
        "ssid": ssid,
        "ap_pass": ap_pass,
        "reason": reason,
        "pin": _random_pin(),
        "failures": 0,
        "locked_until": 0,
    }


def _draw_portal_screen(state, status="等待連接 Wi-Fi...", error_detail=""):
    try:
        from passport import display, BLACK, WHITE, YELLOW, CYAN, DARK_BLUE, GREEN, RED
        display.clear(BLACK)
        display.rect(0, 0, 240, 44, DARK_BLUE, fill=True)
        display.text_center("無線傳檔模式", 12, WHITE, size=1)
        display.text_center("Wi-Fi:" + state["ssid"], 52, CYAN, size=1)
        display.text_center("密碼:" + state["ap_pass"], 76, GREEN, size=1)
        display.text_center("IP:192.168.4.1", 102, WHITE, size=1)
        display.rect(20, 130, 200, 50, 0x18E3, fill=True)
        display.text_center("配對碼:" + state["pin"], 147, YELLOW, size=1)
        display.text_center(status[:14], 198, WHITE, size=1)
        if state.get("reason"):
            display.text_center(state["reason"][:14], 236, YELLOW, size=1)
        if error_detail:
            # 於畫面最底部用小號 ASCII 印出最後一行關鍵錯誤，方便離線直接診斷
            lines = [ln.strip() for ln in str(error_detail).splitlines() if ln.strip()]
            if lines:
                display.text_center(lines[-1][:30], 286, RED, size=1)
        display.show()
    except Exception:
        pass


def _draw_fatal_screen(message):
    try:
        from passport import display, BLACK, WHITE, RED
        display.clear(BLACK)
        display.text_center("無線傳檔無法啟動", 100, RED, size=1)
        display.text_center(message[:14], 140, WHITE, size=1)
        display.text_center("請改用 USB 傳輸", 180, WHITE, size=1)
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
    if idx > len(packet):
        return None
    question = packet[12:idx]
    answer = b"\xc0\x0c\x00\x01\x00\x01\x00\x00\x00\x3c\x00\x04\xc0\xa8\x04\x01"
    return header + question + answer


def _send_http(conn, status_line, body_text, content_type="text/plain; charset=utf-8"):
    body = body_text.encode("utf-8") if isinstance(body_text, str) else body_text
    conn.sendall(
        ("HTTP/1.1 %s\r\nContent-Type: %s\r\nContent-Length: %d\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n" % (
            status_line, content_type, len(body)
        )).encode("ascii")
    )
    conn.sendall(body)


def _remove_quiet(path):
    try:
        os.remove(path)
    except OSError:
        pass


def replace_file(src, dst):
    """原子替換：先嘗試 rename；若 FatFS 因目標已存在丟出 EEXIST 等錯誤，則先刪除目標再改名"""
    try:
        os.rename(src, dst)
    except OSError:
        _remove_quiet(dst)
        os.rename(src, dst)


def _reset_crash_state():
    try:
        with open(CRASH_STATE_PATH, "w") as f:
            f.write('{"count":0,"last_error":""}')
    except Exception:
        pass


def check_pin(state, req_pin, now_ms=None):
    """驗證配對碼並套用錯誤次數限制。回傳 (ok, http_status, message)"""
    now = time.ticks_ms() if now_ms is None else now_ms
    if state["locked_until"] and time.ticks_diff(state["locked_until"], now) > 0:
        return False, "429 Too Many Requests", "配對碼錯誤太多次，請等 30 秒後看螢幕上的新配對碼"
    state["locked_until"] = 0
    if len(req_pin) == PIN_DIGITS and _const_eq(req_pin, state["pin"]):
        state["failures"] = 0
        return True, "200 OK", "OK"
    state["failures"] += 1
    if state["failures"] >= MAX_PIN_FAILURES:
        # 重新產生配對碼並暫停受理，避免旁人逐一猜測
        state["pin"] = _random_pin()
        state["failures"] = 0
        state["locked_until"] = time.ticks_add(now, PIN_COOLDOWN_MS) or 1
        _draw_portal_screen(state, "配對碼已更換")
        return False, "429 Too Many Requests", "配對碼錯誤太多次，已更換新配對碼，請等 30 秒後再試"
    return False, "403 Forbidden", "配對碼錯誤（還可再試 %d 次）" % (MAX_PIN_FAILURES - state["failures"])


def _read_head(conn, req):
    """確保收到完整 HTTP 標頭（最多 MAX_HEADER_BYTES）"""
    while req.find(b"\r\n\r\n") == -1 and len(req) < MAX_HEADER_BYTES:
        chunk = conn.recv(512)
        if not chunk:
            break
        req += chunk
    return req


def handle_upload(conn, req, state):
    """串流接收並驗證配對碼、長度上限與完整位元組，確認有效後才原子替換 /main.py。成功回傳 True"""
    req = _read_head(conn, req)
    header_end = req.find(b"\r\n\r\n")
    if header_end == -1:
        _send_http(conn, "400 Bad Request", "Missing HTTP headers")
        return False

    # MicroPython 不支援 latin1 編碼（舊版這裡會丟 LookupError 讓整個傳檔服務結束）；標頭應為 ASCII
    try:
        head = req[:header_end].decode("utf-8")
    except Exception:
        _send_http(conn, "400 Bad Request", "Bad HTTP headers")
        return False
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

    ok, status, message = check_pin(state, req_pin)
    if not ok:
        _send_http(conn, status, message)
        return False

    if content_len <= 0 or content_len > MAX_UPLOAD_BYTES:
        _send_http(conn, "413 Payload Too Large", "檔案大小須介於 1 ~ 65536 bytes")
        return False

    # 逐塊串流寫入暫存檔，避免在 RAM 中堆積整個程式字串
    initial = req[header_end + 4:]
    del req
    received = 0
    deadline = time.ticks_add(time.ticks_ms(), UPLOAD_DEADLINE_MS)
    failure = None
    try:
        with open(TMP_PATH, "wb") as f:
            if initial:
                part = initial[:content_len]
                f.write(part)
                received = len(part)
            del initial
            while received < content_len:
                if time.ticks_diff(deadline, time.ticks_ms()) <= 0:
                    failure = ("408 Request Timeout", "上傳逾時，請靠近 AI Passport 再試一次")
                    break
                try:
                    chunk = conn.recv(min(1024, content_len - received))
                except OSError:
                    # socket 逾時或中斷
                    failure = ("408 Request Timeout", "上傳中斷或逾時，請再試一次")
                    break
                if not chunk:
                    break
                f.write(chunk)
                received += len(chunk)
    except OSError:
        failure = ("500 Internal Server Error", "寫入檔案失敗（儲存空間可能不足）")

    if failure is None and received != content_len:
        failure = ("400 Bad Request", "檔案傳輸不完整")
    if failure is not None:
        _remove_quiet(TMP_PATH)
        try:
            _send_http(conn, failure[0], failure[1])
        except OSError:
            pass
        return False

    try:
        replace_file(TMP_PATH, MAIN_PATH)
    except OSError:
        _remove_quiet(TMP_PATH)
        _send_http(conn, "500 Internal Server Error", "無法替換 main.py")
        return False
    # 新作品上傳成功：崩潰計數歸零，讓新程式從頭開始受保護
    _reset_crash_state()
    _send_http(conn, "200 OK", "OK")
    _draw_portal_screen(state, "安裝成功!重啟中")
    return True


def serve_connection(conn, state):
    """處理單一 HTTP 連線；無論成功或失敗都保證關閉連線。回傳是否完成上傳"""
    uploaded = False
    try:
        try:
            conn.settimeout(3.0)
        except Exception:
            pass
        req = conn.recv(1536)
        if not req:
            return False
        if req.startswith(b"POST /upload"):
            uploaded = handle_upload(conn, req, state)
        else:
            _send_http(conn, "200 OK", HTML_TEMPLATE, "text/html; charset=utf-8")
    except Exception as e:
        print("Portal request error:", repr(e))
    finally:
        try:
            conn.close()
        except Exception:
            pass
    return uploaded


def _setup_ap(ap, ssid, ap_pass):
    """設定 WPA2 熱點；失敗回傳 False（呼叫端必須停止，不可降級為開放熱點）"""
    auth = getattr(network, "AUTH_WPA2_PSK", 3)
    try:
        ap.config(essid=ssid, password=ap_pass, authmode=auth)
    except Exception:
        try:
            ap.config(essid=ssid, password=ap_pass)
        except Exception:
            return False
    try:
        if ap.config("authmode") == 0:
            return False
    except Exception:
        # 部分版本無法讀回 authmode，視為已依設定啟用
        pass
    return True


def start(reason="", error_detail=""):
    if network is None or socket is None:
        return

    ap = network.WLAN(network.AP_IF)
    ap.active(True)
    mac = ap.config("mac")
    suffix = "%02X%02X" % (mac[-2], mac[-1]) if mac and len(mac) >= 2 else "0001"
    ssid = "AI-Passport-" + suffix
    # 亂數在 Wi-Fi 啟用後才產生，確保硬體 RNG 有真亂數來源
    ap_pass = _random_ap_pass()
    if not _setup_ap(ap, ssid, ap_pass):
        try:
            ap.active(False)
        except Exception:
            pass
        _draw_fatal_screen("無法加密熱點")
        print("Captive Portal: WPA2 not available, refusing to start an open AP")
        return

    state = new_state(ssid, ap_pass, reason)
    _draw_portal_screen(state, error_detail=error_detail)
    print("Captive Portal SSID:", ssid, "PASS:", ap_pass, "PIN:", state["pin"], "IP: 192.168.4.1")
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
        # 注意：只攔截 Exception，USB 的 Ctrl-C（KeyboardInterrupt）仍可中斷進入除錯
        try:
            try:
                data, addr = udp.recvfrom(512)
                resp = _build_dns_reply(data)
                if resp:
                    udp.sendto(resp, addr)
            except OSError:
                pass

            conn = None
            try:
                conn, _ = tcp.accept()
            except OSError:
                conn = None
            if conn is not None:
                if serve_connection(conn, state):
                    time.sleep_ms(1200)
                    machine.reset()
        except Exception as e:
            print("Portal loop error:", repr(e))
            time.sleep_ms(200)

        gc.collect()
        time.sleep_ms(20)

"""One optional Community adapter per loopback process. No outgoing actions by default."""
import argparse
import hmac
import imaplib
import json
import os
import re
import socket
import ssl
import subprocess
import time
from email import policy
from email.parser import BytesHeaderParser, BytesParser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from threading import Lock


def item(label, detail):
    return {"label": str(label)[:160], "detail": str(detail)[:240]}


def preview(raw):
    try:
        mail = BytesParser(policy=policy.default).parsebytes(raw[:32768])
        body = mail.get_body(preferencelist=("plain",))
        if body and body.get_filename() is None and not body.is_attachment():
            return " ".join(body.get_content().split())[:500]
    except Exception:
        pass
    return ""


def inbox(env):
    with imaplib.IMAP4_SSL(env["IMAP_HOST"], ssl_context=ssl.create_default_context(),
                           timeout=7) as mailbox:
        mailbox.login(env["IMAP_USER"], env["IMAP_PASSWORD"])
        result, values = mailbox.select("INBOX", readonly=True)
        if result != "OK":
            raise ValueError("INBOX unavailable")
        count = int(values[0])
        if not count:
            return []
        read_text = env.get("COMMUNITY_MAIL_PREVIEW") == "yes"
        fields = "(BODY.PEEK[]<0.32768>)" if read_text else "(BODY.PEEK[HEADER.FIELDS (SUBJECT FROM DATE)]<0.8192>)"
        result, rows = mailbox.fetch(f"{max(1, count-11)}:{count}", fields)
        if result != "OK":
            raise ValueError("Headers unavailable")
        items = []
        for part in rows:
            if isinstance(part, tuple):
                msg = BytesHeaderParser(policy=policy.default).parsebytes(part[1])
                items.append(item(msg.get("Subject", "(no subject)"),
                                  f"{msg.get('From', '')} · {msg.get('Date', '')}"))
                if read_text:
                    items[-1]["preview"] = preview(part[1])
        return items[::-1]


def packet(stream):
    headers = {}
    for _ in range(100):
        line = stream.readline(8192)
        if line == b"\r\n":
            return headers
        if not line.endswith(b"\r\n"):
            raise ValueError("Invalid AMI line")
        k, _, value = line.decode("utf8", "replace").rstrip().partition(": ")
        headers[k.lower()] = value
    raise ValueError("Oversized AMI packet")


def request(stream, action, **fields):
    lines = [f"Action: {action}"]
    for key, value in fields.items():
        if "\r" in value or "\n" in value:
            raise ValueError("Invalid AMI field")
        lines.append(f"{key}: {value}")
    stream.write(("\r\n".join(lines) + "\r\n\r\n").encode())
    stream.flush()
    reply = packet(stream)
    if reply.get("response") != "Success":
        raise ValueError("AMI action rejected")


def phone(env, target=None):
    endpoint = env["AMI_ENDPOINT"]
    if not re.fullmatch(r"[A-Za-z0-9_]{1,48}", endpoint):
        raise ValueError("Invalid endpoint")
    channel = "PJSIP/" + endpoint
    with socket.create_connection(("127.0.0.1", 5038), timeout=5) as conn, \
            conn.makefile("rwb") as stream:
        if not stream.readline(256).startswith(b"Asterisk Call Manager/"):
            raise ValueError("AMI unavailable")
        request(stream, "Login", Username=env["AMI_USER"], Secret=env["AMI_SECRET"], Events="off")
        if target:
            request(stream, "Originate", Channel=channel, Context=env["AMI_CONTEXT"],
                    Exten=target, Priority="1", Timeout="20000", Async="true")
            return
        request(stream, "CoreShowChannels")
        rows = []
        for _ in range(2048):
            event = packet(stream)
            if event.get("event") == "CoreShowChannelsComplete":
                return rows
            if (event.get("event") == "CoreShowChannel" and
                    re.fullmatch(re.escape(channel) + r"-[a-fA-F0-9]+", event.get("channel", ""))):
                rows.append(item(event.get("channelstatedesc", "Unknown"),
                                 event.get("connectedlinenum") or event.get("calleridnum", "")))
        raise ValueError("Channel list incomplete")


def unit_state(unit, restart=False):
    proc = subprocess.run(["systemctl", "--user", "restart" if restart else "is-active", unit],
                          stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                          stderr=subprocess.DEVNULL, timeout=8, text=True, check=restart)
    return proc.stdout.strip() or "unknown"


class Adapter:
    def __init__(self, kind, sandbox=False, env=None):
        self.kind, self.sandbox = kind, sandbox
        self.env = os.environ if env is None else env
        self.lock = Lock()
        self.last = float("-inf")
        self.simulated = []
        self.units = []
        self.actions = {}
        if kind == "phone":
            targets = ["101"] if sandbox else self.env.get("AMI_DESTINATIONS", "").split(",")
            for dest in filter(None, targets):
                if not re.fullmatch(r"[0-9]{1,15}", dest):
                    raise ValueError("Invalid destination")
                self.actions["call_" + dest] = ("Call " + dest, dest)
        if kind == "vps":
            self.units = ["sample.service"] if sandbox else self.env["COMMUNITY_UNITS"].split(",")
            if len(self.units) > 20:
                raise ValueError("Too many units")
            for unit in self.units:
                if not re.fullmatch(r"[a-zA-Z0-9_][a-zA-Z0-9_-]{0,54}\.service", unit):
                    raise ValueError("Invalid unit")
                if sandbox or self.env.get("COMMUNITY_RESTART") == "yes":
                    self.actions["restart_" + unit[:-8]] = ("Restart " + unit, unit)

    def panel(self):
        if self.kind == "mail":
            title = "Inbox"
            rows = [item("Deployment report", "QA · Example")] if self.sandbox else inbox(self.env)
        elif self.kind == "phone":
            title = "Extension " + ("100" if self.sandbox else self.env["AMI_ENDPOINT"])
            rows = ([item("Ringing", "Incoming · 102")] + self.simulated
                    if self.sandbox else phone(self.env))
        else:
            title = "User services"
            rows = [item(unit, "active" if self.sandbox else unit_state(unit)) for unit in self.units]
        return dict(title=title, items=rows, sandbox=self.sandbox,
                    actions=[dict(key=k, label=a[0]) for k, a in self.actions.items()])

    def execute(self, key):
        if not isinstance(key, str) or key not in self.actions:
            raise PermissionError()
        with self.lock:
            if time.monotonic() - self.last < 30:
                raise PermissionError()
            self.last = time.monotonic()
            label, target = self.actions[key]
            if self.sandbox:
                self.simulated = [item("Callback queued", label)]
            elif self.kind == "phone":
                phone(self.env, target)
            elif self.kind == "vps":
                unit_state(target, restart=True)
        return {"accepted": True}


def gateway(adapter, token, port):
    if not re.fullmatch(r"[a-zA-Z0-9_-]{32,128}", token):
        raise ValueError("Use a dedicated random gateway token of 32–128 characters")

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def handle_request(self):
            self.connection.settimeout(10)
            try:
                auth = self.headers.get("Authorization", "")
                if not auth.isascii() or not hmac.compare_digest(auth, "Bearer " + token):
                    return self.send_error(401)
                if self.path != "/community/v1/" + adapter.kind:
                    return self.send_error(404)
                if self.command == "GET":
                    result = adapter.panel()
                else:
                    size = int(self.headers.get("Content-Length", "0"))
                    if not 0 < size <= 256 or self.headers.get_content_type() != "application/json":
                        return self.send_error(400)
                    data = json.loads(self.rfile.read(size))
                    if not isinstance(data, dict) or set(data) != {"action"}:
                        return self.send_error(400)
                    result = adapter.execute(data["action"])
                body = json.dumps(result, ensure_ascii=False).encode()
                if len(body) > 65536 and adapter.kind == "mail":
                    for row in reversed(result["items"]):
                        row.pop("preview", None)
                        body = json.dumps(result, ensure_ascii=False).encode()
                        if len(body) <= 65536:
                            break
            except PermissionError:
                return self.send_error(403)
            except Exception:
                return self.send_error(502)
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        do_GET = do_POST = handle_request

    return ThreadingHTTPServer(("127.0.0.1", port), Handler)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("kind", choices=["mail", "phone", "vps"])
    parser.add_argument("--port", type=int, default=8790)
    parser.add_argument("--sandbox", action="store_true")
    args = parser.parse_args()
    with gateway(Adapter(args.kind, args.sandbox), os.environ["COMMUNITY_GATEWAY_TOKEN"], args.port) as server:
        server.serve_forever()

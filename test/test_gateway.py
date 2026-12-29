import io
import json
import threading
import unittest
import urllib.error
import urllib.request
from unittest.mock import patch, MagicMock
from connector.gateway import Adapter, gateway, inbox, phone


class AdapterTest(unittest.TestCase):
    def test_simulation_and_permissions(self):
        key = "x" * 32
        with gateway(Adapter("phone", True), key, 0) as server:
            t = threading.Thread(target=server.serve_forever, daemon=True)
            t.start()
            self.addCleanup(server.shutdown)
            def api(kind="phone", token=key, data=None):
                url = f"http://127.0.0.1:{server.server_port}/community/v1/{kind}"
                req = urllib.request.Request(url, headers={
                    "Authorization": "Bearer " + token, "Content-Type": "application/json"
                }, data=json.dumps(data).encode() if data else None)
                try:
                    with urllib.request.urlopen(req, timeout=3) as result:
                        return json.load(result)
                except urllib.error.HTTPError as e:
                    return e.code
            try:
                self.assertEqual(api(token="bad"), 401)
                self.assertEqual(api("mail"), 404)
                self.assertEqual(api()["items"][0]["label"], "Ringing")
                self.assertEqual(api(data={"action": "call_102"}), 403)
                self.assertTrue(api(data={"action": "call_101"})["accepted"])
                self.assertEqual(api(data={"action": "call_101"}), 403)
                self.assertEqual(api()["items"][1]["label"], "Callback queued")
            finally:
                server.shutdown()
                t.join(2)

    @patch("connector.gateway.imaplib.IMAP4_SSL")
    def test_read_only_headers(self, imap):
        session = imap.return_value.__enter__.return_value
        session.select.return_value = ("OK", [b"20"])
        session.fetch.return_value = ("OK", [(b"", b"From: Example\r\nSubject: News\r\n\r\n"), b")"])
        result = inbox(dict(IMAP_USER="sample", IMAP_HOST="invalid", IMAP_PASSWORD="test"))
        self.assertNotIn("preview", result[0])
        self.assertEqual(result[0]["label"], "News")
        session.select.assert_called_once_with("INBOX", readonly=True)
        self.assertIn("BODY.PEEK", session.fetch.call_args.args[1])
        self.assertEqual(session.fetch.call_args.args[0], "9:20")

    @patch("connector.gateway.imaplib.IMAP4_SSL")
    def test_mail_preview_opt_in(self, imap):
        session = imap.return_value.__enter__.return_value
        session.select.return_value = ("OK", [b"3"])
        session.fetch.return_value = ("OK", [(b"", msg) for msg in (
            b"Content-Type: text/plain\r\n\r\nExample",
            b"Content-Type: text/html\r\n\r\n<b>Hidden</b>",
            b"Content-Disposition: attachment\r\n\r\nHidden")])
        rows = inbox(dict(IMAP_HOST="invalid", IMAP_USER="fake", IMAP_PASSWORD="abc", COMMUNITY_MAIL_PREVIEW="yes"))
        self.assertEqual([x["preview"] for x in rows], ["", "", "Example"])
        self.assertIn("BODY.PEEK[]<0.32768>", session.fetch.call_args.args[1])

    @patch("connector.gateway.socket.create_connection")
    def test_ami_snapshots_and_callback(self, connect):
        stream = MagicMock()
        connect.return_value.__enter__.return_value.makefile.return_value.__enter__.return_value = stream
        greeting = (b"Asterisk Call Manager/10\r\nResponse: Success\r\n\r\nResponse: Success\r\n\r\n")
        stream.readline.side_effect = io.BytesIO(greeting +
            b"Event: CoreShowChannel\r\nChannel: PJSIP/101-0abcd\r\nChannelStateDesc: Ringing\r\n\r\n"
            b"Event: CoreShowChannel\r\nChannel: PJSIP/1010-0abce\r\nChannelStateDesc: Up\r\n\r\n"
            b"Event: CoreShowChannelsComplete\r\n\r\n").readline
        env = dict(AMI_USER="local", AMI_SECRET="test", AMI_ENDPOINT="101",
                   AMI_CONTEXT="qa", AMI_DESTINATIONS="201")
        self.assertEqual(phone(env), [dict(label="Ringing", detail="")])
        stream.readline.side_effect = io.BytesIO(greeting).readline
        a = Adapter("phone", env=env)
        with self.assertRaises(PermissionError):
            a.execute("call_202")
        a.execute("call_201")
        req = stream.write.call_args.args[0]
        self.assertIn(b"Action: Originate\r\nChannel: PJSIP/101\r\nContext: qa\r\nExten: 201\r\n", req)

    @patch("connector.gateway.subprocess.run")
    def test_unit_limits(self, run):
        env = dict(COMMUNITY_UNITS="example.service")
        with self.assertRaises(PermissionError):
            Adapter("vps", env=env).execute("restart_example")
        run.assert_not_called()
        env["COMMUNITY_RESTART"] = "yes"
        Adapter("vps", env=env).execute("restart_example")
        self.assertEqual(run.call_args.args[0], ["systemctl", "--user", "restart", "example.service"])
        with self.assertRaises(ValueError):
            Adapter("vps", env=dict(COMMUNITY_UNITS="--root.service"))

from types import SimpleNamespace
import json
import unittest
from unittest.mock import patch
from connector import probe


class Actions(unittest.TestCase):
    def setUp(self):
        self.args = SimpleNamespace(desk="http://127.0.0.1", unit="demo.service", allow_action=["restart"])

    @patch.object(probe.subprocess, "run")
    @patch.object(probe.opener, "open")
    def test_local_allowlist(self, send, run):
        response = send.return_value.__enter__.return_value
        for op in ("stop", "restart; echo", "start"):
            response.read.return_value = json.dumps({"id": "test", "operation": op})
            with self.assertRaises(ValueError):
                probe.process_action(self.args, "test")
        run.assert_not_called()
        response.read.side_effect = ['{"id":"ok","operation":"restart","unit":"other.service"}', "{}"]
        run.return_value.returncode = 0
        probe.process_action(self.args, "test")
        self.assertEqual(run.call_args.args[0], ["systemctl", "--no-ask-password", "restart", "--", "demo.service"])
        self.assertEqual(json.loads(send.call_args.args[0].data), {"id": "ok", "result": "succeeded"})

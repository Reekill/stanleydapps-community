"""Protocol checks without contacting external hosts or requiring a systemd daemon."""
import argparse
from contextlib import redirect_stderr
import io
import os
from http.server import BaseHTTPRequestHandler, HTTPServer
from threading import Thread
from types import SimpleNamespace
import unittest
from unittest.mock import patch

from connector import probe


class Checks(unittest.TestCase):
    def test_unit_status_is_reduced_to_known_values(self):
        args = argparse.Namespace(unit='sample.service')
        for raw, status in [('active', 'active'), ('failed', 'failed'),
                            ('inactive', 'inactive'), ('unexpected output', 'unknown')]:
            with self.subTest(raw=raw), patch.object(probe.subprocess, 'run') as run:
                run.return_value = SimpleNamespace(stdout=raw + '\n')
                self.assertEqual(probe.check(args), status)
                self.assertEqual(run.call_args.args[0],
                                 ['systemctl', 'is-active', '--', 'sample.service'])

    def test_no_redirect_and_failed_http_status(self):
        seen = []

        class Handler(BaseHTTPRequestHandler):
            def do_GET(self):
                seen.append(self.path)
                self.send_response(302 if self.path == '/moved' else 503)
                self.send_header('Location', '/private')
                self.end_headers()

            def log_message(self, *args):
                pass

        with HTTPServer(('127.0.0.1', 0), Handler) as server:
            thread = Thread(target=server.serve_forever, daemon=True)
            thread.start()
            try:
                for path, status in [('/moved', 'http:302'), ('/check', 'http:503')]:
                    url = 'http://127.0.0.1:' + str(server.server_port) + path
                    self.assertEqual(probe.check(SimpleNamespace(unit=None, url=url)), status)
                self.assertEqual(seen, ['/moved', '/check'])
            finally:
                server.shutdown()
                thread.join()

    def test_invalid_config_is_rejected_before_network(self):
        for flags in [['--unit', 'two units'],
                      ['--unit', 'my-service', '--desk', 'http://nonlocal.example'],
                      ['--url', 'file:///example'], ['--unit', 'example', '--interval', '2']]:
            with self.subTest(flags=flags), patch.object(probe.sys, 'argv', ['probe'] + flags), \
                    patch.dict(os.environ, DESK_PROBE_KEY='a' * 64), \
                    patch.object(probe.opener, 'open') as request, \
                    redirect_stderr(io.StringIO()), self.assertRaises(SystemExit) as result:
                probe.main()
            self.assertEqual(result.exception.code, 2)
            request.assert_not_called()

class Counters(unittest.TestCase):
    def test_rates_and_resets(self):
        a = dict(time=1,total=100,idle=30,network=('eth0',1000,800),devices={'vda':(100,50,320)})
        b = dict(time=3,total=300,idle=80,network=('eth0',3100,800),devices={'vda':(104,52,1320)})
        self.assertEqual(probe.rates(a,b), dict(cpu=75,rx=1050,tx=0,disks=[dict(name='vda',read=1024,write=512,busy=50)]))
        self.assertEqual(probe.rates(b,a), {})
        self.assertEqual(probe.rates(b,dict(a,time=4)), {})
        self.assertNotIn('rx',probe.rates(a,dict(b,network=('eth1',1300,900))))

    def test_linux_fixture_uses_default_route_and_whole_disks(self):
        data = {
            "/proc/stat": "cpu  70 0 10 20 0 0 0 0 40 0\n",
            "/proc/net/route": "Iface Destination\neth0 00000000 0 0 0 0 10 00000000\n",
            "/proc/net/dev": "header\nheader\n lo: 30 0 0 0 0 0 0 0 40\n eth0: 100 0 0 0 0 0 0 0 200\n eth1: 50 0 0 0 0 0 0 0 70",
            "/proc/diskstats": "8 0 vda 1 0 100 0 2 0 80 0 0 90 0\n8 1 vda1 1 0 20 0 2 0 10 0 0 10 0\n",
            "/proc/meminfo": "MemAvailable: 150 kB\nMemTotal: 200 kB\n",
            "/proc/uptime": "912.70 321.20\n",
        }
        with patch.object(probe.Path, "read_text", lambda path: data[path.as_posix()]), \
                patch.object(probe.Path, "is_dir", lambda path: path.name == "vda"), \
                patch.object(probe.shutil, "disk_usage", return_value=SimpleNamespace(total=200,used=120)):
            snapshot = probe.counters()
            self.assertEqual(snapshot["total"], 100)
            self.assertEqual(snapshot["network"], ("eth0",100,200))
            self.assertEqual(probe.counters("eth1")["network"], ("eth1",50,70))
            self.assertEqual(snapshot["devices"], {"vda": (100,80,90)})
            snapshot["time"] -= 1
            data["/proc/stat"] = "cpu 120 0 10 70 0 0 0 0 40 0\n"
            result, _ = probe.metrics(snapshot)
            self.assertEqual(result["cpu"],50)
            self.assertEqual(result["memory"],25)
            self.assertEqual(result["disk"],60)
            self.assertEqual(result["rx"],0)
            self.assertEqual(result["uptime"],912)

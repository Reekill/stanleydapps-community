"""Run as an unprivileged Linux user. No third-party packages required."""
import argparse
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import time
from urllib import request, error, parse


class NoRedirect(request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


opener = request.build_opener(request.ProxyHandler({}), NoRedirect())


def counters(interface=None):
    # guest and guest_nice are already included in user and nice.
    ticks = [int(x) for x in Path('/proc/stat').read_text().splitlines()[0].split()[1:9]]
    result = {'time': time.monotonic(), 'total': sum(ticks), 'idle': ticks[3] + ticks[4]}
    try:
        routes = [line.split() for line in Path('/proc/net/route').read_text().splitlines()[1:]]
        default = min((r for r in routes if len(r) >= 8 and r[1] == '00000000' and r[7] == '00000000'),
                      key=lambda r: int(r[6]), default=None)
    except (OSError, ValueError):
        default = None
    try:
        links = {}
        for line in Path('/proc/net/dev').read_text().splitlines()[2:]:
            name, values = line.rsplit(':', 1)
            fields = values.split()
            if name.strip() != 'lo':
                links[name.strip()] = (int(fields[0]), int(fields[8]))
        nic = interface or (default[0] if default else next(iter(links)) if len(links) == 1 else None)
        if nic in links:
            result['network'] = (nic, *links[nic])
    except (OSError, IndexError, ValueError):
        pass
    devices = {}
    try:
        for line in Path('/proc/diskstats').read_text().splitlines():
            fields = line.split()
            if len(fields) < 13:
                continue
            name = fields[2]
            if (not re.fullmatch(r'[a-zA-Z0-9_.-]{1,32}', name) or
                    name.startswith(('loop', 'ram', 'zram', 'dm-', 'md', 'sr')) or
                    not (Path('/sys/block') / name).is_dir()):
                continue
            devices[name] = (int(fields[5]), int(fields[9]), int(fields[12]))
            if len(devices) >= 16:
                break
    except (OSError, ValueError):
        pass
    result['devices'] = devices
    return result


def rates(prev, curr):
    elapsed = curr['time'] - prev['time']
    if elapsed <= 0:
        return {}
    values = {}
    total = curr['total'] - prev['total']
    idle = curr['idle'] - prev['idle']
    if total > 0 and 0 <= idle <= total:
        values['cpu'] = round(100 * (total - idle) / total, 1)
    a, b = prev.get('network'), curr.get('network')
    if a and b and a[0] == b[0] and b[1] >= a[1] and b[2] >= a[2]:
        values.update(rx=round((b[1] - a[1]) / elapsed), tx=round((b[2] - a[2]) / elapsed))
    disks = []
    for name, end in curr['devices'].items():
        begin = prev['devices'].get(name)
        if begin and all(x >= y for x, y in zip(end, begin)):
            # Linux diskstats counts sectors in 512-byte units and busy time in milliseconds.
            disks.append({'name': name, 'read': round((end[0] - begin[0]) * 512 / elapsed),
                          'write': round((end[1] - begin[1]) * 512 / elapsed),
                          'busy': min(100, round((end[2] - begin[2]) / (10 * elapsed), 1))})
    if disks:
        values['disks'] = disks
    return values


def metrics(previous, interface=None):
    if previous is None:
        previous = counters(interface)
        time.sleep(1)
    current = counters(interface)
    memory = dict(line.split(':', 1) for line in Path('/proc/meminfo').read_text().splitlines())
    available, total = (int(memory[k].split()[0]) for k in ('MemAvailable', 'MemTotal'))
    disk = shutil.disk_usage('/')
    return {
        'memory': round(100 * (1 - available / total)),
        'disk': round(100 * disk.used / disk.total),
        'uptime': int(float(Path('/proc/uptime').read_text().split()[0])),
        **rates(previous, current),
    }, current



def check(args):
    try:
        if args.unit:
            result = subprocess.run(['systemctl', 'is-active', '--', args.unit],
                                    capture_output=True, text=True, timeout=5)
            value = result.stdout.strip()
            return value if value in ('active', 'inactive', 'failed') else 'unknown'
        with opener.open(args.url, timeout=5) as response:
            return f'http:{response.status}'
    except error.HTTPError as exc:
        return f'http:{exc.code}'
    except (OSError, subprocess.TimeoutExpired, ValueError):
        return 'unreachable'


def process_action(args, token):
    def post(body):
        req = request.Request(args.desk.rstrip('/') + '/api/probe-actions', json.dumps(body).encode(),
                              {'Authorization': 'Bearer ' + token, 'Content-Type': 'application/json'})
        with opener.open(req, timeout=8) as response:
            return json.loads(response.read(2048))
    job = post({'allow': args.allow_action})
    if not job:
        return
    op = job.get('operation')
    if op not in ('start', 'stop', 'restart', 'reload') or op not in args.allow_action:
        raise ValueError()
    # Only the local operator selects the unit. Never evaluate server text.
    try:
        result = subprocess.run(['systemctl', '--no-ask-password', op, '--', args.unit],
                                timeout=60, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                                stderr=subprocess.DEVNULL)
        status = 'succeeded' if result.returncode == 0 else 'failed'
    except (OSError, subprocess.TimeoutExpired):
        status = 'unknown'
    post({'id': job['id'], 'result': status})


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--desk', default='http://127.0.0.1:8787')
    target = parser.add_mutually_exclusive_group(required=True)
    target.add_argument('--url')
    target.add_argument('--unit')
    parser.add_argument('--allow-action', choices=('start', 'stop', 'restart', 'reload'),
                        action='append', default=[], help='Allow one operation for --unit (repeatable)')
    parser.add_argument('--once', action='store_true')
    parser.add_argument('--metrics', action='store_true')
    parser.add_argument('--interface', help='Single Linux interface for traffic rates (default route if omitted)')
    parser.add_argument('--interval', type=int, default=60, choices=range(10, 121), metavar='10-120')
    args = parser.parse_args()
    url = parse.urlsplit(args.desk)
    if (url.scheme != 'https' and not (url.scheme == 'http' and url.hostname in
            ('127.0.0.1', 'localhost', '::1'))) or not url.hostname or url.username is not None or url.path not in ('', '/') or url.query or url.fragment:
        parser.error('Use a dashboard HTTPS origin or loopback HTTP.')
    if args.url:
        target_url = parse.urlsplit(args.url)
        if target_url.scheme not in ('http', 'https') or not target_url.hostname or target_url.username is not None:
            parser.error('Use a dedicated HTTP(S) health URL without credentials.')
    if args.unit and not re.fullmatch(r'[a-zA-Z0-9_@][a-zA-Z0-9_.@-]{0,180}', args.unit):
        parser.error('Specify one unit name.')
    if args.allow_action and (not args.unit or not args.unit.endswith('.service')):
        parser.error('Actions require one explicit .service unit.')
    token = os.environ.pop('DESK_PROBE_KEY', '')
    if not re.fullmatch(r'[a-f0-9]{64}', token):
        parser.error('Set DESK_PROBE_KEY to the connector key.')
    if args.interface and (not args.metrics or not re.fullmatch(r'[a-zA-Z0-9_.-]{1,15}', args.interface)):
        parser.error('Use --metrics with a single Linux interface name.')
    previous = None
    while True:
        start = time.monotonic()
        status = check(args)
        body = {'status': status, 'ms': min(60000, round(1000 * (time.monotonic() - start)))}
        try:
            if args.metrics:
                try:
                    body['metrics'], previous = metrics(previous, args.interface)
                    if 'rx' not in body['metrics']:
                        print('Network counters unavailable. Check --interface.', file=sys.stderr)
                except (OSError, ValueError, IndexError, KeyError, ArithmeticError):
                    previous = None
                    print('Linux counters unavailable. Sending check only.', file=sys.stderr)
            req = request.Request(args.desk.rstrip('/') + '/api/observe', json.dumps(body).encode(),
                                  {'Authorization': 'Bearer ' + token, 'Content-Type': 'application/json'})
            with opener.open(req, timeout=8) as response:
                if response.status != 200:
                    raise ValueError()
            print('Delivered', status, flush=True)
            if args.allow_action:
                try:
                    process_action(args, token)
                except (OSError, KeyError, ValueError, AttributeError):
                    print('Service action unavailable. Check job status before retrying.', file=sys.stderr)
                    if args.once:
                        return 1
            if args.once:
                return 0
        except (OSError, KeyError, ValueError) as exc:
            code = getattr(exc, 'code', None)
            print('Observation not delivered', code or 'check network and metrics', file=sys.stderr)
            if args.once or code == 401:
                return 1
        time.sleep(args.interval)


if __name__ == '__main__':
    sys.exit(main())

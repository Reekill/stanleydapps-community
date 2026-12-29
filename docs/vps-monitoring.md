# VPS monitoring in Android and Windows

Open **Overview → VPS resources** or **VPS**. Choose a host, a source if multiple services report on that host, and a block device. Tap a graph or use the arrow keys to inspect all charts at the same timestamp. Select the latest 15, 30 or 60 samples. Service response time remains in **Overview → Services** and in each service.

## Connect a Linux server

1. Update the Community server to this release. The first start creates the resource_samples table alongside existing services. The previous probe format remains supported.
2. Create a separate monitored service for each VPS, with a unique host label. Use an HTTP health endpoint for network response time or a unit name to measure a local systemd status check. Use a different writer key for every probe.
3. Copy connector/probe.py to that VPS and supply DESK_PROBE_KEY through the service environment. Run as an unprivileged user. For example, with your own HTTPS origin and a local health endpoint, run

   ```sh
   python3 connector/probe.py --desk https://monitor.example.invalid --url http://127.0.0.1:8080/health --metrics --interval 60
   ```

   For a systemd service replace the URL argument with `--unit example.service`. The default network interface comes from the IPv4 default route, or the only non-loopback interface if no such route exists. Use `--interface eth0` to choose the actual interface explicitly. Do not run two writers for the same service.
4. In the web dashboard, create a device key under Connected devices. In the app, open Connections and pair with that server using its HTTPS origin and device key. Device keys are distinct from writer keys and agent keys. Local-only URL checks do not collect remote machine counters.

## Measurements

CPU is the non-idle share of aggregate Linux CPU ticks excluding I/O wait. Memory uses MemAvailable and MemTotal. Root usage is the percentage of space occupied on /. Physical and virtual whole disks such as sda, vda and nvme0n1 use diskstats sector and busy-time deltas. Partitions, loop, device-mapper, optical and software RAID devices are excluded. Up to 16 devices are reported. Network traffic is measured on a single interface. Transfer rates use bytes per second with binary prefixes.

After an initial one-second baseline, deltas cover consecutive probe runs. A missing counter, interface change or reset leaves a gap. On hosts without Linux counters the check can still report status and elapsed time. Empty metrics are not interpreted as zero. Historical values cannot be reconstructed from a single snapshot.

The server keeps at most 60 resource samples per service and prunes data older than 30 days. Deleting a service removes its resource history. Resource samples are excluded from the agent's response and the standard export. Built-in examples use simulated data labelled in the chart.

## Local verification

Run `npm test`, `python -B -m unittest discover -s test`, `npm run native:build`, `node test/monitor.mjs` and `node test/vps.mjs`. No real VPS is required.

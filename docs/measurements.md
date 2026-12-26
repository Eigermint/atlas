# How fast does a change arrive?

On one Apple silicon Mac, two isolated Atlas clients recorded a short message in the receiving database in about **16 ms** at the median. It reached the visible chat area after two browser frames in **43–47 ms**. Updating a 1 MiB HTML file took **126–134 ms** to reach the receiving database.

All traffic stayed on loopback. These measurements isolate application overhead. They do not predict the delay between countries. A remote route adds network latency, bandwidth constraints, congestion and sometimes a relay hop.

## Reproducible sample

Measured on 26 December 2026 using [the application source](https://github.com/washka20/atlas/commit/5998cfa85a7a00a6afa2b4bb626bd76ae8dab087), Darwin arm64 and Chromium `159.0.8154.113`. The [full aggregate](measurements.json) records the source fingerprint and results in both directions. The input snapshot did not change during the run.

Values below show **median / p95 in milliseconds**, measured cumulatively from the start of each operation. Each mode used 40 short messages and 20 file updates. The file test ran separately, with the browser closed.

| Route | Local write | Delivery acknowledged | Peer write | Peer DOM | Peer visible | 1 MiB at peer |
|---|---:|---:|---:|---:|---:|---:|
| Personal canvas | 2.3 / 3.9 | — | — | — | — | — |
| Separate relay | 4.7 / 5.0 | 13.6 / 15.8 | 15.9 / 17.3 | 22.2 / 25.0 | 47.2 / 47.5 | 126.2 / 136.9 |
| Direct TLS | 4.7 / 5.4 | 14.5 / 18.9 | 16.4 / 18.3 | 22.2 / 28.0 | 44.3 / 47.8 | 127.8 / 138.3 |
| iroh on loopback | 4.6 / 4.8 | 14.0 / 15.8 | 15.9 / 17.8 | 21.8 / 24.9 | 42.9 / 47.4 | 133.8 / 141.0 |

The separate relay used loopback HTTP and WebSocket. The direct path used pinned TLS and WebSocket. The internet trial used the production helper in its loopback-only test configuration with QUIC and pinned TLS. No public nodes or paid model endpoints were involved.

The sender also went offline with a queued message and restarted once per shared route. On reconnection both databases contained exactly one copy. These single restart checks test recovery. They provide too few samples for a reliable estimate of reconnection time.

## Interpret the numbers

- **Local write** and **peer write** are first observations from read-only database probes. The probes add sampling error.
- **Delivery acknowledged** means the local outbox emptied after the write. It does not imply that another person has read the message.
- **Peer DOM** measures the first observed appearance of the matching text in the other window.
- **Peer visible** also waits for two animation frames and checks that the message is in the viewport. It includes automation overhead. Differences of a few milliseconds between routes fall within the uncertainty of the display and polling method.
- **File time** includes request serialization and storage. The test verifies the exact content outside the timed interval.

To repeat the experiment, follow [Measure delivery](development.md#measure-delivery). For a real comparison, run the same sample project on both Macs, measure traffic in both directions, and record the time to acknowledge storage separately from the time to appear on screen. Repeat after reconnecting and after one Mac sleeps.

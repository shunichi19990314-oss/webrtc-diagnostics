# WebRTC Diagnostics

**Client-side WebRTC diagnostics: ICE/NAT checks, live connection stats, data-channel latency & throughput — runs 100% in your browser.**

**Live demo:** https://shunichi19990314-oss.github.io/webrtc-diagnostics/

The classic `test.webrtc.org` is long gone, but the questions it answered haven't gone away: *Why can't this peer connect? Is my NAT symmetric? What does my connection actually look like right now?* WebRTC Diagnostics brings those checks back as a small, modern, dependency-free web page you can open anywhere — including from GitHub Pages.

No servers, no sign-up, no uploads. The only network traffic the page generates is the STUN traffic of the tests themselves.

## Features

- **ICE candidate gathering** against configurable STUN servers (Google and Cloudflare STUN by default), with every candidate parsed and classified — `host`, `srflx`, `prflx`, `relay` — in a results table.
- **NAT behavior inference** — compares the server-reflexive endpoints learned from two different STUN servers and classifies your NAT's mapping behavior (endpoint-independent, address-dependent, address-and-port-dependent / symmetric-style, or "no reflexive candidate").
- **Loopback call diagnostics** — two peer connections in the same page stream a generated video feed to each other while a live `getStats()` dashboard shows RTT, jitter, packet loss, frame rate, and bitrate, charted once per second.
- **Data-channel latency test** — 20 ping-pong round trips with min / avg / max.
- **Data-channel throughput test** — pushes 4 MB through the channel with flow control and reports the *acknowledged* delivery rate, not just send-buffer drain.
- **Export** — download a full JSON diagnostic report or copy a plain-text summary for a bug report or support ticket.

## How each test works

### ICE gathering
For each configured STUN server, the page creates a throwaway `RTCPeerConnection` containing only that one server, adds a data channel (enough to trigger gathering), and collects candidates until gathering completes or a 6-second timeout hits. Running servers one at a time — instead of all at once — attributes every srflx candidate to the server that produced it, which the NAT test depends on.

### NAT behavior inference
This is a simplified, browser-friendly relative of RFC 5780:

| Observation | Inference |
| --- | --- |
| Both STUN servers see the **same public IP:port** | Endpoint-independent mapping — the friendliest NAT for peer-to-peer |
| Same public IP, **different ports** | Address-dependent mapping |
| **Different public endpoints** | Address-and-port-dependent mapping ("symmetric NAT") — expect to need TURN |
| **No srflx candidate at all** | Symmetric NAT with filtering, or UDP blocked on this network |

A browser cannot send the special binding requests a full RFC 5780 probe requires, so treat the result as a strong hint, not ground truth. The classification logic is a pure function (`src/nat.ts`) and is unit-tested.

### Loopback call
Two `RTCPeerConnection`s in the same page are wired directly to each other. One sends a `<canvas>`-generated animated video stream (the animation changes every frame, so the encoder does real work) plus a data channel; the other receives. Stats are sampled from the receiving peer's `getStats()` once per second: `currentRoundTripTime` from the nominated candidate pair, and jitter / packets lost / frames per second / bytes received from the video `inbound-rtp` report. Bitrate is derived from the byte counter between samples.

### Data-channel tests
The receiving peer implements a tiny echo protocol on the diagnostics channel:

- **Latency:** the sender transmits `ping:<seq>:<timestamp>` messages one at a time and times each `pong:` reply — 20 samples, reported as min/avg/max.
- **Throughput:** the sender streams 4 MB of chunks, honoring `bufferedAmount` backpressure. The receiver counts the bytes it *actually* got and acknowledges the total; throughput is computed from acknowledged bytes over elapsed time.

## Run locally

```bash
npm install
npm run dev        # Vite dev server
```

Other scripts:

```bash
npm test           # vitest unit tests (NAT classification, candidate parsing, report formatting)
npm run build      # type-check (tsc) + production build into dist/
npm run preview    # serve the production build
```

## Deploy

The repo ships a GitHub Actions workflow (`.github/workflows/pages.yml`) that builds the site and deploys it to **GitHub Pages** on every push to `main` — Pages is already enabled (source: GitHub Actions), so the live demo updates automatically. Any static host works too — `npm run build` produces a self-contained `dist/` with relative asset paths.

## Privacy

Everything runs locally in your browser:

- No analytics, no tracking, no backend.
- ICE/NAT tests send standard STUN binding requests to the STUN servers **you** configure (defaults: Google and Cloudflare) — those servers see your public IP, exactly as they would for any WebRTC call.
- The loopback call and data-channel tests never leave the page.
- Reports are generated on demand and only leave your machine if you download or copy them yourself.

## Tech

Vite + TypeScript, zero runtime dependencies, no UI framework — plain DOM and CSS. Unit tests use Vitest.

## License

MIT — see [LICENSE](LICENSE).

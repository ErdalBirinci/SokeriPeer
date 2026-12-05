# SokeriPeer

**Follow live glucose without the cloud.**

SokeriPeer is a serverless, end-to-end encrypted WebRTC bridge for following a continuous glucose monitor (CGM) in near real time. The device with the readings opens the app, creates a one-time pairing code, and a parent, partner or friend pastes it in their own browser. From that moment the two browsers are connected directly to each other and readings flow through an encrypted peer-to-peer tunnel. Nothing is uploaded to a server, nothing is stored, and no account exists.

[![License: MIT](https://img.shields.io/badge/license-MIT-1c1a17?style=flat-square)](LICENSE)
[![Transport](https://img.shields.io/badge/transport-WebRTC%20DataChannel-cb4a22?style=flat-square)](#architecture)
[![Storage](https://img.shields.io/badge/readings%20stored-0-1f6b4e?style=flat-square)](#zero-storage)
[![Live demo](https://img.shields.io/badge/live-erdalbirinci.github.io%2FSokeriPeer-9a3a1a?style=flat-square)](https://erdalbirinci.github.io/SokeriPeer/)

![SokeriPeer landing page](public/media/hero.png)

---

## Contents

- [Why this exists](#why-this-exists)
- [What it does](#what-it-does)
- [Architecture](#architecture)
- [Pairing, step by step](#pairing-step-by-step)
- [Security model](#security-model)
- [The pairing code](#the-pairing-code)
- [Wire protocol](#wire-protocol)
- [Screen by screen](#screen-by-screen)
- [Tech stack](#tech-stack)
- [Project structure](#project-structure)
- [Getting started](#getting-started)
- [Deploying to GitHub Pages](#deploying-to-github-pages)
- [Screenshots](#screenshots)
- [Limitations and non-goals](#limitations-and-non-goals)
- [FAQ](#faq)
- [Privacy](#privacy)
- [License](#license)

---

## Why this exists

Following a family member's glucose normally means routing their body through somebody else's infrastructure.

- **Nightscout** needs a server you host, patch and pay for, plus an API secret that becomes a permanent key to the stream.
- **Vendor follow apps** (Dexcom Follow, LibreLinkUp and friends) upload every reading to the vendor's cloud, require two accounts, and keep history on their side.
- **DIY bridges** add another always-on machine and another database to the chain.

None of that is wrong. It is simply more than a family needs when the actual question is *"what is her glucose right now?"*

SokeriPeer answers exactly that question and nothing else. Two browsers, one short manual handshake, one encrypted channel. When the tab closes, the session and every reading in it are gone.

---

## What it does

- **Direct browser-to-browser streaming** over a WebRTC `RTCDataChannel`. There is no application server, no rendezvous service, no database.
- **Double encryption.** DTLS is mandatory in WebRTC; on top of it every application frame is sealed with AES-256-GCM under a key derived from an ephemeral ECDH P-256 exchange.
- **One-time pairing.** A single compressed invite code (or a QR of the same code) carries the SDP offer and the host's ephemeral public key. The follower returns one reply code. Nothing else is exchanged.
- **Human verification.** Both screens derive four emoji and a six-digit code from the two public keys. If they do not match, you abort.
- **Optional PIN.** A four-digit gate on the invite, enforced inside the encrypted channel, with three attempts.
- **Live dashboard.** Current value, trend arrow, delta since the last reading, canvas chart, time-in-range bar, freshness state, latency and delivery counters.
- **Follower-only display preferences.** mg/dL or mmol/L, plus low/high thresholds, stored in `localStorage`. Readings and keys are never persisted.
- **Honest demo mode.** A built-in local simulator produces plausible readings so the whole flow can be tested without a sensor.

Not a medical device. See [Limitations](#limitations-and-non-goals).

---

## Architecture

```
  Host browser (has the readings)                    Follower browser
  ─────────────────────────────                     ─────────────────
   Demo sensor / manual entry
            │
            │  reading { seq, at, mgdl, trend, delta }
            ▼
   ┌───────────────────┐        RTCDataChannel        ┌───────────────────┐
   │  SecureChannel    │◄────────────────────────────►│  SecureChannel    │
   │  AES-256-GCM      │   ordered, reliable, DTLS    │  AES-256-GCM      │
   │  counter nonces   │                              │  counter nonces   │
   └───────────────────┘                              └───────────────────┘
            ▲                                                  ▲
            │            ECDH P-256 → HKDF-SHA-256             │
            └──────────────  session key  ─────────────────────┘
                       (public keys travel in the pairing codes)

   Pairing:  host invite code  ──►  follower reply code  ──►  host pastes it back
             (manual, out of band — no signaling server exists)
```

There are three moving parts:

1. **Signaling, done by hand.** WebRTC still needs an offer and an answer. Instead of a signaling server, SokeriPeer packages each side into one compressed string that a human moves between devices — by QR, link or copy-paste. It is slower than an automatic handshake and it is the entire point: no third party ever brokers the connection.
2. **Transport, done by WebRTC.** Two STUN servers are used for ICE candidate discovery. There is no TURN server, so an actual media relay is never in the path.
3. **Application encryption, done by us.** The ECDH keys are generated per session, so even a future compromised device cannot decrypt an old capture.

---

## Pairing, step by step

1. **Host** opens the app, picks *Share my glucose*, chooses a name, a reading source and an update interval, and optionally sets a four-digit PIN.
2. SokeriPeer generates an ephemeral ECDH P-256 key pair, gathers ICE candidates (6-second cap), compacts the SDP, and produces the **invite**: `SP1g.<base64url(gzip(JSON))>`. The same string is embedded in a QR as a `#join=` link.
3. **Follower** scans the QR or pastes the link/code. Their browser generates its own key pair, derives the shared session key, computes the safety symbols, and produces the **reply**: another `SP1…` code containing its SDP answer and public key.
4. The follower sends that reply back — the app shows it as a QR as well, so the two devices can simply face each other.
5. **Host** pastes the reply and connects. Both screens now show the same four emoji and six-digit code.
6. Both people compare the symbols out of band (in person, on a call — anywhere that is not the tunnel itself) and tap **They match**.
7. Readings begin. The host streams every 3, 5 or 10 seconds; the follower acknowledges each frame and the host shows the round-trip time.

![Host pairing screen](public/media/host-pairing.png)

The host screen holds the invite (QR, link and raw code), the field for the reply, and the session panel with delivery counters.

---

## Security model

### Two layers, not one

| Layer | What it protects | Who controls it |
| --- | --- | --- |
| **DTLS 1.2+** | The WebRTC transport, mandatory for every data channel | The browser |
| **AES-256-GCM** | Every application frame, with our own keys and counters | SokeriPeer |

DTLS alone already means a relay operator cannot read the stream. The second layer exists so that the payload is protected by keys that never appear in SDP, so a compromised or logging TURN service would still only ever see ciphertext, and so replay and reordering are rejected at the application level.

### Key schedule

```
ECDH P-256 (ephemeral, per session, per side)
        │  shared secret (256 bits)
        ▼
HKDF-SHA-256
  salt : SHA-256("SokeriPeer/v1/salt:" + sessionId)
  info : "SokeriPeer/v1/session-key"
        │
        ▼
AES-256-GCM key (non-extractable)
```

- Each side generates a fresh P-256 key pair per session. The private key is exported once, re-imported as **non-extractable**, and the original is dropped, so application code can never read it back out of the crypto engine.
- The `sessionId` is a random 16-byte value created by the host, embedded in both codes, and mixed into the HKDF salt. A reply from a different session is rejected before any connection is attempted.

### Frame format

Every message is sealed separately:

```
byte 0        protocol version (0x01)
bytes 1..8    counter, uint64 big-endian, monotonically increasing
bytes 9..     AES-256-GCM ciphertext || 16-byte authentication tag
```

- **Nonce:** 12 bytes = the 8-byte counter followed by three zero bytes and a direction byte (`1` for host→guest, `2` for guest→host). The two directions can never reuse a nonce.
- **AAD:** `SokeriPeer/v1|<sessionId>|<senderRole>`, so a frame cannot be replayed into another session or reflected back at its sender.
- **Replay protection:** the receiver tracks the highest counter it has accepted and rejects anything that is not strictly greater. A reordered or duplicated frame is dropped. On a rejected frame the session is closed rather than continued.
- The finished frame is base64url-encoded into a single data-channel string. Plaintext is capped at 8 KB and the encoded frame at 24,000 characters.

### Safety symbols (SAS)

```
SHA-256("SokeriPeer/v1/sas" || hostPublicKey || guestPublicKey)
  ├─ bytes 0..7   → four emoji, 16 bits each, mapped onto a 64-symbol set
  └─ bytes 8..11  → six-digit code (uint32 mod 1,000,000)
```

The host key always comes first, so both devices compute the same value regardless of who is looking. The symbols authenticate the key exchange: an attacker who swapped a public key in transit produces a different pair of symbols on the two screens, and the humans are told to abort.

### What the PIN actually does

The four-digit PIN travels **inside** the encrypted channel as part of the follower's `hello`. It is a second factor on the invite link, not a replacement for verification:

- The invite is a bearer token. Anyone who obtains the link before the intended follower can attempt to connect. With a PIN set, they cannot get past the handshake, and the host closes the session after three wrong attempts.
- Because the PIN is compared inside the session, it never appears in the pairing code, in SDP, or on the wire in cleartext.
- It does not authenticate the peer cryptographically — the emoji comparison does. Use both if the link travels through a group chat.

### Threat model

| Threat | Mitigation |
| --- | --- |
| Passive network observer | DTLS plus AES-256-GCM; no plaintext leaves the browser |
| Cloud provider or relay reading readings | No application server exists; without TURN there is no relay |
| Frame tampering | GCM tag over ciphertext and AAD |
| Replay / reorder / reflection | Strictly increasing counters, direction in the nonce, session in the AAD |
| Someone else using the invite link | Optional PIN (3 attempts), plus SAS comparison and an abort button |
| Man in the middle during pairing | Detectable through the emoji/number comparison; the codes are unsigned by design |
| Old sessions being decrypted later | Ephemeral ECDH keys, non-extractable session key, nothing persisted |
| Compromised device or malicious browser extension | **Not covered.** End-to-end encryption cannot protect a hostile endpoint |
| IP address disclosure | **Partially covered.** ICE means each peer learns the other's address (and STUN servers see it); there is no anonymity layer |
| Traffic analysis | **Not covered.** Sizes and timing are visible to the network |

### Zero storage

- Readings live in a bounded in-memory array (last 240 per side) and are gone when the tab closes or the session ends.
- The session key is dropped on `dispose()`, and the `RTCPeerConnection` and data channel are closed.
- `localStorage` holds exactly one thing: the follower's display preferences (`sokeripeer.prefs.v1`). No readings, no keys, no names.
- No cookies, no analytics, no fonts loaded from a CDN.

---

## The pairing code

A pairing code is the only thing that ever leaves one device for the other. It contains no readings.

```json
{
  "v": 1,
  "role": "host" | "guest",
  "sid": "16-byte random session id, base64url",
  "sdp": "compacted SDP (offer or answer)",
  "pub": "65-byte uncompressed P-256 public key, base64url",
  "name": "host display name, max 24 characters",
  "pin": true | false
}
```

| Variant | Prefix | Body |
| --- | --- | --- |
| gzip (default) | `SP1g.` | `base64url(gzip(JSON))` |
| uncompressed fallback | `SP1r.` | `base64url(JSON)` |

Implementation notes:

- The SDP is stripped down to what a data-only channel needs: `v/o/s/t`, BUNDLE and mid, ICE credentials, DTLS fingerprint, `a=setup`, `a=sctp-port`, `a=max-message-size`, `m=application` and at most six host/STUN candidates. TCP candidates and `a=extmap` lines are removed.
- A typical invite lands around 800 characters, which is why the QR looks dense; the app lets you click it to open a larger window for scanning.
- `decodeSignal` validates every field before use: version, role, session id shape, SDP prefix and length, and a public key of exactly 65 bytes. Anything malformed is rejected with a plain-language error.
- `extractCode` also accepts a full `https://…/app.html#join=SP1…` link, so a scanned QR opens the app with the code pre-filled.

---

## Wire protocol

All messages are JSON objects sealed by `SecureChannel`. `parseMessage` re-validates each field after decryption and silently drops anything malformed.

| Type | Direction | Fields | Purpose |
| --- | --- | --- | --- |
| `hello` | both | `v`, `role`, `name`, `pinRequired`, `pin?` | Introduces the peer; carries the PIN from follower to host |
| `auth` | host → follower | `ok`, `reason?` | PIN accepted or rejected, with attempts remaining |
| `reading` | host → follower | `seq`, `at`, `mgdl`, `trend`, `delta` | One glucose sample |
| `ack` | follower → host | `seq` | Cumulative delivery acknowledgement |
| `ping` | host → follower | `at` | Every 10 seconds, to measure round-trip time |
| `pong` | follower → host | `at` | Echo of the host timestamp, used for the round-trip figure |
| `bye` | both | `reason` | Graceful close |

Validation ranges:

- `seq` — integer 1 … 10,000,000.
- `at` — finite timestamp after 2017.
- `mgdl` — 10 … 800 mg/dL (rounded on receipt).
- `trend` — one of `doubleUp`, `up`, `slantUp`, `flat`, `slantDown`, `down`, `doubleDown`.
- `delta` — −600 … 600, otherwise rendered as `—`.

Timeouts and limits:

- ICE gathering is capped at **6 s**; connection establishment at **25 s**.
- The data channel is ordered and reliable (`sokeripeer`), so ACKs are cumulative.
- A third wrong PIN closes the session from the host side.
- On failure the UI says what happened (`strict NAT or firewall`, `timeout`, `message failed authentication`) instead of spinning.

---

## Screen by screen

### Landing page

A light, editorial page: serif display type with an italic accent, warm paper tones, a device mock, and honest copy. It includes the problem, a three-step explanation, a security receipt, a comparison table against cloud follow apps and self-hosted Nightscout, and a FAQ.

### Host (sharing device)

- **Setup:** name, reading source (demo simulator or manual entry), update interval (3 s / 5 s / 10 s), optional PIN.
- **Invite:** QR, join link, raw code, copy buttons.
- **Reply:** paste the follower's code and connect. Wrong-session and wrong-role replies are rejected with specific messages.
- **Verify:** the four emoji and six digits, with *They match* and *Abort*.
- **Live:** big current value, trend arrow, a chart of the last 240 readings, `Delivered N readings`, and `Round trip N ms`.
- **Manual mode:** type a value, pick a trend, press send.

### Follower (watching device)

![Follower dashboard](public/media/guest-dashboard.png)

- **Join:** paste the invite or scan it; if a PIN is required, the app asks for it before the handshake continues.
- **Reply:** a QR and a code to hand back to the host.
- **Verify:** the same symbols and the same abort option.
- **Dashboard:** current value, trend arrow, delta chip, freshness (`Updated just now`, then a dimmed stale state after 20 s, then `lost` after 60 s), time-in-range bar with low/in/high split, verified state, reading count, last update time, and the chart.
- **Preferences:** mg/dL ↔ mmol/L and low/high thresholds. Both persist locally and re-render the chart bands and the TIR split.

### Phone layout

![Follower dashboard on a phone](public/media/guest-mobile.png)

The dashboard collapses to one column below 960 px; the app bar keeps the connection pill and hides the secondary link on narrow screens.

---

## Tech stack

| Area | Choice | Why |
| --- | --- | --- |
| Build | Vite 7, two HTML entry points | No framework needed for two screens this small; `appType: 'mpa'` keeps `/app.html` real |
| Language | TypeScript 5.9, `strict` | WebCrypto and RTC types catch most of the mistakes |
| Transport | Native WebRTC / `RTCDataChannel` | Browsers already ship a hardened DTLS stack |
| Crypto | WebCrypto (`ECDH`, `HKDF`, `AES-GCM`, `SHA-256`) | No JS crypto dependency, keys stay non-extractable |
| Compression | `CompressionStream('gzip')` | Keeps pairing codes short enough for a QR |
| QR | `qrcode-generator` (2.0.4) | 8 KB, no build step, rendered to canvas and SVG |
| Charts | Hand-written canvas renderer | ~190 lines, DPR-aware, no dependency |
| Styling | Plain CSS with custom properties | Two design languages (landing, app) sharing one token set |
| Fonts | Self-hosted Inter + Instrument Serif | No third-party font requests |

Browser support: any browser with WebRTC data channels, WebCrypto ECDH/HKDF and `CompressionStream` — Chromium 103+, Firefox 113+, Safari 16.4+. The uncompressed `SP1r.` fallback keeps pairing alive where compression is unavailable, but a modern browser is assumed throughout.

---

## Project structure

```
SokeriPeer/
├── index.html                     landing page
├── app.html                       the pairing app (role chooser, host and follower views)
├── src/
│   ├── landing.ts                 reveal-on-scroll and the tiny QR illustration
│   ├── styles/
│   │   ├── base.css               tokens, reset, typography, buttons
│   │   ├── landing.css            landing layout and sections
│   │   ├── app.css                app shell, cards, dashboard
│   │   ├── fonts.css              @font-face declarations
│   │   └── fonts/                 Inter variable, Instrument Serif (regular + italic)
│   └── app/
│       ├── main.ts                UI controller: views, forms, streaming, rendering
│       ├── session.ts             HostSession / GuestSession, SDP compaction, ICE, timers
│       ├── crypto.ts              key bundles, HKDF, SecureChannel, SAS
│       ├── signaling.ts           pairing-code codec and join URL
│       ├── protocol.ts            message types, validation, trend metadata
│       ├── cgm.ts                 demo sensor, trend mapping, unit conversion
│       ├── chart.ts               canvas chart with target bands
│       ├── qr.ts                  QR rendering (canvas + SVG)
│       └── prefs.ts               follower display preferences in localStorage
├── public/
│   ├── favicon.svg
│   ├── manifest.webmanifest
│   └── media/                     screenshots used in this README
├── scripts/preview.mjs            Pages-shaped static preview server
├── .github/workflows/deploy.yml   build and deploy to GitHub Pages
├── vite.config.ts
├── tsconfig.json
└── package.json
```

---

## Getting started

### Requirements

- Node.js 20+ or Bun 1.1+
- A modern browser (two tabs are enough to try the whole flow)

### Install and run

```bash
git clone https://github.com/ErdalBirinci/SokeriPeer.git
cd SokeriPeer
bun install          # or: npm install
bun run dev          # http://127.0.0.1:5173/
```

Then open `http://127.0.0.1:5173/app.html` in two tabs, or on two devices on the same network.

### Scripts

| Command | What it does |
| --- | --- |
| `bun run dev` | Vite dev server with hot reload |
| `bun run build` | `tsc --noEmit` then a production build into `dist/` |
| `bun run typecheck` | TypeScript only |
| `bun run preview` | Serves `dist/` under `/SokeriPeer/`, like GitHub Pages |

`vite preview` serves the build at the domain root, which breaks the `/SokeriPeer/` base path of a project site. `scripts/preview.mjs` reproduces the real deployment shape instead:

```bash
bun run build && bun run preview
# → http://127.0.0.1:4173/SokeriPeer/
```

Use `PORT=4322 bun run preview` to pick another port.

### Testing the full flow locally

1. Open `http://127.0.0.1:5173/app.html` in tab A, choose *Share my glucose*, and create a code.
2. Copy the join link into tab B.
3. Copy tab B's reply code back into tab A and press **Connect**.
4. Compare the emoji and six digits (they must match), tap **They match** on both screens.
5. If you set a PIN, enter it in tab B when asked.

Keep the host tab in the foreground: browsers throttle timers in background tabs, so a hidden host streams less often even though the channel stays open.

### Changing the base path

`vite.config.ts` sets `base: '/SokeriPeer/'` for builds so the project site works at `https://<user>.github.io/SokeriPeer/`. For a user site or a custom domain, set it to `'/'` and adjust `BASE` in `scripts/preview.mjs`.

---

## Deploying to GitHub Pages

The workflow in `.github/workflows/deploy.yml` builds the site, publishes `dist/`, and then smoke tests what actually went live. `scripts/smoke.mjs` fetches the published landing and app pages, follows every script they reference, and fails the run if a page is missing, a bundle is not served as JavaScript, or the app bundle is not SokeriPeer's. A deployment that serves a 404 or a stale build therefore shows up as a red workflow instead of a broken link.

```yaml
on:
  push:
    branches: [main]
  workflow_dispatch:
```

To enable it in a fork:

1. **Settings → Pages → Build and deployment → Source: GitHub Actions.**
2. Push to `main`, or run the workflow manually.
3. The site appears at `https://<user>.github.io/SokeriPeer/`.

No secrets are required. The build is static: no server runtime, no environment variables.

The same check runs locally in a couple of seconds:

```bash
node scripts/smoke.mjs https://<user>.github.io/SokeriPeer/
```

---

## Screenshots

| How it works | Security model |
| --- | --- |
| ![How it works](public/media/landing-how.png) | ![Security model](public/media/landing-security.png) |

| Comparison | Pairing |
| --- | --- |
| ![Comparison table](public/media/landing-compare.png) | ![Host pairing](public/media/host-pairing.png) |

| Follower dashboard | On a phone |
| --- | --- |
| ![Follower dashboard](public/media/guest-dashboard.png) | ![Follower dashboard on a phone](public/media/guest-mobile.png) |

All screenshots were captured from the production build served under `/SokeriPeer/`, with a real two-browser session running.

---

## Limitations and non-goals

SokeriPeer is deliberately small. These are the edges:

- **No CGM vendor integration.** Readings come from the built-in simulator or manual entry. There is no Dexcom, Libre or Nightscout importer, and no claim is made that one exists. A real sensor would need a small local bridge (for example, reading a share URL or a local API) — the transport does not care where the numbers come from, but that bridge is not part of this project.
- **No TURN relay.** If both peers sit behind symmetric NAT or carrier-grade NAT, ICE cannot find a direct path and the connection fails. Adding a TURN server would fix that and would also reintroduce a relay — a deliberate trade-off.
- **One follower per session.** A session is a pair. Two parents need two sessions (or two host tabs, each with its own code).
- **No history.** The chart shows the last 240 readings received in this tab. There is no database, no export and no replay after a reload.
- **No reconnection.** If the channel drops, the session is over; a new invite is required. Short outages at the network edge close the session rather than silently resuming.
- **Background throttling.** Chromium and Safari slow timers in hidden tabs. The host tab should stay visible for a steady stream.
- **Desktop-first UI.** The follower dashboard is responsive down to 390 px; the host pairing flow is comfortable on a laptop, workable on a tablet, cramped on a phone.
- **Not a medical device.** No alarms, no dosing guidance, no guaranteed delivery, no regulatory clearance. Do not use it for treatment decisions.
- **Honest crypto scope.** The pairing codes are not signed; the emoji comparison is what authenticates the exchange. The PIN is an app-layer gate, not a cryptographic credential. A compromised endpoint defeats any end-to-end design.
- **IP visibility.** ICE means each peer learns the other's IP address (and STUN servers see it). There is no anonymity layer.

---

## FAQ

**Does SokeriPeer need a server?**
No application server, no database, no signaling service. Only two public STUN servers are contacted, to discover how the browsers can reach each other.

**Where are the readings stored?**
In memory, in the two tabs. Last 240 each. They disappear when the session ends, the tab closes or the device restarts.

**What happens if the two devices are on different networks?**
ICE tries to find a direct path. It usually succeeds on home and mobile networks; strict NAT or CGNAT can block it, because there is no TURN relay.

**What if someone else gets the pairing code?**
Set a PIN before sharing the link: three wrong attempts close the session. Then compare the emoji on both screens and abort on a mismatch. Codes are single-session and expire when the host ends it or closes the tab.

**Why emoji instead of a fingerprint?**
Sixteen hex bytes are unreadable over a phone call. Four symbols plus six digits are quick to compare and still bind both public keys.

**Is there a Turkish version?**
No. SokeriPeer ships in English only, and no localization is planned.

**Does it work on phones?**
Yes. Scan the QR with the phone camera, and the app opens with the invite pre-filled. The follower dashboard is designed for a phone; the host flow is better on a larger screen.

**Can I self-host it?**
Yes — it is a static build. Put `dist/` behind any static host and set the base path to match.

---

## Privacy

- No accounts, no email, no analytics, no tracking pixels, no third-party requests at runtime. Fonts and scripts are served from the same origin.
- The only outbound connections are the two STUN servers used for ICE (`stun.cloudflare.com:3478`, `stun.l.google.com:19302`) and, obviously, the peer itself.
- The only persisted data is the follower's display preferences.
- Nothing in this repository phones home. If you change that, change this section too.

---

## License

MIT — see [LICENSE](LICENSE).

Fonts are licensed under the SIL Open Font License: Inter (Rasmus Andersson) and Instrument Serif (Instrument).

SokeriPeer is an independent project. It is not affiliated with Dexcom, Abbott, Nightscout or any CGM manufacturer, and it is not a medical device.

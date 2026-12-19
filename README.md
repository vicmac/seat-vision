# Seat Vision

Seat Vision is a Manifest V3 Chrome Extension built with TypeScript, Preact, and Vite that surfaces real-time free vs. sold seat availability, General Admission capacity discovery, and section-level venue breakdowns for Mexican ticketing platforms.

## Supported Ticketing Platforms

| Platform | Domains | Mode |
| :--- | :--- | :--- |
| **Superboletos** | `www.superboletos.com`, `web2.superboletos.com`, `api.superboletos.com` | Passive section capture + throttled GA / full-venue seat scanner |
| **Boletomovil** | `boletomovil.com`, `www.boletomovil.com`, `api.boletomovil.com` | 100% passive venue map and pricing extraction |
| **Funticket** | `funticket.mx`, `*.funticket.mx` | 100% passive venue map, occupied seats, and DWR pricing/availability extraction |

## Features

- **Dual UI Surfaces**: Isolated in-page floating Shadow DOM HUD and full Chrome Side Panel with venue-wide KPIs (Total Capacity, Free Seats, Sold Seats, Occupancy %) and searchable section tables.
- **Per-Tab State Isolation**: Each open ticketing tab maintains its own isolated event state (`events_by_tab`), allowing side-by-side comparison across events and providers without cross-tab interference.
- **Throttled Superboletos GA Scanner**: Discovers true General Admission capacity and detailed section counts with user-tunable concurrency, minimum delay, random jitter, and request timeout controls.
- **Passive Boletomovil & Funticket Extraction**: Captures section availability, capacity, and pricing directly from native page responses with zero extra outbound API requests.
- **Data Export**: Export live section breakdowns directly to CSV or JSON.

## Build & Local Sideloading

### Prerequisites

- Node.js 18+ and npm
- Google Chrome (or any Chromium-based browser supporting Manifest V3 and Side Panel)

### Build from Source

```bash
npm install
npm run build
```

`npm run build` runs strict TypeScript typechecking (`tsc --noEmit`) followed by all Vite bundles and emits the unpacked extension into `dist/`.

### Load in Chrome

1. Open `chrome://extensions` in Chrome.
2. Enable **Developer mode** (top-right toggle).
3. Click **Load unpacked** and select the generated `dist/` directory.
4. Visit an event page on Superboletos, Boletomovil, or Funticket to view the HUD or click the Seat Vision toolbar icon to open the Side Panel.

## Privacy

Seat Vision operates strictly locally inside your browser. It runs no developer servers, collects no personal data, includes no analytics or tracking, and stores session state only ephemerally in `chrome.storage.session` (cleared when Chrome closes) alongside local settings in `chrome.storage.local`.

Full Privacy Policy: [https://vicmac.github.io/seat-vision/privacy](https://vicmac.github.io/seat-vision/privacy)

## Disclaimer

> **Warning: Automated Seat Queries & Account/IP Ban Risk**
>
> On Superboletos, this extension issues automated seat map queries (`/seats`) using your active browser session to calculate true General Admission capacity and free vs. sold seat counts. Increasing concurrency or reducing request delays/jitter below sensible defaults may trigger Web Application Firewall (WAF) rate limits, CAPTCHA challenges, temporary or permanent IP bans, or ticketing account suspension.
>
> This tool is provided strictly **"AS IS"** without warranty of any kind. By enabling or using this extension, you acknowledge and assume 100% sole risk and liability for any consequences to your session, IP address, or account.

## License

Released under the [MIT License](LICENSE). Copyright (c) 2026 vicmac.

# MyMenuOS — Installation, Hardware & Deployment Guide
**Developed by ATH Innovations**

## 1. Local Offline-First Restaurant Server Setup
1. Install Node.js 22+ on the restaurant's primary cashier computer.
2. Run `npm install` and start the local server with `npm run dev` (or `npm run build && npm start` for production).
3. The SQLite database initializes automatically in **WAL mode** at `./data/mymenuos.db` with startup recovery backups in `./data/backups/`.
4. Connect Captain tablets, Kitchen KDS screens, and Customer QR phones to the same local restaurant Wi-Fi router using the server's LAN IP (e.g. `http://192.168.1.100:3000`). Internet is never required for dining operations.

## 2. ESC/POS Thermal Printer Configuration (58mm & 80mm)
Open **Owner & Admin -> ESC/POS Printers**:
- **LAN Ethernet Printers (Recommended)**: Set `Connection Type = LAN`, enter the printer's static IPv4 address (e.g. `192.168.1.201`) and port `9100`. MyMenuOS dispatches raw ESC/POS bytes directly over TCP without any browser print dialog.
- **USB / Bluetooth Printers**: Install the **MyMenuOS Electron Desktop App** (`electron/main.ts`) on the POS terminal connected to the USB/Bluetooth printer so the local print bridge relays queued jobs from SQLite.
- **Local Spooler Mode**: Writes verified `.escpos` binary payloads into `./data/spool/` and provides live 58mm/80mm thermal previews inside the Kitchen KDS & Cashier panels.

## 3. Cloud PostgreSQL Synchronization
Apply `migrations/postgres_schema.sql` on your cloud PostgreSQL instance and set `CLOUD_SYNC_URL` in `.env`. All offline transactions queued in `sync_outbox` synchronize idempotently once connectivity returns.

## 4. Desktop Packaging (Windows & macOS)
```bash
npm run build
npx electron-builder --config electron/electron-builder.yml --win --mac
```

## 5. Native Mobile Builds (Android APK/AAB & iOS)
```bash
cd mobile
npm install
npm run build:apk   # Android APK for local testing
npm run build:aab   # Google Play Store bundle
npm run build:ios   # Apple App Store build
```

## 6. Demo Accounts (Password: `Demo@123`, Manager PIN: `1234`)
- Owner: `owner@spiceroute.in`
- Cashier POS: `cashier@spiceroute.in`
- Captain Floor: `captain@spiceroute.in`
- Kitchen KDS: `kitchen@spiceroute.in`
- Branch Manager: `manager@spiceroute.in`
- ATH Innovations Super Admin: `superadmin@athinnovations.in`

# Vahan Saathi Desk

A Windows desktop app for managing vehicle document expiry dates, importing customer registers and generating renewal follow-up reminders. Built with Electron, Node.js, Express, SQLite and a plain HTML/CSS/JS interface.

## Features
- Client, vehicle and document register
- CSV and XLSX bulk import (first worksheet for Excel)
- Excel export and downloadable CSV template
- Automatic reminder generation at 30, 15, 7, 1 and 0 days before expiry
- Daily background check at 8:15 AM Asia/Kolkata
- Windows desktop notifications and system-tray operation
- Starts on Windows login; closing the window hides it to the tray
- Local SQLite database stored in the user's Electron app-data directory

## Run locally
Requires Node.js 22+ and npm. On Windows, building the SQLite native module requires Visual Studio Build Tools with **Desktop development with C++** (MSVC and Windows SDK). This one-time toolchain is needed only to run/build from source; the installed app bundles its native dependencies.

Open PowerShell in this folder:

```powershell
npm ci
Copy-Item .env.example .env
npm start
```

The `start`, `dev`, `server`, and `test` commands rebuild SQLite for the runtime they use. `npm start`/`npm run dev` build for Electron; the server and tests build for Node.js. Do not manually run `npm rebuild better-sqlite3` before launching Electron: that command builds for Node.js and produces the ABI mismatch shown when the binary is then loaded by Electron. If the automatic Electron rebuild fails, verify the C++ Build Tools are installed, then run:

```powershell
npm run rebuild:electron
npm start
```

## Build Windows installer
```powershell
npm ci
npm run dist
```
The installer is created in `release/`. GitHub Actions builds it automatically on pushes to `main`/`master` and on version tags. Download the artifact from the Actions run, or use the GitHub Release created for a `v*` tag.

## Import format
Required headers (case/spacing is flexible): `Client Name`, `Phone`, `Registration`, `Document Type`, `Expiry Date`.
Optional: `Email`, `City`, `Make Model`, `Vehicle Type`, `Policy Number`, `Provider`.
Dates: `YYYY-MM-DD` or `DD-MM-YYYY`. Excel dates stored as date cells or serial numbers are supported. Legacy `.xls` files are not supported; save them as `.xlsx` or CSV before import.

## Important operating notes
- This app is local-first. Data stays on the Windows computer and is not synchronised to other computers.
- Keep the computer powered on and Windows signed in for scheduled checks and desktop notifications. Windows sleep/hibernation pauses the app.
- Notifications are local Windows notifications. WhatsApp/SMS/email delivery is not enabled in this build; those channels require approved provider accounts, API credentials and message-template/consent setup. The employee can call the customer from the reminder queue.
- The app is a reminder/recordkeeping aid, not a government document-validity verifier. Staff should confirm renewal status with the customer and relevant issuing authority.
- Use **Import / Export → Download database backup** regularly and keep the downloaded SQLite file on a separate drive or trusted backup location. This provides a consistent backup; restore is a manual support operation and is not yet available in the app.
- Import skips invalid rows and duplicate documents, and refuses to attach an existing vehicle registration to a different customer. Review the displayed skipped-row details before relying on an import.
- The app binds only to `127.0.0.1`; do not expose it to a public network without authentication and a security review.

## Production configuration
Copy `.env.example` to `.env` for development. Defaults are intentionally local-only. `APP_PORT`, `APP_TIMEZONE` and `REMINDER_DAYS` can be configured; `APP_HOST` must remain `127.0.0.1`. Never commit `.env` or customer data.

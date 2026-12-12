# Garage Software

Offline-first Windows software for a car workshop. It covers customers, cars, job cards, GST bills, payments and backups. It works without internet; when the internet is on, it can back up to Google Drive and send bills on WhatsApp.

**Status:** Phase 1 (version 0.1.0).

## What it does

| Area | Phase 1 (this version) |
|---|---|
| Customers & cars | Number plate + mobile number are the only required fields. Search by plate, mobile, last 4 digits or name. One customer can have many cars; a sold car can move to a new owner and keep its history. |
| Job cards | Odometer, fuel level, complaints (quick buttons + free text), items left in car, mechanic, promised time. Status: Open → In progress → Waiting for parts → Ready → Delivered. Printable A5 job card with signature lines. |
| GST bills | Parts (HSN) and labour (SAC) on one bill, CGST/SGST or IGST, line discounts, round-off, amount in words. A4 tax invoice (or bill of supply if GST is off). Consecutive bill numbers per financial year (e.g. `SAC/2026-27/0001`). Wrong bills are cancelled, never deleted. |
| Payments | Cash, UPI, card, bank, cheque; part payments; credit; "Payments due" list; today's billing and collection on the home screen. |
| WhatsApp | One click opens WhatsApp with the bill message (or "car ready" message) filled in. The bill PDF is saved to `Documents\Garage Bills` to attach. Free — uses the garage's own WhatsApp. |
| Backup | Automatic every 12 hours while open and every time the app closes. Last 30 copies kept. Optional second folder (e.g. a Google Drive for desktop folder) for online backup. One-click restore. |

**Phase 2 (next):** stock/inventory, estimates and service packages, next-service reminders, reports and Excel export, thermal (3-inch) printing, Hindi.

## Install on the garage PC (Windows 10/11, 64-bit)

1. Download `Garage-Software-Windows-x64.zip` and extract it to `C:\Garage Software`.
2. Open the folder and double-click **Garage Software.exe**. Right-click it → *Send to* → *Desktop (create shortcut)*.
3. In the app, open **Settings & backup**:
   - Enter the garage name, address, phone and GSTIN. Set the 3-letter bill prefix **before the first bill**.
   - Add mechanics and common complaints.
   - Install **Google Drive for desktop**, then click **Choose backup folder** and pick a folder inside *My Drive*.
4. Do a test: open a job card, make a bill, print it, then delete nothing — cancel the test bill instead.

Data is stored in `%APPDATA%\GarageSoftware\garage.db`. Backups are in `%APPDATA%\GarageSoftware\backups` (and your chosen folder).

Windows may show "Windows protected your PC" the first time because the app is not code-signed. Click **More info → Run anyway**.

## Keyboard shortcuts

- **F2** — new job card
- **F3** — search (home)
- **Enter** in search — open the car if there is one match, or start a job card for a new plate/mobile
- **Esc** — close a pop-up

## For developers

Requirements: Node.js 20+.

```bash
npm install
npm start              # run the app
npm test               # unit tests: GST maths, numbering, database
npm run package:win    # build dist/Garage Software-win32-x64
```

Headless UI check (Linux, saves screenshots and sample PDFs to `screenshots/`):

```bash
GARAGE_DATA_DIR=/tmp/garage-e2e GARAGE_E2E=tests/e2e/ui-check.js xvfb-run -a npx electron . --no-sandbox
```

Never point `GARAGE_DATA_DIR` at real garage data when running the UI check — it adds sample records.

### Project layout

```
src/shared/core.js     Pure business rules: plates, mobiles, money (paise), GST maths, FY numbering
src/main/db.js         SQLite (sql.js / WebAssembly) database layer — no Electron dependency
src/main/backup.js     Backup copy + pruning
src/main/main.js       Electron main process: window, IPC, print/PDF, WhatsApp, backup/restore
src/main/preload.js    The only bridge between screens and main process (window.api)
src/renderer/          Screens (app.js), printable bill & job card (docs.js, docs.css)
tests/                 node:test unit tests + Electron UI check
```

See `CLAUDE.md` for the rules to follow when changing the code.

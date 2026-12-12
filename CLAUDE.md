# CLAUDE.md — working on Garage Software

Offline-first Electron app for one car workshop in India. The owner uses it at the counter, so speed and correct bills matter more than features.

## Commands

- `npm test` — must pass before every commit (GST maths, invoice numbering, database).
- `npm start` — run the app.
- UI check with screenshots: `GARAGE_DATA_DIR=/tmp/garage-e2e GARAGE_E2E=tests/e2e/ui-check.js xvfb-run -a npx electron . --no-sandbox`
- Windows build: `npm run package:win`

## Architecture

- `src/shared/core.js` — pure functions, loaded in Node (tests, main) and the browser (screens). Put business rules here and test them in `tests/core.test.js`.
- `src/main/db.js` — all SQL. Uses sql.js (SQLite in WebAssembly) so there are **no native modules** — keep it that way so Windows builds work from any OS.
- `src/main/main.js` — IPC. Screens can only call DB methods listed in `dbMethods`; add new ones there.
- `src/renderer/app.js` — vanilla JS hash router, no framework or build step. `docs.js` renders the printable bill and job card.

## Rules that must not be broken

1. **Money is integer paise** everywhere (`12550` = ₹125.50). Convert at the edges with `C.toPaise` / `C.formatINR`. Never store floats for money.
2. **GST maths lives only in `C.calcInvoice`.** Tax is per line; CGST and SGST are each rounded to the paisa (so they are always equal); the grand total is rounded to the rupee with a visible round-off.
3. **Bill numbers** are consecutive per Indian financial year (April–March), unique, max 16 characters (prefix ≤ 3 letters). **Never delete an invoice or reuse a number** — cancel it (`status = 'Cancelled'` with a reason). Saved invoices are not edited.
4. **Invoices store a snapshot** of customer name/mobile/address/GSTIN and plate, so old bills don't change when the customer is edited.
5. **Number plates** are stored normalised (`MP09AB1234`, uppercase, no spaces); **mobiles** as 10 digits. Use `C.normalizePlate` / `C.normalizeMobile` before every lookup.
6. **Schema changes** go in `migrate()` in `db.js` as a new `PRAGMA user_version` step. Never edit `SCHEMA_V1` once the garage has real data — the app must upgrade the existing `garage.db` without losing anything. Test an upgrade on a copy of a real backup.
7. Every write goes through `tx()` so it is saved to disk immediately (temp file + rename).
8. Escape all user text in HTML with `esc()`.
9. Keep the UI simple: one owner, one PC, keyboard friendly, plain English. Plate and mobile are the only required fields.

## Phase 2 backlog

Stock/inventory (parts issued to job cards reduce stock; "bought but not billed" report), estimates and service packages, next-service reminders by date/km with a "due this week" list, reports + Excel export for the CA, 3-inch thermal bill, Hindi labels.

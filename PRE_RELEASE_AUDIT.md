# Vahan Saathi Desk - Pre-Release Audit

## Remediation follow-up — 2026-12-27

This follow-up supersedes baseline statuses below where they conflict. The original audit identified real release blockers; the following fixes are now implemented and exercised:

- Strict calendar-date, Indian phone-number, registration, email, and supported document-type validation.
- CSV and XLSX imports with Excel date-cell/serial handling, duplicate counts, per-row errors, row limits, and protection against linking an existing registration to a different customer.
- Consistent Asia/Kolkata date-only calculations for the dashboard and reminders; notification delivery now occurs after reminder data commits.
- JSON error responses, loopback-only host validation, single-instance Electron startup, and explicit frontend/API error feedback.
- Client, vehicle, and document edit/delete flows with transactional operations and cascade-aware confirmation text.
- SQLite integrity-checked backup download; SQLite restore is still not available in the UI.
- Replaced the vulnerable SheetJS package, updated direct dependencies, and upgraded Electron/Electron Builder.
- Removed the blocked external Google Fonts request; the empty dashboard and client add/edit UI were smoke-checked in a browser against a temporary database.
- Updated `better-sqlite3` and added runtime-specific rebuild lifecycle scripts. The reported Node ABI 127 / Electron ABI 150 mismatch is now detected and rebuilt before `npm start`; end-to-end Electron startup is still blocked on this host because Visual Studio C++ Build Tools are not installed.
- Added unit and isolated API tests; Windows CI now uses `npm ci`, runs tests, audits production dependencies, and builds the installer.

### Follow-up validation

| Check | Current result |
|---|---|
| `npm test` | PASS — 5 tests, including isolated API/import/export/backup/reminder coverage |
| `npm start` | BLOCKED — automatic Electron-native rebuild runs, but this host has no Visual Studio C++ toolchain; install the documented Build Tools workload before starting |
| `npm audit --omit=dev --audit-level=low` | PASS — 0 production dependency vulnerabilities |
| Full `npm audit --audit-level=high` | FAIL — one high-severity advisory remains in the build-only `tar` dependency; forcing the patched `tar` major breaks `node-gyp`'s extraction API |
| Clean `npm ci` outside OneDrive, followed by production audit | PASS — 416 packages installed; 0 production advisories |
| `npm ci` on this OneDrive-hosted Windows workspace | FAIL — local cleanup encountered `EBUSY` on `node_modules\fast-uri`; `npm install` restored dependencies |
| `npm run dist` with Electron 45 | NOT VERIFIED locally — native SQLite rebuild requires Visual Studio C++ Build Tools, which are not installed here; the earlier successful installer predates these changes and must not be used |
| GitHub Actions / clean Windows installation / GUI notification delivery | NOT TESTED |

### Current release verdict

**NOT READY — MAJOR FIXES REQUIRED**

The data-validation, import-counting, timezone, reminder-persistence, dependency-runtime, backup-generation, and core record-editing defects have been addressed. Handover is still blocked by no in-app restore/recovery procedure, an unresolved high-severity build-tool dependency advisory, and the absence of a successful current-version CI build and clean-machine install test. Search/filter/pagination and visual/tray/notification behavior also remain unverified. Do not distribute an older installer from `release/`.

The remainder of this file records the original baseline audit and should be read together with this follow-up.

Audit date: 2026-12-27
Scope: Complete workspace, source code, runtime/API smoke tests, dependency audit, and installer/build configuration.

## 1. Executive Summary

The application has a coherent Electron/Express/SQLite architecture and the Electron-hosted UI/API was successfully started. Live dashboard and reminder API calls also returned valid data from the existing SQLite database.

However, the project is **not ready for non-technical business handover**. The local dependency/native module state prevents normal Node-side execution and the Windows installer build currently fails. Major handover gaps remain: no client/vehicle/document editing or deletion UI, no backup/restore workflow, no search/filtering, no application-level duplicate validation for manual entry, and incomplete import validation/counting.

The reminder engine has persistent deduplication and does recover by generating reminders at startup, but timezone and missed-check behavior are not fully robust. Dependency vulnerabilities are also present.

### Audit result

- **Final verdict: NOT READY — CRITICAL ISSUES**

| Area | Overall status |
|---|---|
| Architecture and startup | PARTIAL |
| Electron/Windows runtime | PARTIAL |
| Dashboard and CRUD | PARTIAL |
| Import/export | PARTIAL |
| Reminders | PARTIAL |
| Windows notifications/tray | PARTIAL / NOT FULLY TESTED |
| Database safety | PARTIAL |
| Security | PARTIAL |
| Installer/CI | FAIL |
| Handover readiness | FAIL |

## 2. Project Architecture Findings

### Electron main process

- **Status: PASS**
- **Evidence:** [electron/main.js](/C:/Users/HP/OneDrive/Desktop/FreeLance/vahan-saathi-desk/electron/main.js) creates the BrowserWindow, system tray, desktop notification bridge, and starts the local Express server.
- **Verified:** `npm start` launched Electron and the local API returned HTTP 200.
- **Partials:** No `requestSingleInstanceLock()`, tray shutdown test from the GUI was not automated, and startup/shutdown were not tested through a clean installed build.

### Express backend

- **Status: PASS**
- **Evidence:** [server/index.js](/C:/Users/HP/OneDrive/Desktop/FreeLance/vahan-saathi-desk/server/index.js) exposes the API and serves the static frontend.
- **Verified:** `/api/health`, `/api/dashboard`, `/api/reminders`, invalid document payload, and invalid reminder status payload were exercised.
- **Issues:** No custom global error handler, malformed JSON returns Express HTML with a stack trace, and no application authentication is implemented.

### Frontend/backend communication

- **Status: PASS**
- **Evidence:** [public/app.js](/C:/Users/HP/OneDrive/Desktop/FreeLance/vahan-saathi-desk/public/app.js) uses same-origin `fetch` calls.
- **Verified:** Dashboard and reminder APIs returned data to the running app.
- **Issues:** Some submit handlers do not catch API exceptions and show an error state, and there is no loading state for normal form/API operations.

### SQLite integration

- **Status: PARTIAL**
- **Evidence:** [server/db.js](/C:/Users/HP/OneDrive/Desktop/FreeLance/vahan-saathi-desk/server/db.js) creates the database, foreign keys, WAL mode, tables, and indexes.
- **Verified:** Electron loaded SQLite and served existing records.
- **Not verified:** Full `PRAGMA integrity_check`, full FK violation test, database corruption recovery, migration behavior, and backup/restore.

### Native dependency compatibility

- **Status: FAIL**
- **Evidence:** `better-sqlite3` was compiled for Electron Node ABI 132, while installed Node.js 22 requires ABI 127.
- **Executed command:** `npm run server`
- **Result:** `ERR_DLOPEN_FAILED`: native module could not be loaded.
- **P0 blocker:** [server/db.js](/C:/Users/HP/OneDrive/Desktop/FreeLance/vahan-saathi-desk/server/db.js) cannot start through normal Node.js mode, and a clean Electron build is also at risk if node_modules is not rebuilt consistently.

### Development versus production configuration

- **Status: FAIL**
- **Evidence:** `dotenv` is installed but never loaded in [server/index.js](/C:/Users/HP/OneDrive/Desktop/FreeLance/vahan-saathi-desk/server/index.js), [server/db.js](/C:/Users/HP/OneDrive/Desktop/FreeLance/vahan-saathi-desk/server/db.js), or [server/reminders.js](/C:/Users/HP/OneDrive/Desktop/FreeLance/vahan-saathi-desk/server/reminders.js).
- **Effect:** `.env` values for port, host, timezone, and reminder offsets are ignored by the normal process. `.env.example` is therefore not an effective production configuration mechanism.

### Error handling and logging

- **Status: PARTIAL**
- **Evidence:** API handlers generally return JSON errors, but malformed JSON and uncaught Express errors do not use a project-defined error handler.
- **Verified:** Invalid document and reminder-status requests returned clear HTTP-level JSON errors.
- **P1/P2 issue:** Frontend form submissions and Electron notification failures need explicit consistent handling.

## 3. Feature-by-Feature Checklist

| Feature / check | Status | Explanation | Evidence / relevant file | Recommended fix | Priority |
|---|---|---|---|---|---|
| Project startup | PARTIAL | Electron starts and serves HTTP, but Node server startup fails due to SQLite ABI mismatch. | [server/db.js](/C:/Users/HP/OneDrive/Desktop/FreeLance/vahan-saathi-desk/server/db.js) | Rebuild native dependencies for Node and Electron; add a startup preflight. | P0 |
| Shutdown | PARTIAL | `before-quit` closes server and tray Quit sets `isQuitting`; normal close hides to tray. | [electron/main.js](/C:/Users/HP/OneDrive/Desktop/FreeLance/vahan-saathi-desk/electron/main.js) | Add automated close/reopen/re-quit tests. | P1 |
| Automatic database/tables | PARTIAL | Tables, indexes, WAL, and FK pragma are created at startup. | [server/db.js](/C:/Users/HP/OneDrive/Desktop/FreeLance/vahan-saathi-desk/server/db.js) | Add migration versioning and startup integrity verification. | P1 |
| Dashboard live counts | PASS | Live `/api/dashboard` returned 40 clients, 40 vehicles, 40 documents, 16 due soon and 5 expired in the existing audit dataset. | [server/index.js](/C:/Users/HP/OneDrive/Desktop/FreeLance/vahan-saathi-desk/server/index.js) | No customer information is included in this report. | P3 |
| Dashboard upcoming renewals | PARTIAL | It returns the nearest 12 documents sorted by expiry, including expired documents. | `GET /api/dashboard` | Add explicit today/upcoming/expired filters and verify date zone behavior. | P2 |
| Dashboard refresh | PASS | Initial load and 60-second polling are implemented. | [public/app.js](/C:/Users/HP/OneDrive/Desktop/FreeLance/vahan-saathi-desk/public/app.js) | Add explicit refresh/error states. | P2 |
| Add client | PARTIAL | Name and phone are required; fields persist. | `POST /api/clients` | Add phone format, lengths, and duplicate detection. | P1 |
| Edit/delete client | NOT IMPLEMENTED | No API or UI exists. | [server/index.js](/C:/Users/HP/OneDrive/Desktop/FreeLance/vahan-saathi-desk/server/index.js), [public/app.js](/C:/Users/HP/OneDrive/Desktop/FreeLance/vahan-saathi-desk/public/app.js) | Implement edit/delete APIs and confirmation UI. | P1 |
| Manual duplicate detection | NOT IMPLEMENTED | Vehicle registration is unique; clients have no duplicate constraint/check. | [server/db.js](/C:/Users/HP/OneDrive/Desktop/FreeLance/vahan-saathi-desk/server/db.js) | Add normalized uniqueness policy and explicit UI conflict handling. | P1 |
| Search/filter | NOT IMPLEMENTED | No client, vehicle, document, or reminder search/filter UI exists. | [public/app.js](/C:/Users/HP/OneDrive/Desktop/FreeLance/vahan-saathi-desk/public/app.js) | Add searchable/paginated registers. | P2 |
| Add vehicle | PARTIAL | Client and registration are required; registration is uppercased and database-unique. | `POST /api/vehicles` | Add normalized Indian registration validation and duplicate UI handling. | P1 |
| Edit/delete vehicle | NOT IMPLEMENTED | No API or UI exists. | [server/index.js](/C:/Users/HP/OneDrive/Desktop/FreeLance/vahan-saathi-desk/server/index.js) | Implement edit/delete APIs and cascade-impact confirmation. | P1 |
| Multiple vehicles per client | PASS | Vehicles reference `client_id` and UI supports selecting a client. | [server/db.js](/C:/Users/HP/OneDrive/Desktop/FreeLance/vahan-saathi-desk/server/db.js) | Add UI relationship management tests. | P2 |
| Add document | PARTIAL | Vehicle/type/date format are required, but date validity is weak. | `POST /api/documents` | Validate real calendar dates and supported document types server-side. | P1 |
| Edit document | PARTIAL | Renewal endpoint updates expiry and policy number only. | `PATCH /api/documents/:id/renew` | Implement general edit, provider/notes/type, and confirmation. | P1 |
| Delete document | NOT IMPLEMENTED | No API or UI exists. | [server/index.js](/C:/Users/HP/OneDrive/Desktop/FreeLance/vahan-saathi-desk/server/index.js) | Implement safe deletion with confirmations. | P1 |
| Document status | PARTIAL | UI computes valid/due-soon/urgent/expired; day calculations use SQLite or local JavaScript dates. | [public/app.js](/C:/Users/HP/OneDrive/Desktop/FreeLance/vahan-saathi-desk/public/app.js), [server/index.js](/C:/Users/HP/OneDrive/Desktop/FreeLance/vahan-saathi-desk/server/index.js) | Centralize one timezone-aware status calculation. | P1 |
| Supported document types | PARTIAL | UI offers Insurance, PUC, Fitness Certificate, Permit, Road Tax, Registration/RC, National Permit, Other. | [public/app.js](/C:/Users/HP/OneDrive/Desktop/FreeLance/vahan-saathi-desk/public/app.js) | Validate against a server-side allowlist. | P2 |
| CSV import | PARTIAL | CSV parsing and required-column extraction work, but not fully validated. | `POST /api/import` | Add preview and strict date/record validation. | P1 |
| XLS/XLSX import | PARTIAL | Workbook first-sheet support exists; numeric Excel dates and some Excel date formats are not supported reliably by `cellDates:false`. | [server/index.js](/C:/Users/HP/OneDrive/Desktop/FreeLance/vahan-saathi-desk/server/index.js) | Parse actual Excel serial/date values and use a maintained workbook library. | P1 |
| Import preview | NOT IMPLEMENTED | Imports directly after file selection. | [public/app.js](/C:/Users/HP/OneDrive/Desktop/FreeLance/vahan-saathi-desk/public/app.js) | Add preview, mapping, validation, and commit step. | P1 |
| Import partial safety | PARTIAL | The database transaction is atomic, so all valid parsed rows either commit together or fail together. | [server/index.js](/C:/Users/HP/OneDrive/Desktop/FreeLance/vahan-saathi-desk/server/index.js) | Keep atomic commit and add per-row preview/review. | P2 |
| Import duplicate/count accuracy | FAIL | Existing duplicate documents are not inserted but `imported` is incremented; duplicate vehicles may be reassigned incorrectly. | [server/index.js](/C:/Users/HP/OneDrive/Desktop/FreeLance/vahan-saathi-desk/server/index.js) | Return inserted/duplicate/skipped counts and match vehicle/client relationships explicitly. | P1 |
| Invalid date handling | FAIL | Regex + `new Date()` can accept normalized impossible dates such as February 30. | [server/index.js](/C:/Users/HP/OneDrive/Desktop/FreeLance/vahan-saathi-desk/server/index.js) | Implement strict ISO/calendar validation. | P1 |
| Export | PARTIAL | XLSX export uses database records. | `GET /api/export` | Add export validation and tests. | P2 |
| Large files | PARTIAL | 15 MB limit exists. No large-file or performance test was completed. | Multer configuration in [server/index.js](/C:/Users/HP/OneDrive/Desktop/FreeLance/vahan-saathi-desk/server/index.js) | Add streamed/background import and measurable thresholds. | P2 |

## 4. Verified Test Results

| Test | Command / method | Result |
|---|---|---|
| Available scripts | `npm run` | Only `start`, `dev`, `server`, `dist`, `dist:portable`; no test script. |
| Project test suite | No project test files or test script found | NOT RUN - none exists. |
| Production dependency audit | `npm audit --omit=dev --audit-level=low` | FAILED: 4 vulnerabilities (3 moderate, 1 high). |
| Windows installer build | `npm run dist` | FAILED before packaging due to missing `@electron/rebuild/lib/search-module`. |
| Node SQLite startup | `npm run server` | FAILED: `better-sqlite3` ABI mismatch. |
| Electron startup | `npm start` | PASSED: application window/process started and server listened. |
| Health API | `GET /api/health` | PASSED: HTTP 200 and valid JSON. |
| Dashboard API | `GET /api/dashboard` | PASSED: live counts and sorted upcoming documents returned. |
| Reminder history API | `GET /api/reminders` | PASSED: records and customer/vehicle joins returned. |
| Reminder duplicate prevention | Two manual `POST /api/reminders/run` calls | PASSED: a repeated run returned `{"created":0}`. |
| Invalid document payload | `POST /api/documents` with invalid expiry | PASSED: clear 400 JSON error was returned. |
| Invalid reminder status | `PATCH /api/reminders/999/status` | PASSED: clear 400 JSON error was returned. |
| Persistent database location | Read-only AppData file listing | PASSED: SQLite database and WAL/SHM files existed in Electron user-data storage. |
| App shutdown | Quit Electron process | PASSED: API port 3847 was no longer reachable. |

## 5. Critical Bugs

### P0-1 - Windows installer build fails

- **Status: FAIL**
- **Explanation:** `npm run dist` cannot resolve `@electron/rebuild/lib/search-module`, so no installer was generated.
- **Evidence:** Electron Builder stack trace through `electronVersion.js`, `ElectronFramework.js`, and `packager.js`.
- **Relevant file:** [package.json](/C:/Users/HP/OneDrive/Desktop/FreeLance/vahan-saathi-desk/package.json)
- **Fix:** Repair dependency installation with a clean, reproducible dependency set and verify a generated NSIS installer under CI.

### P0-2 - Native SQLite binary/runtime mismatch

- **Status: FAIL**
- **Explanation:** The installed SQLite native module was built for Electron ABI 132 but normal Node.js 22 uses ABI 127.
- **Evidence:** `npm run server` returned `ERR_DLOPEN_FAILED`.
- **Relevant file:** [server/db.js](/C:/Users/HP/OneDrive/Desktop/FreeLance/vahan-saathi-desk/server/db.js)
- **Fix:** Use clean `npm ci`, rebuild SQLite for the Electron runtime and Node runtime as required, and fail startup clearly before database use.

### P1-1 - Core records cannot be corrected or removed

- **Status: NOT IMPLEMENTED**
- **Explanation:** No edit/delete APIs exist for clients or vehicles, and no general edit/delete flow exists for documents.
- **Evidence:** Route inspection in [server/index.js](/C:/Users/HP/OneDrive/Desktop/FreeLance/vahan-saathi-desk/server/index.js); UI inspection in [public/app.js](/C:/Users/HP/OneDrive/Desktop/FreeLance/vahan-saathi-desk/public/app.js).
- **Fix:** Implement complete CRUD, normalized update validation, and confirmed destructive operations.

### P1-2 - No backup/restore/employee recovery workflow

- **Status: NOT IMPLEMENTED**
- **Explanation:** Backup and restore exist only as README instructions; there is no UI or automated backup.
- **Evidence:** [README.md](/C:/Users/HP/OneDrive/Desktop/FreeLance/vahan-saathi-desk/README.md)
- **Fix:** Implement encrypted/verified SQLite backup, timestamped restore points, and a restore confirmation workflow.

### P1-3 - Import count and date validation can misreport or accept bad data

- **Status: FAIL**
- **Explanation:** Duplicate documents are counted as imported, existing vehicles can be associated with the wrong import customer, and impossible dates may be normalized.
- **Evidence:** [server/index.js](/C:/Users/HP/OneDrive/Desktop/FreeLance/vahan-saathi-desk/server/index.js)
- **Fix:** Implement strict row validation, preview, exact success/duplicate/skipped counts, and real-calendar date parsing.

## 6. Security Audit

| Check | Status | Explanation | Evidence / relevant file | Recommended fix | Priority |
|---|---|---|---|---|---|
| Exposed credentials/secrets | PASS | No API key, password, or secret was found in source; `.env.example` contains only local settings. | [.env.example](/C:/Users/HP/OneDrive/Desktop/FreeLance/vahan-saathi-desk/.env.example) | Keep real `.env` excluded and warn against committing customer exports. | P3 |
| SQL injection | PASS | Database queries use better-sqlite3 prepared statements and bound parameters. | [server/index.js](/C:/Users/HP/OneDrive/Desktop/FreeLance/vahan-saathi-desk/server/index.js) | Retain parameterization for every new query. | P3 |
| Electron context isolation | PASS | `contextIsolation: true`, `nodeIntegration: false`, and `sandbox: true`. | [electron/main.js](/C:/Users/HP/OneDrive/Desktop/FreeLance/vahan-saathi-desk/electron/main.js) | Preserve these settings. | P3 |
| Preload security | PASS | Preload contains no exposed Node APIs or IPC surface. | [electron/preload.js](/C:/Users/HP/OneDrive/Desktop/FreeLance/vahan-saathi-desk/electron/preload.js) | Avoid adding broad IPC bridges. | P3 |
| Express network exposure | PARTIAL | Defaults to loopback and Helmet is enabled, but host/port values are not loaded from `.env`. | [server/index.js](/C:/Users/HP/OneDrive/Desktop/FreeLance/vahan-saathi-desk/server/index.js) | Add validated loopback-only defaults and startup rejection for unsafe hosts. | P1 |
| CORS | PARTIAL | `cors` is installed but unused. Same-origin BrowserWindow use is fine; direct local API access has no authentication. | [server/index.js](/C:/Users/HP/OneDrive/Desktop/FreeLance/vahan-saathi-desk/server/index.js) | Implement an authenticated internal design or explicit loopback-only IPC. | P1 |
| Unsafe file import handling | PARTIAL | 15 MB limit, temporary upload dir, extension allowlist, and cleanup exist. XML/csv parsing vulnerabilities remain in dependencies. | [server/index.js](/C:/Users/HP/OneDrive/Desktop/FreeLance/vahan-saathi-desk/server/index.js) | Replace Xlsx with a maintained package and validate MIME/content/size. | P1 |
| Dependency vulnerabilities | FAIL | Audit found `xlsx` high-severity vulnerabilities and moderate vulnerabilities in `csv-parse` and `node-cron`/`uuid`. | `npm audit --omit=dev --audit-level=low` | Upgrade to fixed maintained alternatives; remove vulnerable `xlsx`. | P1 |
| Sensitive information in logs | PASS | Morgan logs HTTP method/status/size, not request bodies or customer fields. | [server/index.js](/C:/Users/HP/OneDrive/Desktop/FreeLance/vahan-saathi-desk/server/index.js) | Preserve body-free logging and avoid stack traces in production. | P2 |
| Malformed JSON error handling | FAIL | Express exposed an HTML parse error page with implementation stack details. | Express/body-parser behavior exercised at `POST`/`PATCH` endpoints | Add a JSON error middleware with no stack exposure. | P1 |

## 7. Database and Data Safety Audit

| Check | Status | Explanation | Evidence / relevant file | Recommended fix | Priority |
|---|---|---|---|---|---|
| Persistent database location | PASS | Electron's user-data directory is used for `data/vahan-saathi.sqlite`. | [server/db.js](/C:/Users/HP/OneDrive/Desktop/FreeLance/vahan-saathi-desk/server/db.js) | Document and expose the current database location in the UI. | P2 |
| Database integrity | NOT TESTED | SQLite tables loaded, but full corruption/integrity checks were not executed. | Existing WAL/SHM/SQLite files observed | Run `PRAGMA integrity_check`, foreign-key check, and recovery tests in a copy. | P1 |
| Foreign keys | PARTIAL | Foreign keys are enabled and cascade delete relationships are declared. | [server/db.js](/C:/Users/HP/OneDrive/Desktop/FreeLance/vahan-saathi-desk/server/db.js) | Test FK violations/cascades and add confirmation UI. | P1 |
| Transaction safety | PARTIAL | Import and reminder generation use transactions. | [server/index.js](/C:/Users/HP/OneDrive/Desktop/FreeLance/vahan-saathi-desk/server/index.js), [server/reminders.js](/C:/Users/HP/OneDrive/Desktop/FreeLance/vahan-saathi-desk/server/reminders.js) | Add tests for transaction rollback and crash recovery. | P1 |
| Backup | NOT IMPLEMENTED | README instructs users to copy the database manually. | [README.md](/C:/Users/HP/OneDrive/Desktop/FreeLance/vahan-saathi-desk/README.md) | Implement verified automated backup and manual export. | P0 |
| Restore | NOT IMPLEMENTED | No restore endpoint or UI. | Workspace/source search | Implement copy/replace restore with integrity precheck and rollback. | P0 |
| Migration strategy | NOT IMPLEMENTED | No migration/version table or migration runner. | [server/db.js](/C:/Users/HP/OneDrive/Desktop/FreeLance/vahan-saathi-desk/server/db.js) | Add schema versioning and forward migrations. | P1 |
| Accidental data loss | PARTIAL | Foreign keys cascade but no UI delete and no backup. | [server/db.js](/C:/Users/HP/OneDrive/Desktop/FreeLance/vahan-saathi-desk/server/db.js) | Add soft-delete/archive and confirmation/backups. | P1 |
| Update survival | NOT TESTED | Electron userData data is outside the application package, which is likely to preserve data across updates. | [server/db.js](/C:/Users/HP/OneDrive/Desktop/FreeLance/vahan-saathi-desk/server/db.js) | Add migration and update survival test. | P1 |

## 8. Reminder and Notification Audit

| Check | Status | Explanation | Evidence / relevant file | Recommended fix | Priority |
|---|---|---|---|---|---|
| Reminder offsets | PARTIAL | 30/15/7/1/0 offsets are configurable and generation logic is implemented. | [server/reminders.js](/C:/Users/HP/OneDrive/Desktop/FreeLance/vahan-saathi-desk/server/reminders.js) | Test exact threshold boundary behavior for all offsets. | P1 |
| On-expiry reminder | PARTIAL | Offset 0 is generated while remaining days are 0 or negative within the overdue window. | [server/reminders.js](/C:/Users/HP/OneDrive/Desktop/FreeLance/vahan-saathi-desk/server/reminders.js) | Make one clear on-expiry schedule and overdue policy. | P1 |
| Overdue reminders | PARTIAL | Only expired documents between 1 and 7 days overdue get an offset-0 row. No reminders after day 7. | [server/reminders.js](/C:/Users/HP/OneDrive/Desktop/FreeLance/vahan-saathi-desk/server/reminders.js) | Implement and document a complete overdue policy. | P1 |
| Asia/Kolkata timezone | FAIL | Cron defaults to Asia/Kolkata, but `.env` is not loaded and JavaScript date calculations use system local time, not an explicit Kolkata timezone. | [server/reminders.js](/C:/Users/HP/OneDrive/Desktop/FreeLance/vahan-saathi-desk/server/reminders.js) | Load `.env` and implement timezone-aware date-only calculations. | P1 |
| Daily 8:15 AM schedule | PARTIAL | Cron is configured as `15 8 * * *` with Asia/Kolkata default. | [server/reminders.js](/C:/Users/HP/OneDrive/Desktop/FreeLance/vahan-saathi-desk/server/reminders.js) | Verify on actual Windows sleep/restart/wake scenarios. | P1 |
| Startup generation | PASS | `startReminderJob()` calls generation before scheduling cron. | [server/reminders.js](/C:/Users/HP/OneDrive/Desktop/FreeLance/vahan-saathi-desk/server/reminders.js) | Add startup audit log and timezone test. | P2 |
| Manual generation | PASS | Tray menu and `/api/reminders/run` call generation. | [electron/main.js](/C:/Users/HP/OneDrive/Desktop/FreeLance/vahan-saathi-desk/electron/main.js), [server/index.js](/C:/Users/HP/OneDrive/Desktop/FreeLance/vahan-saathi-desk/server/index.js) | Add execution timestamp/status feedback. | P2 |
| Duplicate prevention | PASS | Unique `(document_id,due_date,days_before)` constraint and `INSERT OR IGNORE` prevent repeated rows. | [server/db.js](/C:/Users/HP/OneDrive/Desktop/FreeLance/vahan-saathi-desk/server/db.js), [server/reminders.js](/C:/Users/HP/OneDrive/Desktop/FreeLance/vahan-saathi-desk/server/reminders.js) | Add unique-index verification test. | P2 |
| Reminder history | PASS | Reminder records and activity history persist in SQLite. | [server/db.js](/C:/Users/HP/OneDrive/Desktop/FreeLance/vahan-saathi-desk/server/db.js) | Add retention/archiving. | P2 |
| Recovery after missed check | PARTIAL | Restart/startup triggers generation, but a running app sleeping through 8:15 may miss/catch up inconsistently. | [server/reminders.js](/C:/Users/HP/OneDrive/Desktop/FreeLance/vahan-saathi-desk/server/reminders.js) | Add next-run catch-up plus persisted last-check date. | P1 |
| Reminder details | PASS | Notification/title/body includes document type, registration, customer name, and phone. | [server/reminders.js](/C:/Users/HP/OneDrive/Desktop/FreeLance/vahan-saathi-desk/server/reminders.js) | Include expiry date in notification body too. | P2 |
| Independent generation | PARTIAL | Generation writes reminder/activity records before notification delivery, and no OS notification support can still leave records. | [server/reminders.js](/C:/Users/HP/OneDrive/Desktop/FreeLance/vahan-saathi-desk/server/reminders.js) | Explicitly test Notification unsupported/failure branch. | P1 |
| Windows notification content | PARTIAL | Code builds title/body correctly but OS delivery and Focus Assist restrictions were not tested. | [electron/main.js](/C:/Users/HP/OneDrive/Desktop/FreeLance/vahan-saathi-desk/electron/main.js) | Perform clean-Windows notification permission test. | P1 |
| Minimized/tray notifications | NOT TESTED | Code invokes notifications globally from Electron callbacks; no tray/minimized OS test was completed. | [electron/main.js](/C:/Users/HP/OneDrive/Desktop/FreeLance/vahan-saathi-desk/electron/main.js) | Test minimized, tray, restart, sleep/wake, and logged-in states. | P1 |
| Excess duplicate notifications | PARTIAL | DB dedupe prevents repeated row creation, but the exact OS notification suppression behavior is not tested. | [server/reminders.js](/C:/Users/HP/OneDrive/Desktop/FreeLance/vahan-saathi-desk/server/reminders.js) | Track notification delivery separately and prevent re-notifying statuses. | P1 |

## 9. Windows Installer and GitHub Actions Audit

| Check | Status | Explanation | Evidence / relevant file | Recommended fix | Priority |
|---|---|---|---|---|---|
| Workflow configuration | PARTIAL | Pushes/tags dispatch a Windows runner and artifact/release steps. | [.github/workflows/build-windows.yml](/C:/Users/HP/OneDrive/Desktop/FreeLance/vahan-saathi-desk/.github/workflows/build-windows.yml) | Add build, lint/test, audit, and smoke-install gates. | P1 |
| Node version | PARTIAL | Workflow uses Node 22; README says Node 20+. Electron 34 native compatibility should be pinned/tested. | [.github/workflows/build-windows.yml](/C:/Users/HP/OneDrive/Desktop/FreeLance/vahan-saathi-desk/.github/workflows/build-windows.yml) | Pin and test one supported Node/Electron combination. | P1 |
| Dependency install | PARTIAL | Workflow uses `npm install`, not `npm ci`; lockfile reproducibility is weaker. | [.github/workflows/build-windows.yml](/C:/Users/HP/OneDrive/Desktop/FreeLance/vahan-saathi-desk/.github/workflows/build-windows.yml) | Use `npm ci` and ensure lockfile matches package.json. | P1 |
| Native rebuilding | NOT TESTED | Workflow does not explicitly run Electron rebuild; Builder may invoke rebuilding. | [.github/workflows/build-windows.yml](/C:/Users/HP/OneDrive/Desktop/FreeLance/vahan-saathi-desk/.github/workflows/build-windows.yml) | Run `npm rebuild better-sqlite3 --runtime=electron` or Builder native rebuild explicitly. | P1 |
| Local Windows build | FAIL | `npm run dist` failed before installer generation. | Local executed command | Repair dependencies and rerun. | P0 |
| Artifact upload | NOT TESTED | Workflow logic exists but no successful GitHub run was available for inspection. | [.github/workflows/build-windows.yml](/C:/Users/HP/OneDrive/Desktop/FreeLance/vahan-saathi-desk/.github/workflows/build-windows.yml) | Trigger a real run and inspect artifact. | P1 |
| NSIS configuration | PARTIAL | One-click is disabled, install directory and shortcuts are configured. | [package.json](/C:/Users/HP/OneDrive/Desktop/FreeLance/vahan-saathi-desk/package.json) | Add uninstall, startup cleanup, and migration tests. | P1 |
| Uninstaller behavior | NOT TESTED | NSIS settings exist, but no installed/uninstalled run was possible. | [package.json](/C:/Users/HP/OneDrive/Desktop/FreeLance/vahan-saathi-desk/package.json) | Verify user data preservation policy and removal of startup entry. | P1 |
| Clean Windows install | NOT TESTED | No installer artifact was generated and no clean VM/PC was available. | Build and source inspection | Test on a clean x64 Windows system without Node.js/VS Code. | P0 |
| Update compatibility | NOT TESTED | No updater or migration process exists. | Workspace search | Define and test install-over-existing-version behavior. | P1 |

## 10. Missing or Incomplete Features

1. Client, vehicle, and document edit/delete operations.
2. Duplicate detection in manual client entry.
3. Search/filter/pagination for large registers.
4. Import preview, field mapping, and exact duplicate counts.
5. Strict date validation and Excel serial date support.
6. Backup, restore, schema migration, and integrity verification workflows.
7. Authenticated or IPC-only internal API design.
8. Single-instance handling.
9. Windows startup cleanup and clean-uninstall verification.
10. Missed-check/catch-up mechanism and persisted last-check state.
11. Expiry-date included in notification body.
12. Project tests and CI test gates.

## 11. Prioritized Fix List

### P0 - Critical release blockers

1. Repair native dependency/build state; confirm `better-sqlite3` works in Electron and Node modes.
2. Produce and inspect an actual NSIS installer.
3. Perform clean Windows install/uninstall and first/restart launch tests.
4. Implement backup and restore or block handover until a documented, tested recovery workflow exists.

### P1 - Must fix before handover

1. Complete client/vehicle/document CRUD and destructive-action confirmations.
2. Add strict server-side calendar date and document-type validation.
3. Fix import counting, duplicate handling, Excel date parsing, and existing vehicle/customer relationship logic.
4. Replace or remediate vulnerable `xlsx` and upgrade vulnerable `csv-parse`/`node-cron` dependencies.
5. Load and validate `.env`, with explicit timezone and 8:15 AM Asia/Kolkata behavior tests.
6. Implement timezone-aware date-only reminder calculations and persisted missed-check recovery.
7. Define overdue behavior and test all 30/15/7/1/0/overdue boundaries.
8. Add custom JSON error handling and startup/preflight diagnostics.
9. Add single-instance handling and login-startup/uninstall tests.
10. Add database migration/versioning and integrity checks.
11. Add CI test/smoke install gates and `npm ci`.

### P2 - Recommended improvements

1. Add search/filter/pagination for records and reminders.
2. Add loading, empty, success, and retry states.
3. Improve dashboard today/30-day/expired sections and explicit refresh.
4. Include expiry date in notifications and separate notification delivery status.
5. Add an in-app database location and backup status indicator.
6. Add soft-delete/archive instead of immediate cascade deletion.

### P3 - Optional improvements

1. Remove or remediate the external Google Fonts dependency.
2. Add UI accessibility and keyboard navigation improvements.
3. Add application and database version metadata.

## 12. Final Release Verdict

**NOT READY — CRITICAL ISSUES**

The application demonstrates a working Electron/Express/SQLite core and live dashboard/reminder APIs. It is not presently suitable for release to a non-technical employee because a clean installer could not be produced, Node/native runtime compatibility is broken, core edit/delete operations are absent, recovery/backup is not implemented, and the import/reminder edge cases are not sufficiently validated.

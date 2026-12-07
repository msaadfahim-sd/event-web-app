# Event Registration & QR Check-in (demo)

Users register → admin approves → a QR pass is emailed → staff scan the QR at the entrance. Every scan is logged.

Three views, switched from the header:
- **User**: registration form
- **Staff** (`/#staff`): mobile QR scanner + recent check-ins, nothing else
- **Admin** (`/#admin`): all registrations, approve/reject, scanner, check-in log, email outbox, CSV export

## Run locally
```bash
npm install
npm start          # http://localhost:3000
npm run certs      # optional: HTTPS on :3443 so phones on the same Wi-Fi can use the camera
```
Default local PINs: admin `admin123`, staff `staff123`.

## Settings (environment variables)
| Variable | Purpose | Default |
|---|---|---|
| `ADMIN_PIN` | Admin login PIN | `admin123` |
| `STAFF_PIN` | Staff login PIN | `staff123` |
| `EVENT_NAME` | Name used in emails | `Horizon Summit Dubai 2027` |
| `DB_PATH` | SQLite file location | `./event.db` |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM` | Send real emails | not set → emails go to the admin **Email Outbox** |

## Deploy to Render (free)
1. Push this folder to a GitHub repository.
2. On https://render.com: **New → Blueprint**, pick the repository. `render.yaml` sets everything up.
3. When it's live, open the service's **Environment** tab to read the generated `ADMIN_PIN` and `STAFF_PIN`.

Free-plan notes: the app sleeps after 15 min idle (first visit then takes ~1 min), and the database is reset on every redeploy or restart. Fine for a demo; for real use, add a persistent disk and set `DB_PATH` to a file on it.

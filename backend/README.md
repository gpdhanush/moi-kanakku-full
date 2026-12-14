# Moi Kanakku - Backend API Server

A robust Node.js/Express REST API backend for the **Moi Kanakku** gift and transaction management system.

---

## 📋 Prerequisites

- **Node.js**: v18.0.0 or higher
- **MySQL / MariaDB**: 10.11+ or MySQL 8.0+
- **npm** or **yarn**

---

## ⚡ Installation & Setup

1. **Navigate to the backend directory:**
   ```bash
   cd backend
   ```

2. **Install dependencies:**
   ```bash
   npm install
   ```

3. **Set up the Database:**
   - Create a MySQL database named `prasowla_moi_master` (or custom name configured in `.env`).
   - Import database dump from `prasowla_moi_kanakku_db.sql` or `db backup/`:
     ```bash
     mysql -u root -p prasowla_moi_master < prasowla_moi_kanakku_db.sql
     ```
   - Apply any necessary migrations:
     ```bash
     mysql -u root -p prasowla_moi_master < migrations/add_firstname_secondname_city_to_credit_debit.sql
     ```

4. **Configure Environment Variables:**
   Create a `.env` file in the root of `backend/` using the following configuration:
   ```env
   PORT=3000
   DB_HOST=localhost
   DB_USER=root
   DB_PASSWORD=your_mysql_password
   DB_NAME=prasowla_moi_master
   JWT_SECRET=your_jwt_secret_key
   API_SECRET_KEY=your_secure_api_registration_key
   NODE_ENV=development
   ```

   > ⚠️ **Security Note:** Set a strong `API_SECRET_KEY` to protect registration endpoints. Registration requests must send this key in the `X-API-Key` HTTP header.

---

## 🚀 Running the Server

### Development Mode (with auto-reload via nodemon)

```bash
npm run dev
```

### Production Build and Server

```bash
npm run build
npm start
```

The build stages `app.js`, `src/`, and `assets/` in `dist/`; it does not transpile the backend because it already runs as CommonJS JavaScript. `npm start` runs `dist/app.js`.

For cPanel LiteSpeed/Passenger, keep the Node application root set to `backend/` and set its startup file to `dist/app.js`. Keep dependencies and `.env` in `backend/`, run `npm install` and `npm run build` from that directory after deployment, then request a Passenger restart. Set `UPLOAD_DIR` to the existing persistent uploads directory before switching the startup file so deployed uploads are not moved into the rebuildable `dist/` folder.

The API server will listen on `http://localhost:3000/apis`.

### Requesting a cPanel LiteSpeed restart

From the backend application directory, run:

```bash
npm run restart
```

This updates `tmp/restart.txt` to request a LiteSpeed/Passenger restart and prints the exact file path and modification time. Activation is deferred to Passenger; a successful command only confirms the restart request was written, not that the application has restarted.

## Transaction ownership hardening

User transaction, person, and transaction-function endpoints derive the owner from the authenticated token. Transaction dropdown entries now distinguish global defaults (`source: default`) from user-owned functions (`source: personal`); clients must submit the matching `defaultFunctionId` or `transactionFunctionId` together with `functionSource`.

The schema draft is [migrations/drafts/transaction_owner_constraints.sql](migrations/drafts/transaction_owner_constraints.sql). It is **not approved for production execution**. The application code using the explicit default-function reference requires `transactions.default_function_id`; deploy the backend and mobile contract only after a full verified backup, a reviewed mapping for every affected row, the required live-schema adaptations, and successful migration preflight. Existing mappings must not be inferred from function names.

Deployment order after approval: verify the live audit and backup, apply the reviewed source mapping and schema phases, deploy the matching backend and mobile release, request the LiteSpeed restart, then verify the new build via startup logs and authenticated API responses. Restart-marker output alone is not activation evidence.

Rollback before any database migration is a code rollback. After schema or data changes, restore the verified database backup and roll back the backend/mobile versions together; do not point the old application at migrated transaction references.

---

## 🌐 API Endpoints Overview

Base Endpoint: `http://localhost:3000/apis`

| Endpoint Route | Resource Description |
|---|---|
| `/apis/user/*` | User authentication, registration, profiles, MFA setup/verify |
| `/apis/moi-persons/*` | Person contacts and gift contributor directory |
| `/apis/moi-credit-debit/*` | Credit/Debit transactions and event gift entries |
| `/apis/moi-functions/*` | Custom event & function management |
| `/apis/moi-default-functions/*` | Pre-defined default function categories |
| `/apis/notifications/*` | User and system notification delivery |
| `/apis/uploads/*` | Attachment uploads and media handling |

---

## ⏰ Scheduled Tasks (Cron Jobs)

Daily jobs run from **system cron** (cPanel → Cron Jobs), not inside the web process — LiteSpeed runs several app workers and pauses idle ones, which caused missed and duplicated runs.

| Job | IST | cPanel schedule (server is UTC) | Command |
|---|---|---|---|
| Upcoming function reminders | 06:00 | `30 0 * * *` | `node scripts/run-scheduled-job.js reminders` |
| Password expiry + FCM token health | 09:00 | `30 3 * * *` | `node scripts/run-scheduled-job.js daily` |

cPanel command (use the Node venv path shown on the Setup Node.js App page):

```
cd /home/floatwal/moi-api.floatwalktiruppur.in/backend && /home/floatwal/nodevenv/moi-api.floatwalktiruppur.in/backend/20/bin/node scripts/run-scheduled-job.js reminders >> logs/cron.log 2>&1
```

Locally you can run `npm run job:daily` / `npm run job:reminders`, or set `ENABLE_IN_PROCESS_CRON=true` to keep the old node-cron schedule inside `app.js`.

## 💳 Paid PDF export (UPI)

Users pick a plan, pay by UPI QR, submit the 12-digit UPI transaction ID, and an admin approves it in **Export Payments**. Plans (fixed in `src/config/exportPayment.js`):

| Plan id | Exports | Price |
|---|---|---|
| `single` | 1 | ₹19 |
| `pack5` | 5 | ₹49 |
| `lifetime` | unlimited | ₹499 |

The app calls `POST /consume` once per export, just before sharing the PDF; lifetime users' exports are not counted. When a counted plan is used up the user pays again (a lifetime user can't buy again).

- Tables: run `migrations/create_export_payments.sql`, `migrations/add_export_limits_to_export_payments.sql`, `migrations/create_export_payment_settings.sql` and `migrations/add_plan_to_export_payments.sql` once.
- Payee details: set in the admin panel (**Export Payments → Payment settings**): UPI ID, payee name, and an optional uploaded QR image (PNG/JPG/WEBP, ≤ 2 MB, saved under `UPLOAD_DIR/export-payment/`). `EXPORT_PAYMENT_UPI_ID` and `EXPORT_PAYMENT_PAYEE_NAME` in `.env` are only fallbacks. With a UPI ID the app shows a QR for the chosen plan's exact price; an uploaded QR has no amount, so check the amount matches the plan before approving. Until a UPI ID + name or a QR image is set, the app shows "payments unavailable".
- Routes (`/apis/export-payments`): `GET /status`, `POST /submit`, `POST /consume` (user token); `GET /admin/list`, `POST /admin/review`, `GET|PUT /admin/settings`, `POST|DELETE /admin/settings/qr` (admin).

---

## 📁 Project Structure

```
backend/
├── app.js                 # Main server entrypoint & middleware stack
├── src/
│   ├── config/           # Database & environmental configurations
│   ├── controllers/      # Route request controllers
│   ├── models/           # Data access objects & MySQL query models
│   ├── routes/           # Express router endpoints
│   ├── middlewares/      # JWT validation, rate limiting, header checks
│   └── services/         # Cron tasks, notification & mail services
├── migrations/           # SQL migration scripts
├── db backup/            # Database schema & seed backups
└── package.json          # Node.js dependencies & scripts
```

---

## 🛠 Main Dependencies

- **Framework**: `express`, `cors`, `helmet`, `morgan`
- **Database**: `mysql2`
- **Security**: `jsonwebtoken`, `bcryptjs`, `speakeasy`, `express-rate-limit`
- **Utilities**: `moment`, `nodemailer`, `multer`, `winston`, `qrcode`
- **Firebase**: `firebase-admin`

---

## 📄 License & Author

Maintained by **GP_Dhanush** (gpdhanush).

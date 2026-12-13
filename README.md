# FinPulse — SimpleFIN Budget & Money Tracking PWA

A self-hosted Progressive Web App (PWA) for tracking personal finances, powered by the open [SimpleFIN](https://www.simplefin.org/) protocol.

## Features
- **SimpleFIN Bridge Sync:** One-time Setup Token claim, on-demand sync, and automatic **daily background refreshes** on the server.
- **Transactions:** Search, filter, sort by date or amount, inline categorization, multi-select bulk recategorization (with Shift-click range select), and merchant auto-rules.
- **Net Worth Over Time:** Tracks assets, liabilities, and net worth across connected accounts, manual accounts, and **King County Assessor** real estate valuation lookup by address or PIN — with daily refresh of property values.
- **Future Net Worth (on the Net Worth page):** Yearly projection from current net worth using expected investment growth, income, retirement age, Social Security, expenses, and inflation — in nominal and today's dollars.
- **Monthly Cash Flow:** Grouped monthly income vs. spending with net cash flow trend and savings rate (excluding internal transfers).
- **Category & Merchant Breakdown:** Interactive charts and drill-down tables aggregated by category (with monthly budgets) or normalized merchant.
- **Federal Tax Estimator:** 2025, 2026, and 2027 IRS ordinary brackets, stacked 0%/15%/20% qualified dividend brackets, 3.8% NIIT, and Schedule SE self-employment tax — externalized in `src/data/federal-tax-params.json`.
- **Server Persistence + Offline PWA:** Atomically saves state to `data/state.json` (`0600` permissions, gitignored) with `localStorage` offline caching, CSV/JSON export, and JSON backup restore.

## Quick Start

```bash
npm install
npm run build
npm start
```

Open [http://localhost:3001](http://localhost:3001).

### Development
```bash
npm run dev   # Vite dev server (:5173) + TypeScript API server (:3001)
npm test      # Run Vitest unit & API tests
```

## Deploying on Dokku

This repo includes a multi-stage `Dockerfile` and a `CHECKS` file for zero-downtime Dokku deploys.

On your Dokku server:
```bash
# 1. Create the app
dokku apps:create finpulse

# 2. Mount persistent storage for data/state.json
dokku storage:ensure-directory finpulse --chown false
dokku storage:mount finpulse /var/lib/dokku/data/storage/finpulse:/app/data

# 3. Map HTTP port 80 -> container port 5000
dokku ports:set finpulse http:80:5000

# 4. (Recommended) Enable Basic Auth so your financial data is password-protected
dokku http-auth:enable finpulse <username> <password>

# 5. (Optional) Configure daily SimpleFIN sync interval (defaults to 24h)
dokku config:set finpulse SIMPLEFIN_SYNC_INTERVAL_HOURS=24
```

From your local machine:
```bash
git remote add dokku dokku@<your-dokku-host>:finpulse
git push dokku main
```

Then enable HTTPS on your Dokku server (required for PWA install & Service Worker):
```bash
dokku domains:set finpulse finpulse.<your-domain>
dokku letsencrypt:enable finpulse
```

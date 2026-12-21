# Rec.gov Permit Tracker

A $0-infrastructure wilderness permit cancellation tracker for Recreation.gov (defaulting to **Aravaipa Canyon Wilderness — West Trailhead**).

**Live PWA:** https://brian727.github.io/aravaipa-alerts/

---

## How It Works

1. **Mobile-first PWA (`web/`):** Friends install the web app on iOS or Android, choose a Permit ID, Division ID, minimum party size, and optional weekends-only filter, and subscribe to **Web Push** notifications (VAPID).
2. **Database (Supabase + RLS):** Subscriptions are stored in Postgres with Row Level Security so browsers can insert their own push subscription without reading anyone else's.
3. **Scheduled Poller (`check-aravaipa.ts`):** Runs hourly via **GitHub Actions** (`Node 24` native TypeScript), polls Recreation.gov once per unique `(permit_id, division_id)` pair, diffs against saved state (`permit-state.json` / `aravaipa-state.json`), and fans out Web Push notifications (plus optional `ntfy.sh` alerts). Expired `404`/`410` push subscriptions are automatically cleaned up.

---

## Project Structure

- `check-aravaipa.ts` — Multi-permit Recreation.gov poller, state diffing, and Web Push / `ntfy` notifier
- `web/` — Installable PWA (`index.html`, `app.js`, `sw.js`, `manifest.webmanifest`, `icon.svg`, `bg.jpg`)
- `.github/workflows/check-aravaipa.yml` — Hourly cron workflow
- `.github/workflows/deploy-pages.yml` — Auto-deploys `web/` to GitHub Pages
- `v2-ideas.md` — Planned V2 features

---

## Local Development

```powershell
npm install
npm run typecheck
npx serve web
```

### Environment Variables / GitHub Secrets

| Variable | Purpose |
| --- | --- |
| `NTFY_TOPIC` | Optional `ntfy.sh` topic for Aravaipa West alerts |
| `SUPABASE_URL` | Supabase project URL |
| `SUPABASE_SECRET_KEY` | Supabase secret key (server/Actions only) |
| `VAPID_PUBLIC_KEY` | Web Push VAPID public key |
| `VAPID_PRIVATE_KEY` | Web Push VAPID private key (server/Actions only) |

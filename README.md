# Taskitser: a store for Claude skills

Sell or give away your Claude skills. It runs entirely on **Cloudflare**, with **Stripe** for payments:

| Piece | Service | Why |
|---|---|---|
| Website + API | Cloudflare **Workers** (React Router v8 SSR + Hono) | Fast everywhere, no servers |
| Skill files (any size) | Cloudflare **R2** | No egress fees, up to 5 TB per object |
| Skills, orders, reviews | Cloudflare **D1** (SQLite) | Small data only, never files |
| Payments | **Stripe Checkout** | Cards, wallets, tax; no buyer accounts needed |
| Emails | **Resend** | Sends buyers their permanent link |
| Spam protection (optional) | Cloudflare **Turnstile** | Free, invisible for most people |

Store name, currency and seller details live in [`app/lib/site.ts`](app/lib/site.ts). The visual design rules are in [`design-system/MASTER.md`](design-system/MASTER.md); read them before changing the UI.

---

## How big skills (100 MB → several GB) are handled

Large uploads are what usually break a SaaS: request-size limits, memory blow-ups, timeouts, a bloated repo. This app avoids all of them:

1. **Files never go in the repo or the database.** They live in R2. Git only holds code, so deploys stay small and fast. *Never commit skill files to this repo.*
2. **Chunked multipart uploads.** In the studio you drop a skill **folder** or a **.zip**. The browser splits it into **16 MB parts** and uploads 4 in parallel into an R2 multipart upload. Every part is far below Cloudflare's 100 MB request limit, on every plan.
3. **Folders are zipped in your browser as a stream.** Parts are sent as the zip is produced, so a 3 GB folder never sits in memory. `SKILL.md` is detected automatically and fills in the name and description.
4. **Failed parts are retried** with exponential backoff (6 tries), so one dropped request doesn't kill a 2 GB upload. Cancel aborts the upload on the server, and a daily cron removes anything abandoned.
5. **Downloads are streamed, not buffered.** They support HTTP Range, so browsers and download managers can **resume** a broken download.
6. **What's inside.** While you upload, the browser records the package's file list (from the folder, or from the zip's index without unpacking it). Buyers see it as a file tree on the skill page.
7. **Versioning.** Every upload is a new version. Buyers always get the latest one (lifetime updates), and you can roll back with one click.

The size limit per package is `MAX_UPLOAD_GB` in `wrangler.jsonc` (default 5).

---

## Run locally

```powershell
npm install
```
```powershell
npm run db:migrate:local
```
```powershell
copy .dev.vars.example .dev.vars
```

Edit `.dev.vars` (set at least `ADMIN_PASSWORD` and `SESSION_SECRET`), then:

```powershell
npm run dev
```

Open http://localhost:5173. The studio is at http://localhost:5173/admin. Local database and files live in `.wrangler/` (git-ignored).
`npm run preview` runs the production build locally, including the security headers.

---

## Deploy to Cloudflare

The studio's **Overview** page has a **Before you go live** checklist that checks the items below against your live settings. When it says *Ready to sell*, you're done.

> **Plan:** use **Workers Paid** ($5/month). The free plan allows only 10 ms of CPU per request, which server-rendered pages can exceed. R2 and D1 usage for a store like this stays within their free allowances.

### 1. Create the database and the bucket (one time)

```powershell
npx wrangler login
```
```powershell
npx wrangler d1 create skillvault-db
```
```powershell
npx wrangler r2 bucket create skillvault-files
```

Copy the `database_id` printed by `d1 create` into `wrangler.jsonc`, replacing `REPLACE_WITH_YOUR_D1_DATABASE_ID`.

### 2. Fill in your details

- **`app/lib/site.ts`:** store name, currency and **`legal`** (seller name, address, country). These appear on the Terms, Privacy and Refund pages, which Stripe requires for live accounts. The texts are starting templates: read them and have them checked for your country.
- **`wrangler.jsonc` → `vars`:** `SUPPORT_EMAIL` (required), and optionally `NOTIFY_EMAIL`, `TURNSTILE_SITE_KEY`, `STRIPE_AUTOMATIC_TAX`, `MAX_DOWNLOADS_PER_DAY`, `MAX_UPLOAD_GB`.

### 3. Deploy

**From the Git repo (recommended).** Push this repo to GitHub or GitLab. In Cloudflare, go to **Workers & Pages → Create → Import a repository** and set:

- Build command: `npm run build`
- Deploy command: `npx wrangler d1 migrations apply DB --remote && npx wrangler deploy`

Every push to `main` then redeploys and applies new database migrations automatically.

**Or from your machine:** `npm run deploy`.

### 4. Add the secrets

In **Workers → taskitskills → Settings → Variables and Secrets** (type *Secret*), or with `npx wrangler secret put NAME`:

| Secret | Required | Value |
|---|---|---|
| `ADMIN_PASSWORD` | yes | 12+ characters, for `/admin` |
| `SESSION_SECRET` | yes | 64 random hex characters (`openssl rand -hex 32`) |
| `STRIPE_SECRET_KEY` | yes | `sk_live_…` (use `sk_test_…` until a test purchase works) |
| `STRIPE_WEBHOOK_SECRET` | yes | `whsec_…` from step 5 |
| `RESEND_API_KEY` | yes | Sends buyers their link and powers "My purchases" |
| `EMAIL_FROM` | yes | e.g. `Taskitser <store@yourdomain.com>`, on a domain verified in Resend |
| `TURNSTILE_SECRET_KEY` | optional | Spam protection for reviews and the purchases form |

### 5. Stripe

1. **Activate your account** in the Stripe dashboard (business details, bank account). Where Stripe asks for policies, link your `/terms`, `/privacy` and `/refunds` pages.
2. **Webhook:** Developers → Webhooks → **Add endpoint**
   - URL: `https://YOUR-DOMAIN/api/stripe/webhook` (the studio checklist shows the exact URL with a copy button)
   - Events: `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `charge.refunded`
   - Put its signing secret in `STRIPE_WEBHOOK_SECRET`.
3. **Receipts:** Settings → Customer emails → turn on *Successful payments*.
4. **Tax (if you must charge VAT or sales tax):** set up Stripe Tax and choose a digital-goods default product tax code, then set `STRIPE_AUTOMATIC_TAX` to `"true"`.
5. **Test before going live:** with `sk_test_…` keys, buy a skill with card `4242 4242 4242 4242`. Check that the download page and email arrive, then refund it in Stripe and confirm the link stops working. Then replace both Stripe secrets with the live ones; the live webhook has its own signing secret.

How it behaves:
- Orders are created by the webhook **and** by the success page. Whichever arrives first wins and the other is ignored, so a buyer who closes the tab still gets their order. If the webhook fails, Stripe retries it for up to 3 days.
- A full refund disables that buyer's download link; partial refunds keep access.
- Buyers tick a box agreeing to immediate delivery (needed for digital content in the EU), and checkout links to your terms.
- Each purchase allows `MAX_DOWNLOADS_PER_DAY` downloads per 24 hours, so a shared link stops being useful quickly.

**Testing webhooks locally:** install the Stripe CLI, run `stripe listen --forward-to localhost:5173/api/stripe/webhook`, and put the `whsec_…` it prints into `.dev.vars`.

### 6. Custom domain

**Workers → taskitskills → Settings → Domains & Routes → Add custom domain.** Then point the Stripe webhook at that domain.

### 7. Recommended hardening

- Put `/admin*` behind **Cloudflare Access** (Zero Trust, free up to 50 users) for one-time-code or SSO sign-in on top of the password.
- Create a **Turnstile** widget (Cloudflare dashboard → Turnstile, free) for your domain, then set `TURNSTILE_SITE_KEY` and `TURNSTILE_SECRET_KEY`.

Already built in: a per-request Content Security Policy, HSTS and other security headers, rate limits on sign-in, reviews, checkout and recovery emails, signed webhooks, private file storage, and daily cleanup of abandoned uploads.

---

## Ratings and reviews

- **Paid skills:** only verified buyers can review, from their download page. One review per purchase, editable later. Reviews publish immediately with a *Verified buyer* label.
- **Free skills:** anyone can review on the skill page with a name and email (the email is never shown). These wait for your approval.
- In **Studio → Reviews** you can publish, hide or delete reviews and reply publicly. The average rating shows on folder cards, on the skill page and in search-engine data.
- Reviews with links are rejected. Bots are filtered by a hidden field, rate limits, and Turnstile when configured.

## Using the studio

1. Go to `/admin`, then **New skill**.
2. Drop your skill folder (or a `.zip`) into **Skill file**. The name, web address and description are filled in from `SKILL.md`.
3. Write the description (Markdown), set a price (`0` makes it free), pick a folder color and add a background image.
4. Set the status to **Published** and click **Save changes**.
5. To ship an update, drop the new folder in. It becomes the live version, and every past buyer's link serves it automatically.

Skills that have buyers can't be deleted, only **archived**: the listing is hidden but buyers' links keep working.

## Project layout

```
app/
  routes/            storefront, legal pages and studio (React Router)
  components/        UI: folders, reviews, Uploader.tsx (chunked upload engine)
  .server/           database, auth, Stripe, reviews, email, rate limits, file streaming
  entry.server.tsx   server rendering + Content Security Policy
  lib/site.ts        store name, currency, seller details
workers/
  app.ts             Worker entry: security headers, /api → Hono, the rest → React Router
  api.ts             upload / download / webhook endpoints
migrations/          database schema (applied automatically on deploy)
design-system/       visual design rules
wrangler.jsonc       Cloudflare bindings and settings
```

## Subscriber price

Anyone can buy at the normal price. While `YOUTUBE_CHANNEL` is set in `wrangler.jsonc`, people who subscribe, send a screenshot on
`/subscribe` and are approved by you in **Studio → Subscribers** pay the subscriber price and can download the free skills. Empty it for one
price and open free downloads. Set a **Subscriber price** per skill in the editor; empty means everyone pays the normal price.

## Coming soon and wishlist

Set a skill's status to **Coming soon** to show its page with a wishlist form. **Studio → Wishlist** shows who is waiting. Publishing the skill
emails each of them once.

Both need `supabase/migrations/20261227_subscribers_and_wishlist.sql`, run in the Supabase SQL Editor **before** deploying.

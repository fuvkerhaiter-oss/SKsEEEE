# Project Status — Taskitser

## Completed
- Store app (React Router on Cloudflare Workers) — initial commit `3f2e120`
- Database moved to Supabase; Worker config updated — `8f9afd0`
- YouTube preview videos on skills; download protection updates — `fd4ca4c`
- Google AdSense and Carbon ads — `c1fc7f2`, `39594e9`

## Current task
- Renamed Skillvault to Taskitser; anyone buys at the normal price, approved subscribers pay less and get the free skills; coming-soon skills with an email wishlist — tested locally, pushed to `main` on 2026-12-27
  - Server: `app/.server/subscribers.ts`, `app/.server/wishlist.ts`; UI: `app/components/Access.tsx`, `app/components/Wishlist.tsx`
  - Pages: `/subscribe`, `/subscribe/open/:token`, `/wishlist/remove/:token`, studio `subscribers` and `wishlist`
  - Migration: `supabase/migrations/20261227_subscribers_and_wishlist.sql` — run on the live database, 2026-12-27
  - The R2 bucket keeps the name `skillvault-files` (it holds the live files)

## Known bugs
- None recorded

## Next steps
- Approved people see a one-time "You're approved" message and a "Subscriber" label (`ApprovedNotice`, `AccessLink` in `app/components/Access.tsx`)
- Both prices are shown side by side ("for subscribers only") when a skill has a lower subscriber price: `app/components/Price.tsx`
- Change the sender name in the `EMAIL_FROM` secret if it still says Skillvault

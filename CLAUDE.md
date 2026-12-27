# Taskitser (taskitser.com)

Store for Claude skills. React Router 8 on Cloudflare Workers (`taskitskills`), Supabase (Postgres) for data, R2 for skill files, Stripe for payments, Resend for email. Deploys automatically on push to `main`.

## Where things are
- Routes: `app/routes.ts`; pages in `app/routes/`, studio in `app/routes/admin/`
- Server logic: `app/.server/` (db, stripe, email, subscribers, wishlist, download-access, zip-watermark, ads, analytics)
- API (uploads, downloads, webhooks): `workers/api.ts`
- Config and public vars: `wrangler.jsonc`; secrets list: `.dev.vars.example`
- DB changes: `supabase/migrations/*.sql` (run by hand in the Supabase SQL editor; `migrations/` is the old D1 schema)
- Design rules: `design-system/MASTER.md`

## Codebase questions
`graphify-out/graph.json` holds a knowledge graph of this repo. For "how does X work / what calls Y", run `graphify query "<question>"` before reading files. After big changes: `graphify . --update`.

## Working rules
- Search with Grep/Glob, then read only the needed line ranges. Never print whole large files.
- Name exact files in plans and edits; don't scan the repo to rediscover structure listed above.
- Send web research and wide exploration to a subagent; keep only its conclusion.
- Check changes with `npx tsc -b`; build with `npm run build` only when needed.
- Keep replies short. Keep `PROJECT_STATUS.md` current.

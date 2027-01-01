# THE PASS — v5 Rollout (Photo Shelf Scan + Put Away Groceries + Prep Tasks + Editable Streams + Scoped Docket)

## Step 1: Run the SQL Migration in Supabase (1 minute)
1. Open **Supabase Dashboard -> SQL Editor -> New Query**.
2. Paste `supabase/migrations/20270101_v4_streams_prep_storage.sql` and click **Run**.

## Step 2: Deploy the New `scan-inventory` Edge Function (1 minute)
1. Open **Supabase Dashboard -> Edge Functions -> Deploy a new function** (or CLI: `supabase functions deploy scan-inventory`).
2. Name it `scan-inventory` and paste `supabase/functions/scan-inventory/index.ts`.
3. It uses your existing `GEMINI_API_KEY` secret and `gemini-3.5-flash-lite`.

## Step 3: Upload the Files to GitHub (2 minutes)
Extract `the-pass-github-update-v5.zip` directly into the root of your repository, overwriting:
- `src/App.tsx`
- `src/index.css`
- `src/main.tsx`
- `public/sw.js`
- `public/_headers`
- `supabase/functions/scan-inventory/index.ts`
- `supabase/migrations/20270101_v4_streams_prep_storage.sql`

Commit and push to `main`. Wait for Cloudflare to finish deploying.

# THE PASS — v6.1 Complete Update (Multi-Dish Service Expediter + Recipe Versioning + Write/Paste Sheet)

## Step 1: Run the SQL Migration in Supabase (30 seconds)
1. Open **Supabase Dashboard -> SQL Editor -> New Query**.
2. Paste `supabase/migrations/20270101_v6_recipe_versions.sql` and click **Run**.
   *(Skip if you already ran v6. If you haven't run `20270101_v4_streams_prep_storage.sql`, run that too.)*

## Step 2: Deploy the New `plan-service` Edge Function (1 minute)
1. Open **Supabase Dashboard -> Edge Functions -> Deploy a new function** (or CLI: `supabase functions deploy plan-service`).
2. Name it `plan-service` and paste `supabase/functions/plan-service/index.ts`.
3. Uses your existing `GEMINI_API_KEY` secret and `gemini-3.5-flash-lite`.

## Step 3: Upload the Files to GitHub (2 minutes)
Extract `the-pass-github-update-v6.1.zip` directly into the root of your repository, overwriting:
- `src/App.tsx`
- `src/index.css`
- `src/main.tsx`
- `public/sw.js`
- `public/_headers`
- `supabase/functions/plan-service/index.ts`
- `supabase/functions/scan-inventory/index.ts`
- `supabase/migrations/20270101_v4_streams_prep_storage.sql`
- `supabase/migrations/20270101_v6_recipe_versions.sql`

Commit and push to `main`, and wait for Cloudflare's green **Success** build.

## What's New in v6.1
- **Multi-Dish Service Mode & AI Expediter:** Tap **🔥 Serve Day** on any day in Plan (or **Load Today's Plan** / **+ Add Dish** in Service Mode) to combine mains, sides, or staggered Kids + Adults meals on one firing board with per-dish serve times, unified Mise en Place, Kitchen Kit toggles, and **★ Optimize Service** for oven-temp compromises and re-timed firing schedules.
- **Recipe Editing & Versioning:** Edit any recipe with recent Cook's Log notes pinned at the top, save fixes or bump `v1.0 -> v1.1 / v2.0`, and restore snapshots from Revision History.
- **Cleaner Recipe Adding (`✎ Write / Paste`):** Compact URL bar + full lined-notebook sheet with AI Parse and Manual Spec modes.

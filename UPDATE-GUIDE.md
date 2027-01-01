# THE PASS — v6.5 Complete Update (Kitchen Ideas + Stock Matching Fix + Multi-Dish Service Mode + Versioning)

## Step 1: Deploy the New `suggest-ideas` Edge Function (1 minute)
1. Open **Supabase Dashboard -> Edge Functions -> Deploy a new function** (or CLI: `supabase functions deploy suggest-ideas`).
2. Name it `suggest-ideas` and paste `supabase/functions/suggest-ideas/index.ts`.
3. Uses your existing `GEMINI_API_KEY` secret and `gemini-3.5-flash-lite`.

## Step 2: Update `src/App.tsx` on GitHub (1 minute)
- Overwrite `src/App.tsx` in your repo (or extract the whole `v6.5` zip into your repo root), commit to `main`, and wait for Cloudflare's green **Success** build.

## What's New in v6.5
- **★ Kitchen Ideas Modal (Archive & Zones):** Describe what you want to make (breakfast, sweet bake, quick lunch, use-soon rescue) or tap a preset chip to get 4 tailored ideas built directly from your stocked Zones—with **In Stock Only** vs **Flexible (1–2 Extras)** toggles, one-tap **★ Turn into Full Recipe** (saves straight to Archive), and **+ Missing to Docket**.
- **Includes all v6–v6.4 updates:** Exact normalized stock matching (no more peanut butter matching butter), sequential Service Mode steps, Clear Ticket button, Start Now forward-clock mode, Multi-Dish AI Expediter, Recipe Versioning, and Write/Paste Notebook Sheet.

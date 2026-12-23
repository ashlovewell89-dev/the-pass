# THE PASS — Weekend Launch Guide

## 1. Spin Up Supabase (10 mins)
1. Create a free project at https://supabase.com (choose London `eu-west-2` region).
2. Open **SQL Editor**, paste `supabase/01_schema.sql`, and click **Run**.
3. Go to **Authentication -> Providers** and enable **Email** (or **Google**).
4. Copy your **Project URL** and **Publishable/Anon Key** into `.env.local`.

## 2. Deploy the 4 AI & Calendar Edge Functions (10 mins)
1. Install Supabase CLI (`brew install supabase/tap/supabase` or `npm i -g supabase`).
2. Get a Gemini API key from Google AI Studio (https://aistudio.google.com).
3. Run:
   ```bash
   supabase login
   supabase link --project-ref YOUR_PROJECT_REF
   supabase secrets set GEMINI_API_KEY=your_key_here
   supabase functions deploy capture-recipe
   supabase functions deploy generate-sketch
   supabase functions deploy fetch-calendar
   supabase functions deploy draft-week
   ```

## 3. Connect Your Shared Household & Google Calendar (5 mins)
1. Sign up two accounts (you and Lauren).
2. Insert one row in `households` and link both `user_id`s in `household_members`.
3. In Google Calendar (web) -> Settings -> your shared calendar -> copy **Secret address in iCal format** and save it in `households.calendar_ics_urls`.

## 4. Scaffold Next.js PWA & Deploy to Vercel (15 mins)
1. Run `npx create-next-app@latest the-pass --ts --tailwind --app`
2. Install Supabase SDK: `npm install @supabase/supabase-js @supabase/ssr`
3. Drop `lib/kitchen-logic.ts` and `public/manifest.json` into your project.
4. Push to GitHub and import into https://vercel.com (add the two `NEXT_PUBLIC_` env vars).
5. On Chrome (Pixel) or Safari (iPhone), open your Vercel URL and tap **Add to Home Screen**.

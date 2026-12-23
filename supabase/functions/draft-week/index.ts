// Supabase Edge Function: "Draft My Week" Anti-Decision-Fatigue Planner
// Balances Fridge 'use_soon', Freezer stash, busy Calendar evenings, and Multi-Stream preferences.

import { serve } from "https://deno.land/std@0.168.0/http/server.ts";

const GEMINI_API_KEY = Deno.env.get("GEMINI_API_KEY")!;
const MODEL = "gemini-2.5-flash-lite";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const DRAFT_SCHEMA = {
  type: "OBJECT",
  properties: {
    rationale: { type: "STRING" },
    days: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          plan_date: { type: "STRING" },
          stream_id: { type: "STRING" }, // 'shared', 'us', or 'kids'
          recipe_id: { type: "STRING" },
          off_menu_title: { type: "STRING" },
          is_leftover_chain: { type: "BOOLEAN" },
          reason: { type: "STRING" },
        },
        required: ["plan_date", "stream_id", "reason"],
      },
    },
  },
  required: ["rationale", "days"],
};

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  try {
    const { weekDates, recipes, inventory, calendarEvents } = await req.json();

    const useSoon = (inventory || []).filter((i: any) => i.zone === "fridge" && i.status === "use_soon");
    const freezer = (inventory || []).filter((i: any) => i.zone === "freezer" && (i.quantity || 0) > 0);

    const prompt = `You are the head chef planner for THE PASS. Draft a practical 7-day dinner plan for dates: ${weekDates.join(", ")}.
Constraints:
1. Prioritise using Fridge 'use_soon' items early in the week: ${JSON.stringify(useSoon)}.
2. Suggest pulling from Freezer stash on busy evenings: ${JSON.stringify(freezer)}.
3. Calendar events this week (prefer <25 min or freezer meals when impacts_dinner is true): ${JSON.stringify(calendarEvents)}.
4. Available Recipe Archive: ${JSON.stringify(
      (recipes || []).map((r: any) => ({
        id: r.id,
        title: r.title,
        active_mins: r.active_mins,
        is_batch_cookable: r.is_batch_cookable,
        tags: r.tags,
      }))
    )}.
5. Use stream_id 'shared' when everyone eats together, or split into 'kids' and 'us' on date/late-evening nights. Chain leftovers on batch-cookable dishes.`;

    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent?key=${GEMINI_API_KEY}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: {
            responseMimeType: "application/json",
            responseSchema: DRAFT_SCHEMA,
          },
        }),
      }
    );

    const data = await res.json();
    const jsonText = data?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!jsonText) throw new Error(data?.error?.message || "Draft failed");

    return new Response(jsonText, {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (err) {
    return new Response(JSON.stringify({ error: (err as Error).message }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});

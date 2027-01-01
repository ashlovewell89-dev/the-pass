// Supabase Edge Function: Inventory-Aware Kitchen Ideas
// Deploy: supabase functions deploy suggest-ideas

import { serve } from "https://deno.land/std@0.168.0/http/server.ts";

const MODEL = "gemini-3.5-flash-lite";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const IDEAS_SCHEMA = {
  type: "OBJECT",
  properties: {
    summary: { type: "STRING" },
    ideas: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          title: { type: "STRING" },
          pitch: { type: "STRING" },
          est_mins: { type: "NUMBER" },
          uses_from_stock: {
            type: "ARRAY",
            items: {
              type: "OBJECT",
              properties: {
                name: { type: "STRING" },
                zone: { type: "STRING" },
                is_use_soon: { type: "BOOLEAN" },
              },
              required: ["name"],
            },
          },
          missing_items: {
            type: "ARRAY",
            items: { type: "STRING" },
          },
          matched_recipe_id: { type: "STRING", nullable: true },
          matched_recipe_title: { type: "STRING", nullable: true },
        },
        required: ["title", "pitch", "est_mins", "uses_from_stock", "missing_items"],
      },
    },
  },
  required: ["summary", "ideas"],
};

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  try {
    const apiKey = Deno.env.get("GEMINI_API_KEY");
    if (!apiKey) throw new Error("GEMINI_API_KEY secret is not configured");

    const { brief, stock_mode, prioritise_use_soon, today, inventory, existing_recipes } = await req.json();
    if (!brief || !String(brief).trim()) {
      throw new Error("Please describe what you want to make");
    }

    const modeRule =
      stock_mode === "in_stock_only"
        ? "STRICT IN-STOCK ONLY: Only suggest dishes that can be made strictly from the stocked inventory below plus universal basics (salt, black pepper, water). missing_items MUST be an empty array []."
        : "FLEXIBLE MODE: Base each dish primarily on the stocked inventory below, allowing at most 1-2 small missing items listed clearly in missing_items.";

    const useSoonRule = prioritise_use_soon
      ? "PRIORITISE USE-SOON: Give preference to items marked status 'use_soon' or with expiry_date within 3 days of today, and set is_use_soon: true on those items in uses_from_stock."
      : "No special priority on use_soon items, though still flag is_use_soon: true if used.";

    const prompt = `You are a creative, practical UK home-kitchen chef assistant for THE PASS.
Today's date is ${today || "today"}.

USER BRIEF:
"${brief}"

RULES:
1. Return 4 distinct, genuinely appetizing, practical UK kitchen ideas that directly fit the user's brief.
2. ${modeRule}
3. ${useSoonRule}
4. Be honest about exact ingredients — do NOT confuse distinct items (e.g. peanut butter is NOT dairy butter; coconut milk is NOT cow's milk).
5. In uses_from_stock, list the exact items from the user's inventory that each dish uses (with their zone name).
6. If one of the user's existing Archive recipes genuinely fits the brief and available stock, you may include it as one of the ideas and populate matched_recipe_id and matched_recipe_title with its exact id and title; otherwise leave them null.
7. Keep pitches concise (1-2 vivid sentences) and realistic for a UK home kitchen.

STOCKED INVENTORY:
${JSON.stringify(inventory || [], null, 2)}

EXISTING ARCHIVE RECIPES:
${JSON.stringify(existing_recipes || [], null, 2)}`;

    const geminiRes = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent?key=${encodeURIComponent(apiKey)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: {
            responseMimeType: "application/json",
            responseSchema: IDEAS_SCHEMA,
          },
        }),
      }
    );

    const data = await geminiRes.json();
    if (!geminiRes.ok) {
      throw new Error(data?.error?.message || `Gemini API error (${geminiRes.status})`);
    }

    const parts = data?.candidates?.[0]?.content?.parts || [];
    const textPart = parts.find((p: any) => !p.thought && typeof p.text === "string")?.text;
    if (!textPart) throw new Error("No ideas returned");

    return new Response(textPart, {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (err) {
    return new Response(JSON.stringify({ error: (err as Error).message }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});

// Supabase Edge Function: Multimodal Recipe Capture (URL, Text, Voice transcript, or Photo)
// Deploy: supabase functions deploy capture-recipe --no-verify-jwt (or keep JWT verified for auth)

import { serve } from "https://deno.land/std@0.168.0/http/server.ts";

const GEMINI_API_KEY = Deno.env.get("GEMINI_API_KEY")!;
const MODEL = "gemini-2.5-flash-lite";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const RECIPE_SCHEMA = {
  type: "OBJECT",
  properties: {
    title: { type: "STRING" },
    description: { type: "STRING" },
    active_mins: { type: "INTEGER" },
    total_mins: { type: "INTEGER" },
    base_portions: { type: "NUMBER" },
    equipment: { type: "ARRAY", items: { type: "STRING" } },
    tags: { type: "ARRAY", items: { type: "STRING" } },
    is_batch_cookable: { type: "BOOLEAN" },
    ingredients: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          qty: { type: "NUMBER" },
          unit: { type: "STRING" },
          name: { type: "STRING" },
          prep: { type: "STRING" },
          aisle: { type: "STRING" },
          is_pantry: { type: "BOOLEAN" },
        },
        required: ["qty", "unit", "name", "aisle", "is_pantry"],
      },
    },
    steps: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          step_num: { type: "INTEGER" },
          text: { type: "STRING" },
          duration_mins: { type: "INTEGER" },
          active: { type: "BOOLEAN" },
          parallel: { type: "BOOLEAN" },
        },
        required: ["step_num", "text", "duration_mins", "active", "parallel"],
      },
    },
  },
  required: ["title", "active_mins", "total_mins", "base_portions", "ingredients", "steps"],
};

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  try {
    const { rawText, sourceUrl, imageBase64, mimeType } = await req.json();

    let textPayload = rawText || "";
    if (sourceUrl && !textPayload) {
      const pageRes = await fetch(sourceUrl);
      const html = await pageRes.text();
      // Strip scripts/styles to keep token count tiny
      textPayload = html
        .replace(/<script[\s\S]*?<\/script>/gi, "")
        .replace(/<style[\s\S]*?<\/style>/gi, "")
        .replace(/<[^>]+>/g, " ")
        .replace(/\s+/g, " ")
        .slice(0, 18000);
    }

    const parts: any[] = [
      {
        text: `You are a culinary data parser for a UK kitchen app called THE PASS.
Extract the recipe into clean, structured UK metric JSON.
Rules:
- Convert US cups/oz/F to UK metric (g, ml, C) where sensible.
- Split every ingredient into qty, unit, name, prep (e.g., "finely diced"), UK supermarket aisle (Produce, Meat & Fish, Dairy, Bakery, Pantry, Spices, Frozen), and is_pantry (true for salt, pepper, olive oil, common spices, flour).
- Break method steps into timed actions with duration_mins, active (true if hands-on), and parallel (true if it can run while another passive step cooks).
Input:
${textPayload}`,
      },
    ];

    if (imageBase64) {
      parts.push({
        inline_data: {
          mime_type: mimeType || "image/jpeg",
          data: imageBase64,
        },
      });
    }

    const geminiRes = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent?key=${GEMINI_API_KEY}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{ parts }],
          generationConfig: {
            responseMimeType: "application/json",
            responseSchema: RECIPE_SCHEMA,
          },
        }),
      }
    );

    const data = await geminiRes.json();
    const jsonText = data?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!jsonText) throw new Error(data?.error?.message || "No recipe extracted");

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

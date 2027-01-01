// Supabase Edge Function: Multi-Dish Service Expediter
// Deploy: supabase functions deploy plan-service

import { serve } from "https://deno.land/std@0.168.0/http/server.ts";

const MODEL = "gemini-3.5-flash-lite";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const SERVICE_SCHEMA = {
  type: "OBJECT",
  properties: {
    summary: { type: "STRING" },
    compromises: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          title: { type: "STRING" },
          detail: { type: "STRING" },
        },
        required: ["title", "detail"],
      },
    },
    steps: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          clock_start: { type: "STRING" },
          clock_end: { type: "STRING" },
          duration_mins: { type: "NUMBER" },
          dish_title: { type: "STRING" },
          stream_label: { type: "STRING" },
          text: { type: "STRING" },
          equipment: { type: "STRING" },
          is_compromise: { type: "BOOLEAN" },
        },
        required: ["clock_start", "clock_end", "duration_mins", "dish_title", "text"],
      },
    },
  },
  required: ["summary", "compromises", "steps"],
};

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  try {
    const apiKey = Deno.env.get("GEMINI_API_KEY");
    if (!apiKey) throw new Error("GEMINI_API_KEY secret is not configured");

    const { dishes, kit, timing_mode, start_time } = await req.json();
    if (!Array.isArray(dishes) || dishes.length === 0) {
      throw new Error("No dishes provided for service planning");
    }

    const prompt = `You are a calm, restaurant-trained UK head chef and expediter for THE PASS.
Build a single coordinated, chronological firing schedule for all dishes on this service ticket.

AVAILABLE KITCHEN KIT:
${JSON.stringify(kit || { ovens: 1, hob_rings: 4 }, null, 2)}

DISHES ON TICKET (each with its own target serve_time and stream_label):
${JSON.stringify(dishes, null, 2)}

RULES:
1. ${timing_mode === "start_now" && start_time ? `The cook is STARTING RIGHT NOW at ${start_time}. Do NOT schedule any step before ${start_time}. Work forward from ${start_time} so all dishes finish together at the earliest realistic serve time (and state that final serve time in "summary").` : `Respect each dish's exact target serve_time (e.g., Kids dinner at 17:30 and Adults dinner at 19:30, or Roast + 3 sides all landing at 19:00).`}
2. Detect real equipment bottlenecks (especially single-oven temperature conflicts, shelf space, and hob ring limits).
3. When oven temperatures conflict across simultaneous dishes, pick a smart culinary compromise (e.g. split the difference at 190°C Fan, use top vs bottom shelf, use resting time of roast meat to crank oven to 220°C for roasties/Yorkshires, or offload a side to Air Fryer / BBQ / Sous-Vide if enabled in KIT).
4. List every concrete compromise clearly in "compromises" (keep it empty if there are no conflicts).
5. Return "steps" in strict chronological order using 24h HH:MM format for clock_start and clock_end.
6. Bake any adjusted temperatures, shelf positions, resting windows, and preheating steps directly into the step text (use UK Celsius / Fan temps).
7. Mark is_compromise: true on any step whose temperature, timing, or equipment was modified from the original recipe to make the service work.
8. Include a concise "equipment" label where helpful (e.g. "Oven 190°C Fan", "Hob", "Air Fryer", "Prep", "Rest").`;

    const geminiRes = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent?key=${encodeURIComponent(apiKey)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: {
            responseMimeType: "application/json",
            responseSchema: SERVICE_SCHEMA,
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
    if (!textPart) throw new Error("No service schedule returned");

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

// Supabase Edge Function: Photo Inventory Shelf Scanner
// Deploy: supabase functions deploy scan-inventory

import { serve } from "https://deno.land/std@0.168.0/http/server.ts";

const MODEL = "gemini-3.5-flash-lite";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const INVENTORY_SCHEMA = {
  type: "OBJECT",
  properties: {
    items: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          name: { type: "STRING" },
          quantity: { type: "NUMBER" },
          unit: { type: "STRING" },
          status: { type: "STRING" },
          notes: { type: "STRING" },
        },
        required: ["name", "quantity", "unit", "status"],
      },
    },
  },
  required: ["items"],
};

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  try {
    const apiKey = Deno.env.get("GEMINI_API_KEY");
    if (!apiKey) throw new Error("GEMINI_API_KEY secret is not configured");

    const { imageBase64, mimeType, zoneName, zoneKind } = await req.json();
    if (!imageBase64) throw new Error("No image provided");

    const geminiRes = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent?key=${encodeURIComponent(apiKey)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [
            {
              parts: [
                {
                  text: `You are a UK kitchen inventory assistant for THE PASS.
Identify all clearly visible food, drink, spice, or cooking items in this photo of a ${zoneName || "kitchen"} (${zoneKind || "cupboard"}).
Rules:
- Use concise, clean UK item names (e.g. "Chopped Tomatoes", "Cheddar Cheese", "Soy Sauce", "Basmati Rice").
- Count visible items accurately into quantity (integer/number).
- Choose unit from: item, portions, g, kg, ml, L, tin, jar, pack, bag, bottle, bunch.
- Choose status from: fresh (for fridge produce/dairy/meat), stocked (for cupboard/freezer staples), use_soon (if clearly half-used/wilting), low (if nearly empty).
- Put brief helpful detail in notes if visible (e.g. "Opened", "Half full", "Smoked").
- Skip non-food clutter unless it is a clear kitchen consumable.`,
                },
                {
                  inline_data: {
                    mime_type: mimeType || "image/jpeg",
                    data: imageBase64,
                  },
                },
              ],
            },
          ],
          generationConfig: {
            responseMimeType: "application/json",
            responseSchema: INVENTORY_SCHEMA,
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
    if (!textPart) throw new Error("No items extracted from photo");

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

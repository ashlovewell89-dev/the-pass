// Supabase Edge Function: Chef's Notebook Sketch Generator (Text-to-Sketch & Photo-to-Sketch)
// Generates once, caches forever in Supabase Storage bucket 'sketches'.

import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const GEMINI_API_KEY = Deno.env.get("GEMINI_API_KEY")!;
const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const IMAGE_MODEL = "gemini-2.5-flash-image";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  try {
    const { householdId, recipeId, title, description, ingredients, photoBase64, mimeType } =
      await req.json();

    const ingList = (ingredients || [])
      .slice(0, 10)
      .map((i: any) => i.name)
      .join(", ");

    const prompt = photoBase64
      ? `Transform this plated dish photo into a minimalist overhead chef's R&D notebook sketch of "${title}". Black fineliner ink linework with light, restrained watercolour wash on warm unbleached notebook paper (#F4F1EA). No text, no labels, no hands, no cutlery, clean margins.`
      : `Create a minimalist overhead chef's R&D notebook sketch of "${title}" (${description || ""}). Key visible elements: ${ingList}. Style: crisp black fineliner ink drawing with light, restrained watercolour wash on warm unbleached notebook paper (#F4F1EA). Centered ceramic plate or pan, no text, no labels, no hands.`;

    const parts: any[] = [{ text: prompt }];
    if (photoBase64) {
      parts.push({
        inline_data: { mime_type: mimeType || "image/jpeg", data: photoBase64 },
      });
    }

    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${IMAGE_MODEL}:generateContent?key=${GEMINI_API_KEY}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{ parts }],
          generationConfig: { responseModalities: ["IMAGE"] },
        }),
      }
    );

    const data = await res.json();
    const imgPart = data?.candidates?.[0]?.content?.parts?.find(
      (p: any) => p.inlineData || p.inline_data
    );
    const b64 = imgPart?.inlineData?.data || imgPart?.inline_data?.data;
    if (!b64) throw new Error(data?.error?.message || "Image generation returned no image");

    // Upload to Supabase Storage
    const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
    const binary = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const path = `${householdId}/${recipeId}-${Date.now()}.png`;

    const { error: uploadErr } = await supabase.storage
      .from("sketches")
      .upload(path, binary, { contentType: "image/png", upsert: true });
    if (uploadErr) throw uploadErr;

    const { data: urlData } = supabase.storage.from("sketches").getPublicUrl(path);
    const sketchUrl = urlData.publicUrl;

    // Persist on recipe row
    await supabase
      .from("recipes")
      .update({ sketch_url: sketchUrl, updated_at: new Date().toISOString() })
      .eq("id", recipeId);

    return new Response(JSON.stringify({ sketchUrl }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (err) {
    return new Response(JSON.stringify({ error: (err as Error).message }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});

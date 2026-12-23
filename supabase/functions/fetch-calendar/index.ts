// Supabase Edge Function: Google Calendar Private .ics Feed Parser
// Reads one or more private .ics URLs and returns events for the requested week window.

import { serve } from "https://deno.land/std@0.168.0/http/server.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

function parseIcsDate(raw: string): Date | null {
  const clean = raw.replace(/[^0-9TZ]/g, "");
  if (clean.length === 8) {
    return new Date(`${clean.slice(0, 4)}-${clean.slice(4, 6)}-${clean.slice(6, 8)}T00:00:00Z`);
  }
  if (clean.length >= 15) {
    const iso = `${clean.slice(0, 4)}-${clean.slice(4, 6)}-${clean.slice(6, 8)}T${clean.slice(
      9,
      11
    )}:${clean.slice(11, 13)}:${clean.slice(13, 15)}${clean.endsWith("Z") ? "Z" : ""}`;
    return new Date(iso);
  }
  return null;
}

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  try {
    const { icsUrls, weekStart, weekEnd } = await req.json();
    const startMs = new Date(weekStart).getTime();
    const endMs = new Date(weekEnd).getTime();
    const events: any[] = [];

    for (const url of icsUrls || []) {
      const res = await fetch(url);
      if (!res.ok) continue;
      const text = await res.text();
      const blocks = text.split("BEGIN:VEVENT").slice(1);

      for (const block of blocks) {
        const dtStartMatch = block.match(/DTSTART[^:]*:([^
]+)/);
        const dtEndMatch = block.match(/DTEND[^:]*:([^
]+)/);
        const summaryMatch = block.match(/SUMMARY[^:]*:([^
]+)/);
        if (!dtStartMatch || !summaryMatch) continue;

        const startDate = parseIcsDate(dtStartMatch[1].trim());
        const endDate = dtEndMatch ? parseIcsDate(dtEndMatch[1].trim()) : startDate;
        if (!startDate) continue;

        const t = startDate.getTime();
        if (t >= startMs && t <= endMs) {
          const hour = startDate.getUTCHours();
          events.push({
            date: startDate.toISOString().slice(0, 10),
            start_time: startDate.toISOString().slice(11, 16),
            end_time: endDate ? endDate.toISOString().slice(11, 16) : null,
            summary: summaryMatch[1].trim(),
            impacts_dinner: hour >= 16 && hour <= 20, // Flags busy evenings automatically
          });
        }
      }
    }

    events.sort((a, b) => `${a.date}${a.start_time}`.localeCompare(`${b.date}${b.start_time}`));

    return new Response(JSON.stringify({ events }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (err) {
    return new Response(JSON.stringify({ error: (err as Error).message }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});

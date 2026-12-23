// Pure TypeScript Kitchen Engine (Zero DOM dependencies — drop straight into Expo/React Native later)

export interface Ingredient {
  qty: number;
  unit: string;
  name: string;
  prep?: string;
  aisle: string;
  is_pantry: boolean;
}

export interface MethodStep {
  step_num: number;
  text: string;
  duration_mins: number;
  active: boolean;
  parallel: boolean;
}

export interface TimedStep extends MethodStep {
  clock_start: string; // e.g. "18:55"
  clock_end: string;   // e.g. "19:10"
}

/**
 * 1. SERVE TIME REVERSE-ENGINEERING (Service Mode)
 * Works backwards from a target serve time (e.g. "19:30") to generate a clock-timed prep sheet.
 */
export function buildServeTimeSchedule(steps: MethodStep[], serveTimeHHMM: string): TimedStep[] {
  const [hh, mm] = serveTimeHHMM.split(":").map(Number);
  let cursorMins = hh * 60 + mm;

  const reversed = [...steps].reverse();
  const scheduled: TimedStep[] = [];

  for (const step of reversed) {
    const endMins = cursorMins;
    const startMins = endMins - (step.duration_mins || 0);
    scheduled.push({
      ...step,
      clock_start: formatMins(startMins),
      clock_end: formatMins(endMins),
    });
    // Only step the critical path backwards if not fully parallel
    if (!step.parallel) {
      cursorMins = startMins;
    }
  }

  return scheduled.reverse();
}

function formatMins(totalMins: number): string {
  const wrapped = ((totalMins % 1440) + 1440) % 1440;
  const h = Math.floor(wrapped / 60).toString().padStart(2, "0");
  const m = (wrapped % 60).toString().padStart(2, "0");
  return `${h}:${m}`;
}

/**
 * 2. STRUCTURED SCALING & METRIC/IMPERIAL CONVERSION
 */
export function scaleIngredient(
  ing: Ingredient,
  basePortions: number,
  targetPortions: number,
  system: "metric" | "imperial" = "metric"
): Ingredient {
  const factor = targetPortions / (basePortions || 1);
  let qty = Math.round(ing.qty * factor * 100) / 100;
  let unit = ing.unit;

  if (system === "imperial") {
    if (unit === "g") {
      qty = Math.round(qty * 0.035274 * 10) / 10;
      unit = "oz";
    } else if (unit === "ml") {
      qty = Math.round(qty * 0.033814 * 10) / 10;
      unit = "fl oz";
    }
  }
  return { ...ing, qty, unit };
}

/**
 * 3. KITCHEN DOCKET CONSOLIDATOR + UK SUPERMARKET DEEP-LINKS
 * Merges overlapping ingredients across Us/Kids/Shared streams, skips leftover chains,
 * suppresses stocked inventory, and attaches Tesco/Ocado search URLs.
 */
export function consolidateDocket(
  planEntries: any[],
  recipesById: Record<string, any>,
  inventoryItems: any[],
  standingOrderItems: any[]
) {
  const merged = new Map<string, any>();

  const stockedSet = new Set(
    inventoryItems
      .filter((i) => i.status === "stocked" || i.status === "fresh")
      .map((i) => i.name.toLowerCase().trim())
  );

  for (const entry of planEntries) {
    // Skip leftover chains & freezer pulls so ingredients aren't double-counted
    if (entry.is_leftover_chain || entry.from_freezer_item_id || !entry.recipe_id) continue;
    const recipe = recipesById[entry.recipe_id];
    if (!recipe) continue;

    for (const rawIng of recipe.ingredients || []) {
      const scaled = scaleIngredient(rawIng, recipe.base_portions, entry.portions, "metric");
      const key = `${scaled.name.toLowerCase().trim()}|${scaled.unit.toLowerCase().trim()}`;

      if (merged.has(key)) {
        merged.get(key).qty = Math.round((merged.get(key).qty + scaled.qty) * 100) / 100;
      } else {
        merged.set(key, {
          name: scaled.name,
          qty: scaled.qty,
          unit: scaled.unit,
          aisle: scaled.aisle || "Other",
          is_pantry: scaled.is_pantry,
          already_in_stock: stockedSet.has(scaled.name.toLowerCase().trim()),
          source: "plan",
          tesco_url: `https://www.tesco.com/groceries/en-GB/search?query=${encodeURIComponent(scaled.name)}`,
          ocado_url: `https://www.ocado.com/search?entry=${encodeURIComponent(scaled.name)}`,
        });
      }
    }
  }

  // Add active Standing Order staples
  for (const item of standingOrderItems.filter((s) => s.is_active)) {
    const key = `${item.name.toLowerCase().trim()}|${(item.unit || "").toLowerCase().trim()}`;
    if (!merged.has(key)) {
      merged.set(key, {
        name: item.name,
        qty: item.qty,
        unit: item.unit,
        aisle: item.aisle,
        is_pantry: false,
        already_in_stock: false,
        source: "standing_order",
        tesco_url: `https://www.tesco.com/groceries/en-GB/search?query=${encodeURIComponent(item.name)}`,
        ocado_url: `https://www.ocado.com/search?entry=${encodeURIComponent(item.name)}`,
      });
    }
  }

  return Array.from(merged.values()).sort((a, b) => a.aisle.localeCompare(b.aisle));
}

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
  clock_start: string;
  clock_end: string;
}

export function buildServeTimeSchedule(steps: MethodStep[], serveTimeHHMM: string): TimedStep[] {
  const [hh, mm] = serveTimeHHMM.split(':').map(Number);
  let cursorMins = (hh || 19) * 60 + (mm || 30);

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
    if (!step.parallel) {
      cursorMins = startMins;
    }
  }
  return scheduled.reverse();
}

function formatMins(totalMins: number): string {
  const wrapped = ((totalMins % 1440) + 1440) % 1440;
  const h = Math.floor(wrapped / 60).toString().padStart(2, '0');
  const m = (wrapped % 60).toString().padStart(2, '0');
  return `${h}:${m}`;
}

import React, { useEffect, useMemo, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { supabase } from './lib/supabase';
import { AuthGate } from './components/AuthGate';
import type { MethodStep } from './lib/kitchen-logic';

type Tab = 'archive' | 'plan' | 'docket' | 'inventory' | 'service';
type ZoneKind = 'fridge' | 'freezer' | 'cupboard' | 'pantry' | 'other';
type InvStatusFilter = 'all' | 'attention' | 'out';

interface Household {
  id: string;
  name: string;
  calendar_ics_urls: string[];
}

interface PlanStream {
  id: string;
  household_id: string;
  name: string;
  default_portions: number;
  sort_order: number;
  archived: boolean;
}

interface PrepTask {
  id: string;
  household_id: string;
  prep_date: string;
  title: string;
  recipe_id: string | null;
  target_time: string | null;
  notes: string | null;
  completed: boolean;
}

interface StorageZone {
  id: string;
  household_id: string;
  name: string;
  kind: ZoneKind;
  sort_order: number;
  archived: boolean;
}

interface Recipe {
  id: string;
  household_id: string;
  title: string;
  description: string | null;
  version: string;
  active_mins: number;
  total_mins: number;
  base_portions: number;
  is_batch_cookable: boolean;
  ingredients: Array<{ qty: number; unit: string; name: string; prep?: string; aisle: string; is_pantry: boolean }>;
  steps: MethodStep[];
  sketch_url: string | null;
  equipment?: string[] | null;
  tags?: string[] | null;
}

interface CookLog {
  id: string;
  recipe_id: string;
  recipe_version: string | null;
  notes: string | null;
  created_at: string;
}

interface RecipeVersion {
  id: string;
  recipe_id: string;
  version: string;
  title: string;
  description: string | null;
  active_mins: number;
  total_mins: number;
  base_portions: number;
  ingredients: Recipe['ingredients'];
  steps: MethodStep[];
  change_note: string | null;
  created_at: string;
}

interface InventoryItem {
  id: string;
  name: string;
  zone?: 'freezer' | 'fridge' | 'cupboard' | null;
  zone_id?: string | null;
  status: 'stocked' | 'fresh' | 'use_soon' | 'low' | 'out';
  quantity: number | null;
  unit: string | null;
  expiry_date?: string | null;
  notes?: string | null;
}

interface DocketItem {
  id: string;
  week_start?: string | null;
  name: string;
  qty: number | null;
  unit: string | null;
  aisle: string;
  checked: boolean;
  is_pantry: boolean;
  source?: string | null;
  notes?: string | null;
}

interface PlanEntry {
  id: string;
  plan_date: string;
  stream_id: string;
  recipe_id: string | null;
  off_menu_title: string | null;
  portions: number;
  is_leftover_chain: boolean;
  serve_time: string | null;
}

interface ScannedItem {
  id: string;
  name: string;
  quantity: number;
  unit: string;
  status: InventoryItem['status'];
  zone_id: string;
  notes: string;
}

interface PutAwayItem {
  docket_id: string;
  name: string;
  quantity: number;
  unit: string;
  zone_id: string;
  status: InventoryItem['status'];
  reason: string;
  include: boolean;
}

interface ServiceDish {
  ticketId: string;
  recipeId: string;
  serveTime: string;
  portions: number;
  streamLabel?: string;
}

interface ExpeditedStep {
  key: string;
  clock_start: string;
  clock_end: string;
  duration_mins: number;
  dishTitle: string;
  streamLabel?: string;
  text: string;
  equipment?: string;
  isCompromise?: boolean;
}

interface ExpeditedPlan {
  summary: string;
  compromises: Array<{ title: string; detail: string }>;
  steps: ExpeditedStep[];
}

interface KitchenIdea {
  title: string;
  pitch: string;
  est_mins: number;
  uses_from_stock: Array<{ name: string; zone?: string; is_use_soon?: boolean }>;
  missing_items: string[];
  matched_recipe_id?: string | null;
  matched_recipe_title?: string | null;
}

interface DocketStockStatus {
  status: 'covered' | 'partial' | 'unknown_unit';
  zoneName: string;
  badge: string;
  isUseSoon: boolean;
  buyQty: number | null;
  buyUnit: string | null;
}

interface DocketEstimateItem {
  docket_id: string;
  name: string;
  assumed_pack: string;
  est_gbp: number;
}

interface DocketEstimate {
  total_low_gbp: number;
  total_high_gbp: number;
  summary: string;
  priced_count: number;
  skipped_covered_count: number;
  itemsById: Record<string, DocketEstimateItem>;
}

const IDEA_PRESETS: Array<{ label: string; prompt: string }> = [
  { label: 'Breakfast', prompt: 'Warm, satisfying breakfast using what we have in stock' },
  { label: 'Quick Lunch', prompt: 'Fast 15-20 minute lunch from what is in the fridge and cupboard' },
  { label: 'Sweet Bake', prompt: 'Homemade sweet bake or treat (cake, cookies, traybake, crumble)' },
  { label: 'Use-Soon Rescue', prompt: 'Meal or dish that uses up our use_soon and soon-to-expire ingredients first' },
  { label: 'Midweek Dinner', prompt: 'Proper, flavourful midweek dinner with minimal fuss' },
  { label: 'Snack / Dip', prompt: 'Quick homemade snack, dip, or nibbles' },
];

const FALLBACK_STREAMS: PlanStream[] = [
  { id: 'shared', household_id: '', name: 'Shared', default_portions: 4, sort_order: 1, archived: false },
  { id: 'us', household_id: '', name: 'Adults', default_portions: 2, sort_order: 2, archived: false },
  { id: 'kids', household_id: '', name: 'Kids', default_portions: 3, sort_order: 3, archived: false },
];

const COMMON_UNITS = ['item', 'portions', 'g', 'kg', 'ml', 'L', 'tin', 'jar', 'pack', 'bag', 'bottle', 'bunch'];

function toLocalISO(d: Date): string {
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function formatLocalDateISO(offsetDays = 0): string {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  return toLocalISO(d);
}

function getMondayOfWeek(isoDate: string): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(y, (m || 1) - 1, d || 1);
  const day = dt.getDay();
  const diff = day === 0 ? -6 : 1 - day;
  dt.setDate(dt.getDate() + diff);
  return toLocalISO(dt);
}

function addDaysISO(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(y, (m || 1) - 1, (d || 1) + days);
  return toLocalISO(dt);
}

function getISOWeekInfo(isoDate: string): { week: number; year: number } {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1, d || 1));
  const dayNum = dt.getUTCDay() || 7;
  dt.setUTCDate(dt.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(dt.getUTCFullYear(), 0, 1));
  const week = Math.ceil(((dt.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return { week, year: dt.getUTCFullYear() };
}

function formatDayLabel(isoDate: string): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(y, (m || 1) - 1, d || 1);
  return dt.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
}

function formatShortDay(isoDate: string): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(y, (m || 1) - 1, d || 1);
  return dt.toLocaleDateString('en-GB', { weekday: 'short' });
}

function formatDayWithYear(isoDate: string): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(y, (m || 1) - 1, d || 1);
  return dt.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

function formatQty(qty: number): string {
  if (!Number.isFinite(qty)) return '';
  return Number.isInteger(qty) ? String(qty) : String(Math.round(qty * 10) / 10);
}

function normalizeKey(name: string, unit: string): string {
  const cleanName = name.trim().toLowerCase().replace(/\s+/g, ' ');
  const cleanUnit = (unit || '').trim().toLowerCase();
  return `${cleanName}|${cleanUnit}`;
}

const INGREDIENT_MODIFIERS = new Set([
  'large', 'medium', 'small', 'extra', 'xl', 'jumbo', 'baby', 'mini',
  'free', 'range', 'organic', 'fresh', 'freshly', 'whole', 'raw',
  'unsalted', 'salted', 'ripe', 'unripe', 'british', 'uk', 'english',
  'lean', 'fine', 'flaky', 'coarse', 'sea', 'table', 'plain',
  'good', 'quality', 'best', 'finely', 'roughly', 'thinly', 'thickly',
]);

function normalizeIngredientForMatch(raw: string): string {
  const tokens = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean)
    .map((word) => {
      if (word === 'minced') return 'mince';
      if (word.length > 4 && word.endsWith('ies')) return word.slice(0, -3) + 'y';
      if (word.length > 4 && word.endsWith('oes')) return word.slice(0, -2);
      if (word.length > 3 && word.endsWith('s') && !word.endsWith('ss') && !word.endsWith('us') && !word.endsWith('is')) {
        return word.slice(0, -1);
      }
      return word;
    });

  const filtered = tokens.filter((w) => !INGREDIENT_MODIFIERS.has(w));
  const finalTokens = filtered.length > 0 ? filtered : tokens;
  return finalTokens.sort().join(' ');
}

function isSameIngredientName(a: string, b: string): boolean {
  const na = normalizeIngredientForMatch(a);
  const nb = normalizeIngredientForMatch(b);
  return na.length >= 2 && na === nb;
}

function parseUnitGroup(unit: string | null | undefined): { group: string; factor: number; label: string } {
  const u = (unit || '').trim().toLowerCase().replace(/\.$/, '');
  if (!u || ['item', 'items', 'whole', 'piece', 'pieces', 'each', 'unit', 'units', 'egg', 'eggs', 'clove', 'cloves', 'slice', 'slices', 'head', 'heads', 'bulb', 'bulbs', 'joint', 'joints'].includes(u)) {
    return { group: 'count', factor: 1, label: '' };
  }
  if (['g', 'gram', 'grams'].includes(u)) return { group: 'mass', factor: 1, label: 'g' };
  if (['kg', 'kilogram', 'kilograms', 'kilo', 'kilos'].includes(u)) return { group: 'mass', factor: 1000, label: 'kg' };
  if (['ml', 'millilitre', 'millilitres', 'milliliter', 'milliliters'].includes(u)) return { group: 'volume', factor: 1, label: 'ml' };
  if (['l', 'litre', 'litres', 'liter', 'liters'].includes(u)) return { group: 'volume', factor: 1000, label: 'L' };
  if (['tsp', 'teaspoon', 'teaspoons'].includes(u)) return { group: 'volume', factor: 5, label: 'ml' };
  if (['tbsp', 'tbs', 'tablespoon', 'tablespoons'].includes(u)) return { group: 'volume', factor: 15, label: 'ml' };
  const singular = u.endsWith('s') && u.length > 3 ? u.slice(0, -1) : u;
  return { group: `unit:${singular}`, factor: 1, label: singular };
}

function formatBaseQty(baseQty: number, group: string, fallbackUnit: string): { qty: number; unit: string; text: string } {
  if (group === 'mass') {
    if (baseQty >= 1000) {
      const kg = Math.round((baseQty / 1000) * 100) / 100;
      return { qty: kg, unit: 'kg', text: `${formatQty(kg)} kg` };
    }
    const g = Math.round(baseQty * 10) / 10;
    return { qty: g, unit: 'g', text: `${formatQty(g)} g` };
  }
  if (group === 'volume') {
    if (baseQty >= 1000) {
      const l = Math.round((baseQty / 1000) * 100) / 100;
      return { qty: l, unit: 'L', text: `${formatQty(l)} L` };
    }
    const ml = Math.round(baseQty * 10) / 10;
    return { qty: ml, unit: 'ml', text: `${formatQty(ml)} ml` };
  }
  const rounded = Math.round(baseQty * 10) / 10;
  if (group === 'count') {
    return { qty: rounded, unit: 'item', text: formatQty(rounded) };
  }
  return { qty: rounded, unit: fallbackUnit, text: fallbackUnit ? `${formatQty(rounded)} ${fallbackUnit}` : formatQty(rounded) };
}

function daysBetweenISO(fromISO: string, toISO: string): number {
  const [y1, m1, d1] = fromISO.split('-').map(Number);
  const [y2, m2, d2] = toISO.split('-').map(Number);
  const t1 = Date.UTC(y1, (m1 || 1) - 1, d1 || 1);
  const t2 = Date.UTC(y2, (m2 || 1) - 1, d2 || 1);
  return Math.round((t2 - t1) / 86400000);
}

function getCurrentTimeHHMM(): string {
  const now = new Date();
  return `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
}

function addMinutesToHHMM(hhmm: string, minsToAdd: number): string {
  const [h, m] = (hhmm || '19:00').split(':').map(Number);
  const total = (((h || 0) * 60 + (m || 0) + Math.round(minsToAdd)) % 1440 + 1440) % 1440;
  const nh = Math.floor(total / 60);
  const nm = total % 60;
  return `${String(nh).padStart(2, '0')}:${String(nm).padStart(2, '0')}`;
}

function buildSequentialServeSchedule(steps: MethodStep[], targetServeHHMM: string) {
  const ordered = [...steps].sort((a, b) => (a.step_num || 0) - (b.step_num || 0));
  const totalMins = ordered.reduce((sum, s) => sum + Math.max(1, Number(s.duration_mins) || 1), 0);
  const [sh, sm] = (targetServeHHMM || '19:00').split(':').map(Number);
  const serveTotal = (sh || 0) * 60 + (sm || 0);
  let cursor = serveTotal - totalMins;

  return ordered.map((s, idx) => {
    const dur = Math.max(1, Number(s.duration_mins) || 1);
    const startMins = cursor;
    const endMins = cursor + dur;
    cursor = endMins;

    const fmt = (m: number) => {
      const norm = ((Math.round(m) % 1440) + 1440) % 1440;
      return `${String(Math.floor(norm / 60)).padStart(2, '0')}:${String(norm % 60).padStart(2, '0')}`;
    };

    return {
      ...s,
      order_index: idx,
      sort_mins: startMins,
      clock_start: fmt(startMins),
      clock_end: fmt(endMins),
      duration_mins: dur,
    };
  });
}

// Parse quick bulk-catalog lines like "Tinned tomatoes x4", "500g Basmati rice", "2 jars pesto"
function parseBulkLine(raw: string, defaultUnit: string): { name: string; quantity: number; unit: string } | null {
  const line = raw.trim();
  if (!line) return null;

  // Pattern A: "Item name x4" or "Item name * 4"
  const tailQty = line.match(/^(.+?)\s+[x*]\s*(\d+(?:\.\d+)?)$/i);
  if (tailQty) {
    return { name: tailQty[1].trim(), quantity: Number(tailQty[2]) || 1, unit: defaultUnit };
  }

  // Pattern B: "500g Rice" or "1.5 kg Flour" or "2 tins Chickpeas"
  const leadQty = line.match(/^(\d+(?:\.\d+)?)\s*(kg|g|ml|l|tins?|jars?|packs?|bags?|bottles?|bunches?|portions?)\s+(.+)$/i);
  if (leadQty) {
    const rawUnit = leadQty[2].toLowerCase().replace(/s$/, '');
    const unit = rawUnit === 'l' ? 'L' : rawUnit === 'bunche' ? 'bunch' : rawUnit;
    return { name: leadQty[3].trim(), quantity: Number(leadQty[1]) || 1, unit };
  }

  // Pattern C: "3 Avocados"
  const leadNum = line.match(/^(\d+(?:\.\d+)?)\s+(.+)$/);
  if (leadNum) {
    return { name: leadNum[2].trim(), quantity: Number(leadNum[1]) || 1, unit: defaultUnit };
  }

  return { name: line, quantity: 1, unit: defaultUnit };
}

function bumpVersion(current: string | null | undefined, kind: 'minor' | 'major'): string {
  const m = String(current || 'v1.0').match(/v?(\d+)\.(\d+)/i);
  const major = m ? Number(m[1]) : 1;
  const minor = m ? Number(m[2]) : 0;
  if (kind === 'major') return `v${major + 1}.0`;
  return `v${major}.${minor + 1}`;
}

function parseIngredientsLines(text: string): Recipe['ingredients'] {
  return text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .map((line) => {
      const [mainPart, ...prepParts] = line.split(',');
      const prep = prepParts.join(',').trim();
      const m = mainPart
        .trim()
        .match(/^(\d+(?:\.\d+)?)\s*(kg|g|ml|l|tbsp|tsp|tins?|jars?|packs?|bags?|bottles?|bunches?|cloves?|slices?|cm)?\s+(.+)$/i);
      if (m) {
        return {
          qty: Number(m[1]) || 1,
          unit: (m[2] || '').trim(),
          name: m[3].trim(),
          prep: prep || undefined,
          aisle: 'Other',
          is_pantry: false,
        };
      }
      return {
        qty: 1,
        unit: '',
        name: mainPart.trim(),
        prep: prep || undefined,
        aisle: 'Other',
        is_pantry: false,
      };
    });
}

function parseStepsLines(text: string): MethodStep[] {
  return text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .map((line, idx) => {
      const durMatch = line.match(/\((\d+)\s*m(?:in(?:s)?)?\)/i);
      const duration_mins = durMatch ? Number(durMatch[1]) : 5;
      const cleanText = line.replace(/\s*\(\d+\s*m(?:in(?:s)?)?\)/i, '').trim();
      return {
        step_num: idx + 1,
        text: cleanText || line,
        duration_mins,
        active: true,
        parallel: false,
      };
    });
}

function formatIngredientsForEditor(ingredients: Recipe['ingredients']): string {
  return (ingredients || [])
    .map((ing) => {
      const qtyStr = ing.qty ? `${formatQty(ing.qty)}${ing.unit ? ` ${ing.unit}` : ''} ` : '';
      const prepStr = ing.prep ? `, ${ing.prep}` : '';
      return `${qtyStr}${ing.name}${prepStr}`.trim();
    })
    .join('\n');
}

function formatStepsForEditor(steps: MethodStep[]): string {
  return (steps || [])
    .map((s) => `${s.text}${s.duration_mins ? ` (${s.duration_mins}m)` : ''}`)
    .join('\n');
}

export function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [authReady, setAuthReady] = useState(false);

  const [household, setHousehold] = useState<Household | null>(null);
  const [newHouseholdName, setNewHouseholdName] = useState('Our Kitchen');
  const [tab, setTab] = useState<Tab>('archive');

  const [recipes, setRecipes] = useState<Recipe[]>([]);
  const [cookLogs, setCookLogs] = useState<CookLog[]>([]);
  const [streams, setStreams] = useState<PlanStream[]>([]);
  const [streamsTableMissing, setStreamsTableMissing] = useState(false);
  const [prepTasks, setPrepTasks] = useState<PrepTask[]>([]);
  const [prepTableMissing, setPrepTableMissing] = useState(false);
  const [zones, setZones] = useState<StorageZone[]>([]);
  const [inventory, setInventory] = useState<InventoryItem[]>([]);
  const [docket, setDocket] = useState<DocketItem[]>([]);
  const [plan, setPlan] = useState<PlanEntry[]>([]);
  const [calEvents, setCalEvents] = useState<Array<{ date: string; start_time: string; summary: string; impacts_dinner: boolean }>>([]);

  // Capture & Archive states
  const [captureInput, setCaptureInput] = useState('');
  const [showWriteModal, setShowWriteModal] = useState(false);
  const [writeMode, setWriteMode] = useState<'ai' | 'manual'>('ai');
  const [longText, setLongText] = useState('');
  const [manTitle, setManTitle] = useState('');
  const [manDesc, setManDesc] = useState('');
  const [manPortions, setManPortions] = useState('2');
  const [manActiveMins, setManActiveMins] = useState('20');
  const [manTotalMins, setManTotalMins] = useState('35');
  const [manIngredientsText, setManIngredientsText] = useState('');
  const [manStepsText, setManStepsText] = useState('');
  const [editingRecipe, setEditingRecipe] = useState<Recipe | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editDesc, setEditDesc] = useState('');
  const [editPortions, setEditPortions] = useState('2');
  const [editActiveMins, setEditActiveMins] = useState('20');
  const [editTotalMins, setEditTotalMins] = useState('35');
  const [editIngredientsText, setEditIngredientsText] = useState('');
  const [editStepsText, setEditStepsText] = useState('');
  const [editSaveMode, setEditSaveMode] = useState<'fix' | 'minor' | 'major'>('minor');
  const [editChangeNote, setEditChangeNote] = useState('');
  const [recipeVersions, setRecipeVersions] = useState<RecipeVersion[]>([]);
  const [versionsTableMissing, setVersionsTableMissing] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [archiveSearch, setArchiveSearch] = useState('');
  const [viewingRecipe, setViewingRecipe] = useState<Recipe | null>(null);
  const [viewPortions, setViewPortions] = useState<number>(2);
  const [viewPlanDate, setViewPlanDate] = useState<string>(formatLocalDateISO(0));
  const [busy, setBusy] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  // Plan week navigation, stream manager, per-day meal & prep add
  const todayISO = useMemo(() => formatLocalDateISO(0), []);
  const [weekStartISO, setWeekStartISO] = useState<string>(() => getMondayOfWeek(formatLocalDateISO(0)));
  const [showStreamManager, setShowStreamManager] = useState(false);
  const [newStreamName, setNewStreamName] = useState('');
  const [newStreamPortions, setNewStreamPortions] = useState('2');
  const [dayRecipeChoice, setDayRecipeChoice] = useState<Record<string, string>>({});
  const [offMenuInputs, setOffMenuInputs] = useState<Record<string, string>>({});
  const [dayStreamChoice, setDayStreamChoice] = useState<Record<string, string>>({});
  const [prepTitleInputs, setPrepTitleInputs] = useState<Record<string, string>>({});
  const [prepTimeInputs, setPrepTimeInputs] = useState<Record<string, string>>({});
  const [prepRecipeInputs, setPrepRecipeInputs] = useState<Record<string, string>>({});
  const [openMealFormDays, setOpenMealFormDays] = useState<Record<string, boolean>>({});
  const [openPrepFormDays, setOpenPrepFormDays] = useState<Record<string, boolean>>({});

  // Docket / Shopping window states
  const [shopFrom, setShopFrom] = useState<string>(() => getMondayOfWeek(formatLocalDateISO(0)));
  const [shopTo, setShopTo] = useState<string>(() => addDaysISO(getMondayOfWeek(formatLocalDateISO(0)), 6));
  const [docketName, setDocketName] = useState('');
  const [docketAisle, setDocketAisle] = useState('Produce');
  const [hidePantry, setHidePantry] = useState(true);
  const [showAllDocket, setShowAllDocket] = useState(false);
  const [docketEstimate, setDocketEstimate] = useState<DocketEstimate | null>(null);
  const [estimatingDocket, setEstimatingDocket] = useState(false);

  // Inventory & zone management (polished for kitchen cataloging)
  const [invName, setInvName] = useState('');
  const [invZoneId, setInvZoneId] = useState<string>('');
  const [invStatus, setInvStatus] = useState<InventoryItem['status']>('stocked');
  const [invQty, setInvQty] = useState('1');
  const [invUnit, setInvUnit] = useState('item');
  const [invExpiry, setInvExpiry] = useState('');
  const [invNotes, setInvNotes] = useState('');
  const [showBulkCatalog, setShowBulkCatalog] = useState(false);
  const [bulkText, setBulkText] = useState('');
  const [scannedItems, setScannedItems] = useState<ScannedItem[] | null>(null);
  const [putAwayItems, setPutAwayItems] = useState<PutAwayItem[] | null>(null);
  const [editingInvId, setEditingInvId] = useState<string | null>(null);
  const [showZoneManager, setShowZoneManager] = useState(false);
  const [newZoneName, setNewZoneName] = useState('');
  const [newZoneKind, setNewZoneKind] = useState<ZoneKind>('fridge');
  const [selectedZoneFilter, setSelectedZoneFilter] = useState<string>('all');
  const [invStatusFilter, setInvStatusFilter] = useState<InvStatusFilter>('all');
  const [invSearch, setInvSearch] = useState('');

  // Service mode (Multi-Dish Expediter)
  const [selectedRecipeId, setSelectedRecipeId] = useState<string>('');
  const [serviceTimingMode, setServiceTimingMode] = useState<'serve_at' | 'start_now'>('serve_at');
  const [serveTime, setServeTime] = useState('19:30');
  const [startTime, setStartTime] = useState<string>(() => getCurrentTimeHHMM());
  const [serviceTicket, setServiceTicket] = useState<ServiceDish[]>([]);
  const [addDishRecipeId, setAddDishRecipeId] = useState<string>('');
  const [kitOvens, setKitOvens] = useState<number>(1);
  const [kitHobs, setKitHobs] = useState<number>(4);
  const [kitAirFryer, setKitAirFryer] = useState<boolean>(false);
  const [kitBbq, setKitBbq] = useState<boolean>(false);
  const [kitSousVide, setKitSousVide] = useState<boolean>(false);
  const [expeditedPlan, setExpeditedPlan] = useState<ExpeditedPlan | null>(null);
  const [cookNote, setCookNote] = useState('');
  const [doneSteps, setDoneSteps] = useState<Record<string, boolean>>({});

  // Kitchen Ideas (what can we cook from storage?)
  const [showIdeasModal, setShowIdeasModal] = useState(false);
  const [ideasPrompt, setIdeasPrompt] = useState('');
  const [ideasStockMode, setIdeasStockMode] = useState<'in_stock_only' | 'flexible'>('in_stock_only');
  const [ideasPrioritiseUseSoon, setIdeasPrioritiseUseSoon] = useState(true);
  const [ideasResults, setIdeasResults] = useState<KitchenIdea[]>([]);
  const [ideasSummary, setIdeasSummary] = useState<string | null>(null);
  const [ideasLoading, setIdeasLoading] = useState(false);
  const [savingIdeaIdx, setSavingIdeaIdx] = useState<number | null>(null);

  const upcomingDates = useMemo(
    () => Array.from({ length: 7 }, (_, i) => addDaysISO(weekStartISO, i)),
    [weekStartISO]
  );

  const weekInfo = useMemo(() => getISOWeekInfo(weekStartISO), [weekStartISO]);

  const activeStreams = useMemo(() => {
    const live = streams.filter((s) => !s.archived);
    return live.length > 0 ? live : FALLBACK_STREAMS;
  }, [streams]);

  function resolveStreamLabel(streamId: string): string {
    const match =
      streams.find((s) => s.id === streamId || s.name.toLowerCase() === streamId.toLowerCase()) ||
      FALLBACK_STREAMS.find((s) => s.id === streamId || s.name.toLowerCase() === streamId.toLowerCase());
    return match ? match.name : streamId;
  }

  function getStreamSortOrder(streamId: string): number {
    const match =
      streams.find((s) => s.id === streamId || s.name.toLowerCase() === streamId.toLowerCase()) ||
      FALLBACK_STREAMS.find((s) => s.id === streamId || s.name.toLowerCase() === streamId.toLowerCase());
    if (match) return match.sort_order;
    const lower = streamId.toLowerCase();
    if (lower.includes('breakfast') || lower.includes('brunch')) return 100;
    if (lower.includes('lunch')) return 200;
    if (lower.includes('snack')) return 250;
    if (lower.includes('dinner') || lower.includes('supper') || lower.includes('tea')) return 300;
    return 400;
  }

  function getStreamAccentColor(label: string): string {
    const lower = label.toLowerCase();
    if (lower.includes('breakfast') || lower.includes('brunch')) return '#C88A2E';
    if (lower.includes('lunch')) return '#4A7C59';
    if (lower.includes('dinner') || lower.includes('supper') || lower.includes('tea')) return '#2C2C2A';
    return '#8A867E';
  }

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      setAuthReady(true);
    });
    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => sub.subscription.unsubscribe();
  }, []);

  async function loadHouseholdAndData(userId: string) {
    const { data: membership } = await supabase
      .from('household_members')
      .select('household_id')
      .eq('user_id', userId)
      .limit(1)
      .maybeSingle();

    if (!membership?.household_id) {
      setHousehold(null);
      return;
    }

    const hid = membership.household_id;
    const [hhRes, streamRes, prepRes, zoneRes, recRes, invRes, docRes, planRes, logRes] = await Promise.all([
      supabase.from('households').select('*').eq('id', hid).single(),
      supabase.from('plan_streams').select('*').eq('household_id', hid).order('sort_order').order('name'),
      supabase.from('prep_tasks').select('*').eq('household_id', hid).order('prep_date').order('created_at'),
      supabase.from('storage_zones').select('*').eq('household_id', hid).order('sort_order').order('name'),
      supabase.from('recipes').select('*').eq('household_id', hid).order('created_at', { ascending: false }),
      supabase.from('inventory_items').select('*').eq('household_id', hid).order('name'),
      supabase.from('docket_items').select('*').eq('household_id', hid).order('aisle').order('name'),
      supabase.from('meal_plan_entries').select('*').eq('household_id', hid).order('plan_date'),
      supabase.from('cook_logs').select('*').eq('household_id', hid).order('created_at', { ascending: false }),
    ]);

    if (hhRes.data) setHousehold(hhRes.data);

    if (streamRes.error) {
      setStreamsTableMissing(true);
      setStreams([]);
    } else {
      setStreamsTableMissing(false);
      setStreams((streamRes.data as PlanStream[]) || []);
    }

    if (prepRes.error) {
      setPrepTableMissing(true);
      setPrepTasks([]);
    } else {
      setPrepTableMissing(false);
      setPrepTasks((prepRes.data as PrepTask[]) || []);
    }

    const loadedZones = (zoneRes.data as StorageZone[]) || [];
    setZones(loadedZones);
    const activeZ = loadedZones.filter((z) => !z.archived);
    if (activeZ.length && !activeZ.some((z) => z.id === invZoneId)) {
      setInvZoneId(activeZ[0].id);
    }

    setRecipes((recRes.data as Recipe[]) || []);
    setInventory((invRes.data as InventoryItem[]) || []);
    setDocket((docRes.data as DocketItem[]) || []);
    setPlan((planRes.data as PlanEntry[]) || []);
    setCookLogs((logRes.data as CookLog[]) || []);

    if (recRes.data && recRes.data.length > 0 && !selectedRecipeId) {
      setSelectedRecipeId(recRes.data[0].id);
    }

    if (hhRes.data?.calendar_ics_urls?.length) {
      const now = new Date();
      const ws = new Date(now);
      ws.setDate(now.getDate() - 1);
      const we = new Date(now);
      we.setDate(now.getDate() + 14);
      const { data: calData } = await supabase.functions.invoke('fetch-calendar', {
        body: {
          icsUrls: hhRes.data.calendar_ics_urls,
          weekStart: ws.toISOString(),
          weekEnd: we.toISOString(),
        },
      });
      if (calData?.events) setCalEvents(calData.events);
    }
  }

  useEffect(() => {
    if (!session?.user?.id) return;
    loadHouseholdAndData(session.user.id);

    const channel = supabase
      .channel('pass-live-sync')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'plan_streams' }, () => loadHouseholdAndData(session.user.id))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'prep_tasks' }, () => loadHouseholdAndData(session.user.id))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'storage_zones' }, () => loadHouseholdAndData(session.user.id))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'docket_items' }, () => loadHouseholdAndData(session.user.id))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'meal_plan_entries' }, () => loadHouseholdAndData(session.user.id))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'inventory_items' }, () => loadHouseholdAndData(session.user.id))
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [session?.user?.id]);

  // Keep the add-item zone dropdown synced when filtering by a specific zone during cataloging
  function selectZoneTab(zoneId: string) {
    setSelectedZoneFilter(zoneId);
    if (zoneId !== 'all') {
      setInvZoneId(zoneId);
      const z = zones.find((x) => x.id === zoneId);
      if (z?.kind === 'freezer') setInvUnit('portions');
      else if (invUnit === 'portions') setInvUnit('item');
    }
  }

  async function loadRecipeVersions(recipeId: string) {
    const { data, error } = await supabase
      .from('recipe_versions')
      .select('*')
      .eq('recipe_id', recipeId)
      .order('created_at', { ascending: false });
    if (error) {
      setVersionsTableMissing(true);
      setRecipeVersions([]);
    } else {
      setVersionsTableMissing(false);
      setRecipeVersions((data as RecipeVersion[]) || []);
    }
  }

  function openRecipe(r: Recipe) {
    setViewingRecipe(r);
    setViewPortions(r.base_portions || 2);
    setViewPlanDate(upcomingDates.includes(todayISO) ? todayISO : upcomingDates[0]);
    setShowHistory(false);
    setRecipeVersions([]);
    loadRecipeVersions(r.id);
  }

  function startEditRecipe(r: Recipe) {
    setEditingRecipe(r);
    setEditTitle(r.title);
    setEditDesc(r.description || '');
    setEditPortions(String(r.base_portions || 2));
    setEditActiveMins(String(r.active_mins || 20));
    setEditTotalMins(String(r.total_mins || 35));
    setEditIngredientsText(formatIngredientsForEditor(r.ingredients || []));
    setEditStepsText(formatStepsForEditor(r.steps || []));
    setEditSaveMode('minor');
    setEditChangeNote('');
  }

  async function handleSaveEditedRecipe(e: React.FormEvent) {
    e.preventDefault();
    if (!household || !editingRecipe || !editTitle.trim()) return;
    setBusy('Saving recipe changes...');
    setStatusMsg(null);
    try {
      const nextIngredients = parseIngredientsLines(editIngredientsText);
      const nextSteps = parseStepsLines(editStepsText);
      const nextVersion =
        editSaveMode === 'fix'
          ? editingRecipe.version || 'v1.0'
          : bumpVersion(editingRecipe.version, editSaveMode);

      if (editSaveMode !== 'fix') {
        const { error: snapErr } = await supabase.from('recipe_versions').insert({
          household_id: household.id,
          recipe_id: editingRecipe.id,
          version: editingRecipe.version || 'v1.0',
          title: editingRecipe.title,
          description: editingRecipe.description,
          active_mins: editingRecipe.active_mins,
          total_mins: editingRecipe.total_mins,
          base_portions: editingRecipe.base_portions,
          ingredients: editingRecipe.ingredients || [],
          steps: editingRecipe.steps || [],
          change_note: editChangeNote.trim() || `Archived before ${nextVersion}`,
        });
        if (snapErr) {
          setVersionsTableMissing(true);
        }
      }

      const { data: updated, error: updErr } = await supabase
        .from('recipes')
        .update({
          title: editTitle.trim(),
          description: editDesc.trim(),
          version: nextVersion,
          active_mins: Math.max(1, Number(editActiveMins) || 20),
          total_mins: Math.max(1, Number(editTotalMins) || 35),
          base_portions: Math.max(1, Number(editPortions) || 2),
          ingredients: nextIngredients,
          steps: nextSteps,
        })
        .eq('id', editingRecipe.id)
        .select()
        .single();
      if (updErr) throw updErr;

      setEditingRecipe(null);
      await loadHouseholdAndData(session!.user.id);
      if (updated) {
        setViewingRecipe(updated as Recipe);
        loadRecipeVersions(updated.id);
      }
      setStatusMsg(
        editSaveMode === 'fix'
          ? `Updated "${editTitle.trim()}" (${nextVersion}).`
          : `Saved "${editTitle.trim()}" as ${nextVersion}.`
      );
    } catch (err: any) {
      setStatusMsg(err?.message || 'Could not save recipe edits');
    } finally {
      setBusy(null);
    }
  }

  async function restoreRecipeVersion(ver: RecipeVersion) {
    if (!household || !viewingRecipe) return;
    setBusy(`Restoring ${ver.version}...`);
    try {
      const nextVersion = bumpVersion(viewingRecipe.version, 'minor');
      await supabase.from('recipe_versions').insert({
        household_id: household.id,
        recipe_id: viewingRecipe.id,
        version: viewingRecipe.version || 'v1.0',
        title: viewingRecipe.title,
        description: viewingRecipe.description,
        active_mins: viewingRecipe.active_mins,
        total_mins: viewingRecipe.total_mins,
        base_portions: viewingRecipe.base_portions,
        ingredients: viewingRecipe.ingredients || [],
        steps: viewingRecipe.steps || [],
        change_note: `Archived before restoring ${ver.version}`,
      });

      const { data: updated, error } = await supabase
        .from('recipes')
        .update({
          title: ver.title,
          description: ver.description,
          version: nextVersion,
          active_mins: ver.active_mins,
          total_mins: ver.total_mins,
          base_portions: ver.base_portions,
          ingredients: ver.ingredients || [],
          steps: ver.steps || [],
        })
        .eq('id', viewingRecipe.id)
        .select()
        .single();
      if (error) throw error;

      await loadHouseholdAndData(session!.user.id);
      if (updated) {
        setViewingRecipe(updated as Recipe);
        loadRecipeVersions(updated.id);
      }
      setStatusMsg(`Restored ${ver.version} as ${nextVersion}.`);
    } catch (err: any) {
      setStatusMsg(err?.message || 'Restore failed');
    } finally {
      setBusy(null);
    }
  }

  async function createHousehold(e: React.FormEvent) {
    e.preventDefault();
    if (!session?.user?.id) return;
    setBusy('Creating household...');
    try {
      const { data: hh, error: hhErr } = await supabase
        .from('households')
        .insert({ name: newHouseholdName || 'Our Kitchen' })
        .select()
        .single();
      if (hhErr) throw hhErr;

      const { error: memErr } = await supabase.from('household_members').insert({
        household_id: hh.id,
        user_id: session.user.id,
        display_name: session.user.email?.split('@')[0] || 'Chef',
        role: 'owner',
      });
      if (memErr) throw memErr;

      await Promise.all([
        supabase.from('storage_zones').insert([
          { household_id: hh.id, name: 'Fridge', kind: 'fridge', sort_order: 1, archived: false },
          { household_id: hh.id, name: 'Freezer', kind: 'freezer', sort_order: 2, archived: false },
          { household_id: hh.id, name: 'Cupboard', kind: 'cupboard', sort_order: 3, archived: false },
        ]),
        supabase.from('plan_streams').insert([
          { household_id: hh.id, name: 'Shared', default_portions: 4, sort_order: 1, archived: false },
          { household_id: hh.id, name: 'Adults', default_portions: 2, sort_order: 2, archived: false },
          { household_id: hh.id, name: 'Kids', default_portions: 3, sort_order: 3, archived: false },
        ]),
      ]);

      await loadHouseholdAndData(session.user.id);
      setStatusMsg('Household created.');
    } catch (e: any) {
      setStatusMsg(e?.message || 'Could not create household');
    } finally {
      setBusy(null);
    }
  }

  // ---- STREAM CRUD ----
  async function addStream(e: React.FormEvent) {
    e.preventDefault();
    if (!household || !newStreamName.trim()) return;
    const nextOrder = streams.reduce((max, s) => Math.max(max, s.sort_order), 0) + 1;
    const { error } = await supabase.from('plan_streams').insert({
      household_id: household.id,
      name: newStreamName.trim(),
      default_portions: Math.max(1, Number(newStreamPortions) || 2),
      sort_order: nextOrder,
      archived: false,
    });
    if (error) {
      setStatusMsg(`Could not add stream: ${error.message}`);
      return;
    }
    setNewStreamName('');
    setNewStreamPortions('2');
    await loadHouseholdAndData(session!.user.id);
  }

  async function updateStream(stream: PlanStream, patch: Partial<Pick<PlanStream, 'name' | 'default_portions' | 'archived'>>) {
    await supabase.from('plan_streams').update(patch).eq('id', stream.id);
    if (session?.user?.id) await loadHouseholdAndData(session.user.id);
  }

  async function shiftStreamOrder(stream: PlanStream, delta: -1 | 1) {
    const active = streams.filter((s) => !s.archived);
    const idx = active.findIndex((s) => s.id === stream.id);
    const swap = active[idx + delta];
    if (!swap) return;
    await Promise.all([
      supabase.from('plan_streams').update({ sort_order: swap.sort_order }).eq('id', stream.id),
      supabase.from('plan_streams').update({ sort_order: stream.sort_order }).eq('id', swap.id),
    ]);
    if (session?.user?.id) await loadHouseholdAndData(session.user.id);
  }

  // ---- PREP TASKS CRUD ----
  async function addPrepTask(isoDate: string) {
    if (!household) return;
    const title = (prepTitleInputs[isoDate] || '').trim();
    const linkedRecId = prepRecipeInputs[isoDate] || '';
    const linkedRec = recipes.find((r) => r.id === linkedRecId) || null;
    const finalTitle = title || (linkedRec ? `Prep: ${linkedRec.title}` : '');
    if (!finalTitle) return;

    const { error } = await supabase.from('prep_tasks').insert({
      household_id: household.id,
      prep_date: isoDate,
      title: finalTitle,
      recipe_id: linkedRec ? linkedRec.id : null,
      target_time: (prepTimeInputs[isoDate] || '').trim() || null,
      completed: false,
    });
    if (error) {
      setStatusMsg(`Could not add prep task: ${error.message}`);
      return;
    }

    setPrepTitleInputs((prev) => ({ ...prev, [isoDate]: '' }));
    setPrepTimeInputs((prev) => ({ ...prev, [isoDate]: '' }));
    setPrepRecipeInputs((prev) => ({ ...prev, [isoDate]: '' }));
    await loadHouseholdAndData(session!.user.id);
  }

  async function togglePrepTask(task: PrepTask) {
    await supabase.from('prep_tasks').update({ completed: !task.completed }).eq('id', task.id);
    if (session?.user?.id) await loadHouseholdAndData(session.user.id);
  }

  async function movePrepTaskDate(task: PrepTask, deltaDays: number) {
    const nextDate = addDaysISO(task.prep_date, deltaDays);
    await supabase.from('prep_tasks').update({ prep_date: nextDate }).eq('id', task.id);
    if (session?.user?.id) await loadHouseholdAndData(session.user.id);
    setStatusMsg(`Moved "${task.title}" to ${formatDayLabel(nextDate)}.`);
  }

  async function deletePrepTask(id: string) {
    await supabase.from('prep_tasks').delete().eq('id', id);
    if (session?.user?.id) await loadHouseholdAndData(session.user.id);
  }

  // ---- RECIPES ----
  async function handleCaptureRecipe(e: React.FormEvent) {
    e.preventDefault();
    if (!household || !captureInput.trim()) return;
    setBusy('Parsing recipe with Gemini...');
    setStatusMsg(null);
    try {
      const isUrl = /^https?:\/\//i.test(captureInput.trim());
      const { data: parsed, error } = await supabase.functions.invoke('capture-recipe', {
        body: isUrl ? { sourceUrl: captureInput.trim() } : { rawText: captureInput.trim() },
      });
      if (error) throw error;

      const { data: saved, error: insErr } = await supabase
        .from('recipes')
        .insert({
          household_id: household.id,
          title: parsed.title || 'Untitled Spec',
          description: parsed.description || '',
          source_url: isUrl ? captureInput.trim() : null,
          active_mins: parsed.active_mins || 20,
          total_mins: parsed.total_mins || 35,
          base_portions: parsed.base_portions || 2,
          is_batch_cookable: Boolean(parsed.is_batch_cookable),
          ingredients: parsed.ingredients || [],
          steps: parsed.steps || [],
        })
        .select()
        .single();
      if (insErr) throw insErr;

      setCaptureInput('');
      setSelectedRecipeId(saved.id);
      await loadHouseholdAndData(session!.user.id);
      setStatusMsg(`Saved "${saved.title}". Tap the card to view ingredients & method.`);
    } catch (e: any) {
      setStatusMsg(e?.message || 'Capture failed');
    } finally {
      setBusy(null);
    }
  }

  async function handleParseLongText(e: React.FormEvent) {
    e.preventDefault();
    if (!household || !longText.trim()) return;
    setBusy('Parsing recipe text with Gemini...');
    setStatusMsg(null);
    try {
      const { data: parsed, error } = await supabase.functions.invoke('capture-recipe', {
        body: { rawText: longText.trim() },
      });
      if (error) throw error;

      const { data: saved, error: insErr } = await supabase
        .from('recipes')
        .insert({
          household_id: household.id,
          title: parsed.title || 'Untitled Spec',
          description: parsed.description || '',
          source_url: null,
          active_mins: parsed.active_mins || 20,
          total_mins: parsed.total_mins || 35,
          base_portions: parsed.base_portions || 2,
          is_batch_cookable: Boolean(parsed.is_batch_cookable),
          ingredients: parsed.ingredients || [],
          steps: parsed.steps || [],
        })
        .select()
        .single();
      if (insErr) throw insErr;

      setLongText('');
      setShowWriteModal(false);
      setSelectedRecipeId(saved.id);
      await loadHouseholdAndData(session!.user.id);
      openRecipe(saved as Recipe);
      setStatusMsg(`Saved "${saved.title}".`);
    } catch (err: any) {
      setStatusMsg(err?.message || 'Capture failed');
    } finally {
      setBusy(null);
    }
  }

  async function handleSaveManualRecipe(e: React.FormEvent) {
    e.preventDefault();
    if (!household || !manTitle.trim()) return;
    setBusy('Saving manual recipe...');
    setStatusMsg(null);
    try {
      const ingredients = manIngredientsText
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean)
        .map((line) => {
          const [mainPart, ...prepParts] = line.split(',');
          const prep = prepParts.join(',').trim();
          const m = mainPart.trim().match(/^(\d+(?:\.\d+)?)\s*(kg|g|ml|l|tbsp|tsp|tins?|jars?|packs?|bags?|bottles?|bunches?|cloves?|slices?|cm)?\s+(.+)$/i);
          if (m) {
            return {
              qty: Number(m[1]) || 1,
              unit: (m[2] || '').trim(),
              name: m[3].trim(),
              prep: prep || undefined,
              aisle: 'Other',
              is_pantry: false,
            };
          }
          return {
            qty: 1,
            unit: '',
            name: mainPart.trim(),
            prep: prep || undefined,
            aisle: 'Other',
            is_pantry: false,
          };
        });

      const steps: MethodStep[] = manStepsText
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean)
        .map((line, idx) => {
          const durMatch = line.match(/\((\d+)\s*m(?:in(?:s)?)?\)/i);
          const duration_mins = durMatch ? Number(durMatch[1]) : 5;
          const cleanText = line.replace(/\s*\(\d+\s*m(?:in(?:s)?)?\)/i, '').trim();
          return {
            step_num: idx + 1,
            text: cleanText || line,
            duration_mins,
            active: true,
            parallel: false,
          };
        });

      const { data: saved, error: insErr } = await supabase
        .from('recipes')
        .insert({
          household_id: household.id,
          title: manTitle.trim(),
          description: manDesc.trim(),
          source_url: null,
          active_mins: Math.max(1, Number(manActiveMins) || 20),
          total_mins: Math.max(1, Number(manTotalMins) || 35),
          base_portions: Math.max(1, Number(manPortions) || 2),
          is_batch_cookable: false,
          ingredients,
          steps,
        })
        .select()
        .single();
      if (insErr) throw insErr;

      setManTitle('');
      setManDesc('');
      setManPortions('2');
      setManActiveMins('20');
      setManTotalMins('35');
      setManIngredientsText('');
      setManStepsText('');
      setShowWriteModal(false);
      setSelectedRecipeId(saved.id);
      await loadHouseholdAndData(session!.user.id);
      openRecipe(saved as Recipe);
      setStatusMsg(`Saved "${saved.title}".`);
    } catch (err: any) {
      setStatusMsg(err?.message || 'Could not save recipe');
    } finally {
      setBusy(null);
    }
  }

  async function handleCapturePhoto(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !household) return;

    setBusy('Reading cookbook photo with Gemini...');
    setStatusMsg(null);

    try {
      const { base64, mimeType } = await new Promise<{ base64: string; mimeType: string }>((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = () => reject(new Error('Could not read image file'));
        reader.onload = () => {
          const img = new Image();
          img.onerror = () => reject(new Error('Invalid image file'));
          img.onload = () => {
            const maxDim = 1600;
            const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
            const canvas = document.createElement('canvas');
            canvas.width = Math.round(img.width * scale);
            canvas.height = Math.round(img.height * scale);
            const ctx = canvas.getContext('2d');
            if (!ctx) return reject(new Error('Canvas unavailable'));
            ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
            const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
            const [, rawBase64] = dataUrl.split(',');
            resolve({ base64: rawBase64, mimeType: 'image/jpeg' });
          };
          img.src = String(reader.result);
        };
        reader.readAsDataURL(file);
      });

      const { data: parsed, error } = await supabase.functions.invoke('capture-recipe', {
        body: { imageBase64: base64, mimeType },
      });
      if (error) throw error;

      const { data: saved, error: insErr } = await supabase
        .from('recipes')
        .insert({
          household_id: household.id,
          title: parsed.title || 'Untitled Spec',
          description: parsed.description || '',
          source_url: null,
          active_mins: parsed.active_mins || 20,
          total_mins: parsed.total_mins || 35,
          base_portions: parsed.base_portions || 2,
          is_batch_cookable: Boolean(parsed.is_batch_cookable),
          ingredients: parsed.ingredients || [],
          steps: parsed.steps || [],
        })
        .select()
        .single();
      if (insErr) throw insErr;

      setSelectedRecipeId(saved.id);
      await loadHouseholdAndData(session!.user.id);
      openRecipe(saved as Recipe);
      setStatusMsg(`Saved "${saved.title}" from photo.`);
    } catch (err: any) {
      setStatusMsg(err?.message || 'Photo capture failed');
    } finally {
      setBusy(null);
    }
  }

  async function deleteRecipe(recipeId: string) {
    await supabase.from('recipes').delete().eq('id', recipeId);
    setViewingRecipe(null);
    if (selectedRecipeId === recipeId) setSelectedRecipeId('');
    if (session?.user?.id) await loadHouseholdAndData(session.user.id);
    setStatusMsg('Recipe deleted.');
  }

  async function generateSketch(recipe: Recipe) {
    if (!household) return;
    setBusy(`Sketching ${recipe.title}...`);
    try {
      const { error } = await supabase.functions.invoke('generate-sketch', {
        body: {
          householdId: household.id,
          recipeId: recipe.id,
          title: recipe.title,
          description: recipe.description,
          ingredients: recipe.ingredients,
        },
      });
      if (error) throw error;
      await loadHouseholdAndData(session!.user.id);
      setStatusMsg(`Sketch cached for "${recipe.title}".`);
    } catch (e: any) {
      setStatusMsg(e?.message || 'Sketch failed');
    } finally {
      setBusy(null);
    }
  }

  // ---- PLAN ----
  async function addToPlan(recipe: Recipe, stream: PlanStream, targetDate?: string, customPortions?: number) {
    if (!household) return;
    const planDate = targetDate || (upcomingDates.includes(todayISO) ? todayISO : upcomingDates[0]);
    const portions = customPortions || stream.default_portions || recipe.base_portions || 2;

    const { error } = await supabase.from('meal_plan_entries').insert({
      household_id: household.id,
      plan_date: planDate,
      stream_id: stream.name,
      recipe_id: recipe.id,
      portions,
      is_leftover_chain: false,
      serve_time: '19:30',
    });
    if (error) {
      setStatusMsg(error.message);
      return;
    }

    await loadHouseholdAndData(session!.user.id);
    setStatusMsg(`Planned "${recipe.title}" (${portions}p · ${stream.name}) on ${formatDayLabel(planDate)}.`);
  }

  async function addDayPlanEntry(isoDate: string) {
    if (!household) return;
    const chosenStreamId = dayStreamChoice[isoDate] || activeStreams[0]?.id || 'shared';
    const stream = activeStreams.find((s) => s.id === chosenStreamId) || activeStreams[0];
    const selectedRecId = dayRecipeChoice[isoDate] || '';
    const offTitle = (offMenuInputs[isoDate] || '').trim();

    if (!selectedRecId && !offTitle) return;

    const rec = recipes.find((r) => r.id === selectedRecId) || null;

    const { error } = await supabase.from('meal_plan_entries').insert({
      household_id: household.id,
      plan_date: isoDate,
      stream_id: stream.name,
      recipe_id: rec ? rec.id : null,
      off_menu_title: rec ? null : offTitle,
      portions: stream.default_portions || rec?.base_portions || 2,
      is_leftover_chain: false,
      serve_time: '19:30',
    });
    if (error) {
      setStatusMsg(error.message);
      return;
    }

    setOffMenuInputs((prev) => ({ ...prev, [isoDate]: '' }));
    setDayRecipeChoice((prev) => ({ ...prev, [isoDate]: '' }));
    await loadHouseholdAndData(session!.user.id);
    setStatusMsg(`Added "${rec?.title || offTitle}" (${stream.name}) to ${formatDayLabel(isoDate)}.`);
  }

  async function updatePlanEntry(entryId: string, patch: Partial<Pick<PlanEntry, 'portions' | 'is_leftover_chain' | 'plan_date'>>) {
    await supabase.from('meal_plan_entries').update(patch).eq('id', entryId);
    if (session?.user?.id) await loadHouseholdAndData(session.user.id);
  }

  async function removePlanEntry(entryId: string) {
    await supabase.from('meal_plan_entries').delete().eq('id', entryId);
    if (session?.user?.id) await loadHouseholdAndData(session.user.id);
  }

  async function runDraftMyWeek() {
    if (!household) return;
    setBusy(`Drafting W${weekInfo.week} (${weekInfo.year}) with Gemini...`);
    try {
      const { data, error } = await supabase.functions.invoke('draft-week', {
        body: {
          weekDates: upcomingDates,
          streams: activeStreams.map((s) => ({ name: s.name, default_portions: s.default_portions })),
          recipes,
          inventory,
          calendarEvents: calEvents,
        },
      });
      if (error) throw error;

      const defaultStream = activeStreams[0];
      const entries = (data?.days || []).map((d: any) => {
        const matched = activeStreams.find((s) => s.name.toLowerCase() === String(d.stream_id || '').toLowerCase()) || defaultStream;
        return {
          household_id: household.id,
          plan_date: d.plan_date,
          stream_id: matched?.name || d.stream_id || 'Shared',
          recipe_id: d.recipe_id || null,
          off_menu_title: d.off_menu_title || null,
          portions: matched?.default_portions || 2,
          is_leftover_chain: Boolean(d.is_leftover_chain),
        };
      });
      if (entries.length) {
        await supabase.from('meal_plan_entries').insert(entries);
      }
      await loadHouseholdAndData(session!.user.id);
      setStatusMsg(data?.rationale || `Drafted W${weekInfo.week} (${weekInfo.year}).`);
      setTab('plan');
    } catch (e: any) {
      setStatusMsg(e?.message || 'Draft failed');
    } finally {
      setBusy(null);
    }
  }

  // ---- DOCKET / SHOPPING LIST ----
  const mealsInShopWindow = useMemo(
    () =>
      plan.filter(
        (p) =>
          p.plan_date >= shopFrom &&
          p.plan_date <= shopTo &&
          Boolean(p.recipe_id) &&
          !p.is_leftover_chain
      ),
    [plan, shopFrom, shopTo]
  );

  async function syncDocketFromPlan() {
    if (!household) return;
    setBusy(`Syncing shopping list (${formatDayLabel(shopFrom)} – ${formatDayLabel(shopTo)})...`);
    try {
      const previouslyChecked = new Set(
        docket
          .filter((d) => d.week_start === shopFrom && d.checked)
          .map((d) => normalizeIngredientForMatch(d.name) || d.name.trim().toLowerCase())
      );

      const merged = new Map<
        string,
        {
          name: string;
          aisle: string;
          is_pantry: boolean;
          days: Set<string>;
          unitTotals: Map<string, { group: string; baseQty: number; label: string }>;
        }
      >();

      for (const entry of mealsInShopWindow) {
        const rec = recipes.find((r) => r.id === entry.recipe_id);
        if (!rec) continue;
        const scale = (entry.portions || rec.base_portions || 2) / (rec.base_portions || 2);
        const dayTag = formatShortDay(entry.plan_date);

        for (const ing of rec.ingredients || []) {
          const cleanName = ing.name.trim();
          if (!cleanName) continue;
          const key = normalizeIngredientForMatch(cleanName) || cleanName.toLowerCase();
          const scaledQty = (Number(ing.qty) || 0) * scale;
          const unitInfo = parseUnitGroup(ing.unit);

          let existing = merged.get(key);
          if (!existing) {
            existing = {
              name: cleanName,
              aisle: ing.aisle || 'Other',
              is_pantry: Boolean(ing.is_pantry),
              days: new Set([dayTag]),
              unitTotals: new Map(),
            };
            merged.set(key, existing);
          } else {
            existing.days.add(dayTag);
            // Prefer shorter canonical display name (e.g. "butter" over "unsalted butter")
            if (cleanName.length < existing.name.length) {
              existing.name = cleanName;
            }
            if (existing.aisle === 'Other' && ing.aisle && ing.aisle !== 'Other') {
              existing.aisle = ing.aisle;
            }
            if (!ing.is_pantry) {
              existing.is_pantry = false;
            }
          }

          if (scaledQty > 0) {
            const prevUnit = existing.unitTotals.get(unitInfo.group);
            if (prevUnit) {
              prevUnit.baseQty += scaledQty * unitInfo.factor;
            } else {
              existing.unitTotals.set(unitInfo.group, {
                group: unitInfo.group,
                baseQty: scaledQty * unitInfo.factor,
                label: unitInfo.label,
              });
            }
          }
        }
      }

      await supabase
        .from('docket_items')
        .delete()
        .eq('household_id', household.id)
        .eq('week_start', shopFrom)
        .eq('source', 'plan');

      const groupPriority = (g: string) => (g === 'mass' ? 1 : g === 'volume' ? 2 : g === 'count' ? 3 : 4);

      const rows = Array.from(merged.entries()).map(([key, item]) => {
        const totals = Array.from(item.unitTotals.values()).sort(
          (a, b) => groupPriority(a.group) - groupPriority(b.group)
        );
        const primary = totals[0] ? formatBaseQty(totals[0].baseQty, totals[0].group, totals[0].label) : null;
        const extras = totals
          .slice(1)
          .map((t) => formatBaseQty(t.baseQty, t.group, t.label).text)
          .filter(Boolean);

        const dayStr = Array.from(item.days).join(', ');
        const noteParts = [dayStr, extras.length ? `+ ${extras.join(' + ')}` : ''].filter(Boolean);

        return {
          household_id: household.id,
          week_start: shopFrom,
          name: item.name,
          qty: primary ? primary.qty : null,
          unit: primary ? primary.unit : null,
          aisle: item.aisle,
          is_pantry: item.is_pantry,
          checked: previouslyChecked.has(key),
          source: 'plan',
          notes: noteParts.join(' · '),
        };
      });

      if (rows.length > 0) {
        const { error: insErr } = await supabase.from('docket_items').insert(rows);
        if (insErr) {
          const fallbackRows = rows.map(({ notes: _n, ...rest }) => rest);
          const { error: retryErr } = await supabase.from('docket_items').insert(fallbackRows);
          if (retryErr) throw retryErr;
        }
      }

      setDocketEstimate(null);
      await loadHouseholdAndData(session!.user.id);
      setStatusMsg(
        rows.length > 0
          ? `Synced ${rows.length} merged ingredients from ${mealsInShopWindow.length} planned meal(s).`
          : `No recipe meals found between ${formatDayLabel(shopFrom)} and ${formatDayLabel(shopTo)}.`
      );
    } catch (e: any) {
      setStatusMsg(e?.message || 'Sync failed');
    } finally {
      setBusy(null);
    }
  }

  async function addDocketItem(e: React.FormEvent) {
    e.preventDefault();
    if (!household || !docketName.trim()) return;
    await supabase.from('docket_items').insert({
      household_id: household.id,
      week_start: shopFrom,
      name: docketName.trim(),
      qty: 1,
      unit: 'item',
      aisle: docketAisle,
      is_pantry: false,
      checked: false,
      source: 'manual',
    });
    setDocketName('');
    await loadHouseholdAndData(session!.user.id);
  }

  async function toggleDocket(item: DocketItem) {
    await supabase.from('docket_items').update({ checked: !item.checked }).eq('id', item.id);
    await loadHouseholdAndData(session!.user.id);
  }

  async function deleteDocketItem(id: string) {
    await supabase.from('docket_items').delete().eq('id', id);
    if (session?.user?.id) await loadHouseholdAndData(session.user.id);
  }

  async function clearCheckedDocket() {
    if (!household) return;
    const ids = scopedDocket.filter((d) => d.checked).map((d) => d.id);
    if (!ids.length) return;
    await supabase.from('docket_items').delete().in('id', ids);
    if (session?.user?.id) await loadHouseholdAndData(session.user.id);
    setStatusMsg(`Cleared ${ids.length} ticked item(s).`);
  }

  async function resetCurrentShopDocket() {
    if (!household) return;
    const ids = scopedDocket.map((d) => d.id);
    if (!ids.length) return;
    await supabase.from('docket_items').delete().in('id', ids);
    if (session?.user?.id) await loadHouseholdAndData(session.user.id);
    setStatusMsg('Cleared current shop list.');
  }

  // ---- ZONES / INVENTORY (POLISHED FOR CATALOGING) ----
  async function addZone(e: React.FormEvent) {
    e.preventDefault();
    if (!household || !newZoneName.trim()) return;
    const nextOrder = zones.reduce((max, z) => Math.max(max, z.sort_order), 0) + 1;
    const { data, error } = await supabase
      .from('storage_zones')
      .insert({
        household_id: household.id,
        name: newZoneName.trim(),
        kind: newZoneKind,
        sort_order: nextOrder,
        archived: false,
      })
      .select()
      .single();
    if (error) {
      setStatusMsg(error.message);
      return;
    }
    setNewZoneName('');
    if (data) setInvZoneId(data.id);
    await loadHouseholdAndData(session!.user.id);
  }

  async function renameZone(zone: StorageZone, name: string) {
    const trimmed = name.trim();
    if (!trimmed || trimmed === zone.name) return;
    await supabase.from('storage_zones').update({ name: trimmed }).eq('id', zone.id);
    await loadHouseholdAndData(session!.user.id);
  }

  async function shiftZoneOrder(zone: StorageZone, delta: -1 | 1) {
    const active = zones.filter((z) => !z.archived);
    const idx = active.findIndex((z) => z.id === zone.id);
    const swap = active[idx + delta];
    if (!swap) return;
    await Promise.all([
      supabase.from('storage_zones').update({ sort_order: swap.sort_order }).eq('id', zone.id),
      supabase.from('storage_zones').update({ sort_order: zone.sort_order }).eq('id', swap.id),
    ]);
    await loadHouseholdAndData(session!.user.id);
  }

  async function toggleArchiveZone(zone: StorageZone) {
    await supabase.from('storage_zones').update({ archived: !zone.archived }).eq('id', zone.id);
    await loadHouseholdAndData(session!.user.id);
  }

  async function addInventoryItem(e: React.FormEvent) {
    e.preventDefault();
    if (!household || !invName.trim()) return;
    const chosen = zones.find((z) => z.id === invZoneId) || zones.find((z) => !z.archived);
    const legacyZone: 'freezer' | 'fridge' | 'cupboard' =
      chosen?.kind === 'freezer' ? 'freezer' : chosen?.kind === 'fridge' ? 'fridge' : 'cupboard';

    const payload: Record<string, any> = {
      household_id: household.id,
      name: invName.trim(),
      zone: legacyZone,
      zone_id: chosen?.id ?? null,
      status: invStatus,
      quantity: Number(invQty) || 1,
      unit: invUnit || 'item',
      expiry_date: invExpiry || null,
      notes: invNotes.trim() || null,
    };

    const { error } = await supabase.from('inventory_items').insert(payload);
    if (error) {
      // Fallback if expiry_date/notes columns not yet migrated
      const { expiry_date: _e, notes: _n, ...basic } = payload;
      const { error: retryErr } = await supabase.from('inventory_items').insert(basic);
      if (retryErr) {
        setStatusMsg(retryErr.message);
        return;
      }
    }

    setInvName('');
    setInvQty('1');
    setInvExpiry('');
    setInvNotes('');
    await loadHouseholdAndData(session!.user.id);
  }

  async function handleBulkCatalog(e: React.FormEvent) {
    e.preventDefault();
    if (!household || !bulkText.trim()) return;
    const chosen = zones.find((z) => z.id === invZoneId) || zones.find((z) => !z.archived);
    const legacyZone: 'freezer' | 'fridge' | 'cupboard' =
      chosen?.kind === 'freezer' ? 'freezer' : chosen?.kind === 'fridge' ? 'fridge' : 'cupboard';
    const defaultUnit = chosen?.kind === 'freezer' ? 'portions' : 'item';

    const rawLines = bulkText
      .split(/[\n,]+/)
      .map((s) => s.trim())
      .filter(Boolean);

    const rows = rawLines
      .map((line) => parseBulkLine(line, defaultUnit))
      .filter((x): x is { name: string; quantity: number; unit: string } => Boolean(x))
      .map((parsed) => ({
        household_id: household.id,
        name: parsed.name,
        zone: legacyZone,
        zone_id: chosen?.id ?? null,
        status: invStatus,
        quantity: parsed.quantity,
        unit: parsed.unit,
      }));

    if (!rows.length) return;
    setBusy(`Adding ${rows.length} item(s) to ${chosen?.name || 'zone'}...`);
    try {
      const { error } = await supabase.from('inventory_items').insert(rows);
      if (error) throw error;
      setBulkText('');
      setShowBulkCatalog(false);
      await loadHouseholdAndData(session!.user.id);
      setStatusMsg(`Cataloged ${rows.length} item(s) into ${chosen?.name || 'zone'}.`);
    } catch (err: any) {
      setStatusMsg(err?.message || 'Bulk add failed');
    } finally {
      setBusy(null);
    }
  }

  async function handleScanInventoryPhoto(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !household) return;

    const chosen = zones.find((z) => z.id === invZoneId) || activeZones[0];
    setBusy(`Scanning ${chosen?.name || 'shelf'} photo with Gemini...`);
    setStatusMsg(null);

    try {
      const { base64, mimeType } = await new Promise<{ base64: string; mimeType: string }>((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = () => reject(new Error('Could not read image file'));
        reader.onload = () => {
          const img = new Image();
          img.onerror = () => reject(new Error('Invalid image file'));
          img.onload = () => {
            const maxDim = 1600;
            const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
            const canvas = document.createElement('canvas');
            canvas.width = Math.round(img.width * scale);
            canvas.height = Math.round(img.height * scale);
            const ctx = canvas.getContext('2d');
            if (!ctx) return reject(new Error('Canvas unavailable'));
            ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
            const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
            const [, rawBase64] = dataUrl.split(',');
            resolve({ base64: rawBase64, mimeType: 'image/jpeg' });
          };
          img.src = String(reader.result);
        };
        reader.readAsDataURL(file);
      });

      const { data, error } = await supabase.functions.invoke('scan-inventory', {
        body: {
          imageBase64: base64,
          mimeType,
          zoneName: chosen?.name || 'Kitchen',
          zoneKind: chosen?.kind || 'cupboard',
        },
      });
      if (error) throw error;

      const parsedItems = Array.isArray(data?.items) ? data.items : [];
      if (!parsedItems.length) {
        setStatusMsg('No clear food items spotted in that photo. Try a closer shot.');
        return;
      }

      setScannedItems(
        parsedItems.map((it: any, idx: number) => ({
          id: `${Date.now()}-${idx}`,
          name: String(it.name || '').trim(),
          quantity: Math.max(1, Number(it.quantity) || 1),
          unit: COMMON_UNITS.includes(it.unit) ? it.unit : (chosen?.kind === 'freezer' ? 'portions' : 'item'),
          status: (['stocked', 'fresh', 'use_soon', 'low', 'out'].includes(it.status) ? it.status : (chosen?.kind === 'fridge' ? 'fresh' : 'stocked')) as InventoryItem['status'],
          zone_id: chosen?.id || activeZones[0]?.id || '',
          notes: String(it.notes || '').trim(),
        }))
      );
    } catch (err: any) {
      setStatusMsg(err?.message || 'Shelf scan failed. Make sure scan-inventory Edge Function is deployed.');
    } finally {
      setBusy(null);
    }
  }

  async function stashOrIncrementInventory(itemsToStash: Array<{ name: string; quantity: number; unit: string; status: InventoryItem['status']; zone_id: string; notes?: string }>) {
    if (!household) return 0;
    let count = 0;

    for (const item of itemsToStash) {
      const cleanName = item.name.trim();
      if (!cleanName) continue;
      const targetZone = zones.find((z) => z.id === item.zone_id) || activeZones[0];
      const legacyZone: 'freezer' | 'fridge' | 'cupboard' =
        targetZone?.kind === 'freezer' ? 'freezer' : targetZone?.kind === 'fridge' ? 'fridge' : 'cupboard';

      // Check if an item with the same name already exists in this zone -> increment instead of duplicating
      const existing = inventory.find(
        (inv) =>
          inv.name.trim().toLowerCase() === cleanName.toLowerCase() &&
          (inv.zone_id === targetZone?.id || (!inv.zone_id && inv.zone === legacyZone))
      );

      if (existing) {
        const nextQty = (existing.quantity ?? 0) + (item.quantity || 1);
        const nextStatus = existing.status === 'out' || existing.status === 'low' ? item.status : existing.status;
        await supabase
          .from('inventory_items')
          .update({ quantity: nextQty, status: nextStatus })
          .eq('id', existing.id);
      } else {
        const payload: Record<string, any> = {
          household_id: household.id,
          name: cleanName,
          zone: legacyZone,
          zone_id: targetZone?.id ?? null,
          status: item.status,
          quantity: item.quantity || 1,
          unit: item.unit || 'item',
          notes: item.notes?.trim() || null,
        };
        const { error } = await supabase.from('inventory_items').insert(payload);
        if (error) {
          const { notes: _n, ...basic } = payload;
          await supabase.from('inventory_items').insert(basic);
        }
      }
      count += 1;
    }
    return count;
  }

  async function commitScannedItems() {
    if (!scannedItems?.length) return;
    setBusy(`Stashing ${scannedItems.length} scanned item(s)...`);
    try {
      const count = await stashOrIncrementInventory(scannedItems);
      setScannedItems(null);
      await loadHouseholdAndData(session!.user.id);
      setStatusMsg(`Stashed ${count} scanned item(s) into Zones.`);
    } catch (e: any) {
      setStatusMsg(e?.message || 'Could not save scanned items');
    } finally {
      setBusy(null);
    }
  }

  function suggestZoneForDocketItem(item: DocketItem): { zone: StorageZone | undefined; reason: string; status: InventoryItem['status'] } {
    // 1. Check existing inventory for exact normalized name match
    const invMatch = inventory.find((i) => isSameIngredientName(i.name, item.name));
    if (invMatch) {
      const matchedZone =
        (invMatch.zone_id ? activeZones.find((z) => z.id === invMatch.zone_id) : undefined) ||
        activeZones.find((z) => z.kind === invMatch.zone);
      if (matchedZone) {
        return {
          zone: matchedZone,
          reason: `Matches existing in ${matchedZone.name}`,
          status: matchedZone.kind === 'fridge' ? 'fresh' : 'stocked',
        };
      }
    }

    // 2. Map UK supermarket aisle -> storage zone kind
    const aisle = (item.aisle || '').toLowerCase();
    let preferredKinds: ZoneKind[] = ['cupboard', 'pantry', 'other'];
    if (aisle.includes('produce') || aisle.includes('dairy') || aisle.includes('meat') || aisle.includes('fish')) {
      preferredKinds = ['fridge'];
    } else if (aisle.includes('frozen')) {
      preferredKinds = ['freezer'];
    } else if (aisle.includes('pantry') || aisle.includes('spice') || aisle.includes('bakery')) {
      preferredKinds = ['cupboard', 'pantry'];
    }

    for (const kind of preferredKinds) {
      const found = activeZones.find((z) => z.kind === kind);
      if (found) {
        return {
          zone: found,
          reason: `Suggested from ${item.aisle || 'aisle'}`,
          status: found.kind === 'fridge' ? 'fresh' : 'stocked',
        };
      }
    }

    const fallback = activeZones[0];
    return {
      zone: fallback,
      reason: 'Default zone',
      status: fallback?.kind === 'fridge' ? 'fresh' : 'stocked',
    };
  }

  function openPutAwayModal() {
    const ticked = scopedDocket.filter((d) => d.checked);
    if (!ticked.length) return;
    setPutAwayItems(
      ticked.map((d) => {
        const suggestion = suggestZoneForDocketItem(d);
        return {
          docket_id: d.id,
          name: d.name,
          quantity: d.qty && d.qty > 0 ? d.qty : 1,
          unit: d.unit && COMMON_UNITS.includes(d.unit) ? d.unit : 'item',
          zone_id: suggestion.zone?.id || activeZones[0]?.id || '',
          status: suggestion.status,
          reason: suggestion.reason,
          include: true,
        };
      })
    );
  }

  async function commitPutAway() {
    if (!putAwayItems?.length) return;
    const chosen = putAwayItems.filter((i) => i.include);
    setBusy(`Putting away ${chosen.length} item(s)...`);
    try {
      const count = await stashOrIncrementInventory(chosen);
      const docketIdsToClear = putAwayItems.map((i) => i.docket_id);
      if (docketIdsToClear.length) {
        await supabase.from('docket_items').delete().in('id', docketIdsToClear);
      }
      setPutAwayItems(null);
      await loadHouseholdAndData(session!.user.id);
      setStatusMsg(`Put away ${count} item(s) into Zones & cleared from Docket.`);
    } catch (e: any) {
      setStatusMsg(e?.message || 'Put away failed');
    } finally {
      setBusy(null);
    }
  }

  async function updateInventoryItem(
    item: InventoryItem,
    patch: Partial<Pick<InventoryItem, 'name' | 'quantity' | 'unit' | 'status' | 'expiry_date' | 'notes'>>
  ) {
    await supabase.from('inventory_items').update(patch).eq('id', item.id);
    if (session?.user?.id) await loadHouseholdAndData(session.user.id);
  }

  async function updateInventoryQty(item: InventoryItem, delta: number) {
    const next = Math.max(0, (item.quantity ?? 1) + delta);
    await supabase
      .from('inventory_items')
      .update({ quantity: next, status: next === 0 ? 'out' : item.status === 'out' ? 'stocked' : item.status })
      .eq('id', item.id);
    if (session?.user?.id) await loadHouseholdAndData(session.user.id);
  }

  async function moveInventoryItem(item: InventoryItem, zoneId: string) {
    const target = zones.find((z) => z.id === zoneId);
    const legacyZone: 'freezer' | 'fridge' | 'cupboard' =
      target?.kind === 'freezer' ? 'freezer' : target?.kind === 'fridge' ? 'fridge' : 'cupboard';
    await supabase.from('inventory_items').update({ zone_id: zoneId, zone: legacyZone }).eq('id', item.id);
    if (session?.user?.id) await loadHouseholdAndData(session.user.id);
  }

  async function deleteInventoryItem(item: InventoryItem) {
    await supabase.from('inventory_items').delete().eq('id', item.id);
    if (session?.user?.id) await loadHouseholdAndData(session.user.id);
  }

  async function sendInventoryToDocket(item: InventoryItem) {
    if (!household) return;
    const { error } = await supabase.from('docket_items').insert({
      household_id: household.id,
      week_start: shopFrom,
      name: item.name,
      qty: 1,
      unit: item.unit || 'item',
      aisle: 'Other',
      is_pantry: false,
      checked: false,
      source: 'inventory',
    });
    if (error) {
      setStatusMsg(`Could not add "${item.name}" to Docket: ${error.message}`);
      return;
    }
    if (session?.user?.id) await loadHouseholdAndData(session.user.id);
    setStatusMsg(`Added "${item.name}" to current shop Docket.`);
  }

  // ---- SERVICE MODE (MULTI-DISH EXPEDITER) ----
  function openDishInService(recipe: Recipe, customPortions?: number, streamLabel?: string) {
    setServiceTicket([
      {
        ticketId: `${recipe.id}-${Date.now()}`,
        recipeId: recipe.id,
        serveTime,
        portions: customPortions || recipe.base_portions || 2,
        streamLabel,
      },
    ]);
    setSelectedRecipeId(recipe.id);
    setDoneSteps({});
    setExpeditedPlan(null);
    setTab('service');
  }

  function loadDayIntoService(isoDate: string) {
    const entries = plan.filter((p) => p.plan_date === isoDate && Boolean(p.recipe_id) && !p.is_leftover_chain);
    if (!entries.length) {
      setStatusMsg(`No recipe meals planned on ${formatDayLabel(isoDate)}.`);
      return;
    }
    const nextTicket: ServiceDish[] = entries.map((p, idx) => ({
      ticketId: `${p.id}-${idx}`,
      recipeId: p.recipe_id!,
      serveTime: p.serve_time || serveTime,
      portions: p.portions || 2,
      streamLabel: resolveStreamLabel(p.stream_id),
    }));
    setServiceTicket(nextTicket);
    setSelectedRecipeId(nextTicket[0].recipeId);
    setDoneSteps({});
    setExpeditedPlan(null);
    setTab('service');
    setStatusMsg(`Loaded ${nextTicket.length} dish(es) from ${formatDayLabel(isoDate)} into Service Mode.`);
  }

  function addDishToTicket(recipeId: string) {
    const rec = recipes.find((r) => r.id === recipeId);
    if (!rec) return;
    setServiceTicket((prev) => [
      ...prev,
      {
        ticketId: `${rec.id}-${Date.now()}`,
        recipeId: rec.id,
        serveTime,
        portions: rec.base_portions || 2,
      },
    ]);
    if (!selectedRecipeId) setSelectedRecipeId(rec.id);
    setAddDishRecipeId('');
    setExpeditedPlan(null);
  }

  function updateTicketDish(ticketId: string, patch: Partial<ServiceDish>) {
    setServiceTicket((prev) => prev.map((d) => (d.ticketId === ticketId ? { ...d, ...patch } : d)));
    setExpeditedPlan(null);
  }

  function removeTicketDish(ticketId: string) {
    setServiceTicket((prev) => prev.filter((d) => d.ticketId !== ticketId));
    setExpeditedPlan(null);
  }

  function getDishDurationMins(recipeId: string): number {
    const rec = recipes.find((r) => r.id === recipeId);
    if (!rec) return 30;
    const stepsSum = (rec.steps || []).reduce((sum, s) => sum + (Number(s.duration_mins) || 0), 0);
    return stepsSum > 0 ? stepsSum : (rec.total_mins || 30);
  }

  function applyMasterServeTime(nextTime: string) {
    setServiceTimingMode('serve_at');
    setServeTime(nextTime);
    setServiceTicket((prev) => prev.map((d) => ({ ...d, serveTime: nextTime })));
    setExpeditedPlan(null);
  }

  function applyStartTime(nextStart: string) {
    setServiceTimingMode('start_now');
    setStartTime(nextStart);
    const maxMins = effectiveTicket.reduce((max, d) => Math.max(max, getDishDurationMins(d.recipeId)), 0) || 30;
    const calcServe = addMinutesToHHMM(nextStart, maxMins);
    setServeTime(calcServe);
    setServiceTicket((prev) => prev.map((d) => ({ ...d, serveTime: calcServe })));
    setExpeditedPlan(null);
  }

  function startCookingNow() {
    applyStartTime(getCurrentTimeHHMM());
  }

  async function logCookSession(e: React.FormEvent) {
    e.preventDefault();
    const targetId = selectedRecipeId || effectiveTicket[0]?.recipeId;
    if (!household || !targetId) return;
    const rec = recipes.find((r) => r.id === targetId);
    await supabase.from('cook_logs').insert({
      household_id: household.id,
      recipe_id: targetId,
      cooked_by: session!.user.id,
      recipe_version: rec?.version || 'v1.0',
      notes: cookNote || 'Cooked on schedule.',
      rating: 5,
    });
    setCookNote('');
    await loadHouseholdAndData(session!.user.id);
    setStatusMsg(`Logged cook session for "${rec?.title}".`);
  }

  const activeZones = useMemo(() => zones.filter((z) => !z.archived), [zones]);

  const filteredRecipes = useMemo(() => {
    const q = archiveSearch.trim().toLowerCase();
    if (!q) return recipes;
    return recipes.filter(
      (r) =>
        r.title.toLowerCase().includes(q) ||
        (r.description || '').toLowerCase().includes(q) ||
        (r.ingredients || []).some((i) => i.name.toLowerCase().includes(q))
    );
  }, [recipes, archiveSearch]);

  const activeRecipe = useMemo(
    () => recipes.find((r) => r.id === selectedRecipeId) || recipes[0] || null,
    [recipes, selectedRecipeId]
  );

  const effectiveTicket = serviceTicket;

  const ticketRecipeIds = useMemo(
    () => Array.from(new Set(effectiveTicket.map((d) => d.recipeId))),
    [effectiveTicket]
  );

  const activeRecipeLogs = useMemo(() => {
    const targetId = selectedRecipeId || effectiveTicket[0]?.recipeId;
    return targetId ? cookLogs.filter((l) => l.recipe_id === targetId) : [];
  }, [cookLogs, selectedRecipeId, effectiveTicket]);

  const mergedSteps = useMemo<ExpeditedStep[]>(() => {
    const all: Array<ExpeditedStep & { _sortMins: number; _orderIdx: number }> = [];
    for (const dish of effectiveTicket) {
      const rec = recipes.find((r) => r.id === dish.recipeId);
      if (!rec?.steps?.length) continue;
      const sched = buildSequentialServeSchedule(rec.steps, dish.serveTime || serveTime);
      for (const s of sched) {
        all.push({
          key: `${dish.ticketId}-${s.step_num}-${s.order_index}`,
          clock_start: s.clock_start,
          clock_end: s.clock_end,
          duration_mins: s.duration_mins,
          dishTitle: rec.title,
          streamLabel: dish.streamLabel,
          text: s.text,
          _sortMins: s.sort_mins,
          _orderIdx: s.order_index,
        });
      }
    }
    return all
      .sort((a, b) => (a._sortMins !== b._sortMins ? a._sortMins - b._sortMins : a._orderIdx - b._orderIdx))
      .map(({ _sortMins, _orderIdx, ...step }) => step);
  }, [effectiveTicket, recipes, serveTime]);

  const displaySteps = expeditedPlan ? expeditedPlan.steps : mergedSteps;

  async function runOptimizeService() {
    if (!effectiveTicket.length) return;
    const dishesPayload = effectiveTicket
      .map((dish) => {
        const rec = recipes.find((r) => r.id === dish.recipeId);
        if (!rec) return null;
        return {
          title: rec.title,
          stream_label: dish.streamLabel || 'Main',
          serve_time: dish.serveTime || serveTime,
          portions: dish.portions,
          base_portions: rec.base_portions || 2,
          active_mins: rec.active_mins,
          total_mins: rec.total_mins,
          ingredients: rec.ingredients || [],
          steps: rec.steps || [],
        };
      })
      .filter(Boolean);

    if (!dishesPayload.length) return;

    setBusy(`Expediting ${dishesPayload.length} dish(es) with Gemini...`);
    setStatusMsg(null);
    try {
      const { data, error } = await supabase.functions.invoke('plan-service', {
        body: {
          timing_mode: serviceTimingMode,
          start_time: serviceTimingMode === 'start_now' ? startTime : null,
          dishes: dishesPayload,
          kit: {
            ovens: kitOvens,
            hob_rings: kitHobs,
            air_fryer: kitAirFryer,
            bbq_grill: kitBbq,
            sous_vide: kitSousVide,
          },
        },
      });
      if (error) throw error;

      const aiSteps: ExpeditedStep[] = (Array.isArray(data?.steps) ? data.steps : []).map((s: any, idx: number) => ({
        key: `ai-${idx}`,
        clock_start: String(s.clock_start || ''),
        clock_end: String(s.clock_end || ''),
        duration_mins: Number(s.duration_mins) || 5,
        dishTitle: String(s.dish_title || 'Service'),
        streamLabel: s.stream_label ? String(s.stream_label) : undefined,
        text: String(s.text || ''),
        equipment: s.equipment ? String(s.equipment) : undefined,
        isCompromise: Boolean(s.is_compromise),
      }));

      setExpeditedPlan({
        summary: String(data?.summary || 'Service schedule optimized.'),
        compromises: Array.isArray(data?.compromises) ? data.compromises : [],
        steps: aiSteps,
      });
      setDoneSteps({});
      setStatusMsg('AI Expediter built your coordinated firing schedule.');
    } catch (err: any) {
      setStatusMsg(err?.message || 'Expediter failed. Make sure plan-service Edge Function is deployed.');
    } finally {
      setBusy(null);
    }
  }

  // ---- KITCHEN IDEAS (INVENTORY-AWARE SUGGESTIONS) ----
  async function runSuggestIdeas(e?: React.FormEvent, overridePrompt?: string) {
    if (e) e.preventDefault();
    const brief = (overridePrompt !== undefined ? overridePrompt : ideasPrompt).trim();
    if (!brief) return;

    const stockedItems = inventory
      .filter((i) => i.status !== 'out' && (i.quantity ?? 1) > 0)
      .map((i) => {
        const z =
          (i.zone_id ? activeZones.find((zn) => zn.id === i.zone_id) : undefined) ||
          activeZones.find((zn) => zn.kind === i.zone);
        return {
          name: i.name,
          quantity: i.quantity ?? 1,
          unit: i.unit || 'item',
          status: i.status,
          zone: z?.name || i.zone || 'Kitchen',
          expiry_date: i.expiry_date || null,
          notes: i.notes || null,
        };
      });

    setIdeasLoading(true);
    setStatusMsg(null);
    try {
      const { data, error } = await supabase.functions.invoke('suggest-ideas', {
        body: {
          brief,
          stock_mode: ideasStockMode,
          prioritise_use_soon: ideasPrioritiseUseSoon,
          today: todayISO,
          inventory: stockedItems,
          existing_recipes: recipes.map((r) => ({ id: r.id, title: r.title })),
        },
      });
      if (error) throw error;
      setIdeasSummary(data?.summary ? String(data.summary) : null);
      setIdeasResults(Array.isArray(data?.ideas) ? (data.ideas as KitchenIdea[]) : []);
    } catch (err: any) {
      setStatusMsg(err?.message || 'Ideas failed. Make sure suggest-ideas Edge Function is deployed.');
    } finally {
      setIdeasLoading(false);
    }
  }

  async function turnIdeaIntoRecipe(idea: KitchenIdea, idx: number) {
    if (!household) return;
    setSavingIdeaIdx(idx);
    setBusy(`Building full recipe for "${idea.title}"...`);
    setStatusMsg(null);
    try {
      const stockList = (idea.uses_from_stock || []).map((u) => u.name).join(', ');
      const missingList = (idea.missing_items || []).join(', ');
      const rawText = [
        `Write a complete, restaurant-quality UK-metric home recipe for: ${idea.title}.`,
        `Concept: ${idea.pitch}.`,
        `Target total time: around ${idea.est_mins || 30} minutes.`,
        stockList ? `Key ingredients we have in stock to use: ${stockList}.` : '',
        missingList ? `Additional ingredients allowed: ${missingList}.` : 'Keep to stocked ingredients and basic kitchen staples (salt, pepper, oil, water).',
        'Include realistic quantities in UK metric (g, ml, tbsp, tsp) and clear timed steps.',
      ]
        .filter(Boolean)
        .join('\n');

      const { data: parsed, error } = await supabase.functions.invoke('capture-recipe', {
        body: { rawText },
      });
      if (error) throw error;

      const { data: saved, error: insErr } = await supabase
        .from('recipes')
        .insert({
          household_id: household.id,
          title: parsed.title || idea.title,
          description: parsed.description || idea.pitch || '',
          source_url: null,
          active_mins: parsed.active_mins || Math.min(20, idea.est_mins || 20),
          total_mins: parsed.total_mins || idea.est_mins || 30,
          base_portions: parsed.base_portions || 2,
          is_batch_cookable: Boolean(parsed.is_batch_cookable),
          ingredients: parsed.ingredients || [],
          steps: parsed.steps || [],
        })
        .select()
        .single();
      if (insErr) throw insErr;

      setSelectedRecipeId(saved.id);
      setShowIdeasModal(false);
      await loadHouseholdAndData(session!.user.id);
      openRecipe(saved as Recipe);
      setStatusMsg(`Saved "${saved.title}" to your Archive.`);
    } catch (err: any) {
      setStatusMsg(err?.message || 'Could not generate full recipe');
    } finally {
      setSavingIdeaIdx(null);
      setBusy(null);
    }
  }

  async function addMissingIdeaItemsToDocket(idea: KitchenIdea) {
    if (!household || !idea.missing_items?.length) return;
    const rows = idea.missing_items
      .map((m) => m.trim())
      .filter(Boolean)
      .map((name) => ({
        household_id: household.id,
        week_start: shopFrom,
        name,
        qty: 1,
        unit: 'item',
        aisle: 'Other',
        is_pantry: false,
        checked: false,
        source: 'manual',
        notes: idea.title,
      }));
    if (!rows.length) return;
    const { error } = await supabase.from('docket_items').insert(rows);
    if (error) {
      setStatusMsg(`Could not add items to Docket: ${error.message}`);
      return;
    }
    if (session?.user?.id) await loadHouseholdAndData(session.user.id);
    setStatusMsg(`Added ${rows.length} missing item(s) for "${idea.title}" to your Docket.`);
  }

  const scopedDocket = useMemo(() => {
    if (showAllDocket) return docket;
    return docket.filter(
      (d) =>
        d.week_start === shopFrom ||
        ((d.source === 'manual' || d.source === 'inventory') && !d.checked)
    );
  }, [docket, shopFrom, showAllDocket]);

  const visibleDocket = useMemo(
    () => scopedDocket.filter((d) => (hidePantry ? !d.is_pantry : true)),
    [scopedDocket, hidePantry]
  );

  const docketByAisle = useMemo(() => {
    const groups: Record<string, DocketItem[]> = {};
    for (const item of visibleDocket) {
      const key = item.aisle || 'Other';
      if (!groups[key]) groups[key] = [];
      groups[key].push(item);
    }
    return Object.entries(groups).sort(([a], [b]) => a.localeCompare(b));
  }, [visibleDocket]);

  function getDocketStockStatus(item: DocketItem): DocketStockStatus | null {
    if (item.name.trim().length < 2) return null;
    const hits = inventory.filter(
      (i) =>
        (i.status === 'stocked' || i.status === 'fresh' || i.status === 'use_soon') &&
        (i.quantity ?? 1) > 0 &&
        isSameIngredientName(i.name, item.name)
    );
    if (!hits.length) return null;

    const first = hits[0];
    const z =
      (first.zone_id ? activeZones.find((zn) => zn.id === first.zone_id) : undefined) ||
      activeZones.find((zn) => zn.kind === first.zone);
    const zoneName = z?.name || first.zone || 'Stock';
    const isUseSoon = hits.some((h) => h.status === 'use_soon');

    const needUnitInfo = parseUnitGroup(item.unit);
    const needQty = item.qty && item.qty > 0 ? item.qty : null;

    let comparableHaveBase = 0;
    let hasComparable = false;
    for (const h of hits) {
      const hUnit = parseUnitGroup(h.unit);
      if (hUnit.group === needUnitInfo.group) {
        comparableHaveBase += (h.quantity ?? 1) * hUnit.factor;
        hasComparable = true;
      }
    }

    if (needQty !== null && hasComparable) {
      const needBase = needQty * needUnitInfo.factor;
      const haveFmt = formatBaseQty(comparableHaveBase, needUnitInfo.group, needUnitInfo.label);
      if (comparableHaveBase >= needBase - 0.001) {
        return {
          status: 'covered',
          zoneName,
          badge: `IN ${zoneName} (${haveFmt.text})`,
          isUseSoon,
          buyQty: 0,
          buyUnit: null,
        };
      }
      const shortfallBase = needBase - comparableHaveBase;
      const buyFmt = formatBaseQty(shortfallBase, needUnitInfo.group, needUnitInfo.label);
      return {
        status: 'partial',
        zoneName,
        badge: `${haveFmt.text} IN ${zoneName} · BUY ${buyFmt.text}`,
        isUseSoon,
        buyQty: buyFmt.qty,
        buyUnit: buyFmt.unit,
      };
    }

    const firstUnit = parseUnitGroup(first.unit);
    const firstFmt = formatBaseQty((first.quantity ?? 1) * firstUnit.factor, firstUnit.group, firstUnit.label);
    return {
      status: 'unknown_unit',
      zoneName,
      badge: `IN ${zoneName} (${firstFmt.text})`,
      isUseSoon,
      buyQty: item.qty,
      buyUnit: item.unit,
    };
  }

  async function runEstimateDocket() {
    const unchecked = visibleDocket.filter((d) => !d.checked);
    if (!unchecked.length) {
      setStatusMsg('No unchecked items to estimate.');
      return;
    }

    let skippedCovered = 0;
    const toPrice: Array<{ docket_id: string; name: string; qty: number | null; unit: string | null; aisle: string }> = [];

    for (const item of unchecked) {
      const stock = getDocketStockStatus(item);
      if (stock?.status === 'covered') {
        skippedCovered += 1;
        continue;
      }
      toPrice.push({
        docket_id: item.id,
        name: item.name,
        qty: stock?.status === 'partial' ? stock.buyQty : item.qty,
        unit: stock?.status === 'partial' ? stock.buyUnit : item.unit,
        aisle: item.aisle || 'Other',
      });
    }

    if (!toPrice.length) {
      setDocketEstimate({
        total_low_gbp: 0,
        total_high_gbp: 0,
        summary: 'Everything on this list is already covered by your stocked Zones.',
        priced_count: 0,
        skipped_covered_count: skippedCovered,
        itemsById: {},
      });
      return;
    }

    setEstimatingDocket(true);
    setStatusMsg(null);
    try {
      const { data, error } = await supabase.functions.invoke('estimate-docket', {
        body: { items: toPrice },
      });
      if (error) throw error;

      const itemsById: Record<string, DocketEstimateItem> = {};
      for (const row of Array.isArray(data?.items) ? data.items : []) {
        if (row?.docket_id) {
          itemsById[String(row.docket_id)] = {
            docket_id: String(row.docket_id),
            name: String(row.name || ''),
            assumed_pack: String(row.assumed_pack || ''),
            est_gbp: Number(row.est_gbp) || 0,
          };
        }
      }

      setDocketEstimate({
        total_low_gbp: Number(data?.total_low_gbp) || 0,
        total_high_gbp: Number(data?.total_high_gbp) || 0,
        summary: String(data?.summary || 'Estimated at typical UK supermarket pack sizes.'),
        priced_count: toPrice.length,
        skipped_covered_count: skippedCovered,
        itemsById,
      });
    } catch (err: any) {
      setStatusMsg(err?.message || 'Estimate failed. Make sure estimate-docket Edge Function is deployed.');
    } finally {
      setEstimatingDocket(false);
    }
  }

  if (!authReady) return <div className="mono" style={{ padding: 24 }}>LOADING...</div>;
  if (!session) return <AuthGate />;

  if (!household) {
    return (
      <div style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', padding: 16 }}>
        <div className="nb-card" style={{ width: '100%', maxWidth: 440, padding: 24 }}>
          <div className="tape-tag" style={{ marginBottom: 10 }}>STEP 1 // HOUSEHOLD</div>
          <h2 style={{ margin: '0 0 8px' }}>Create Your Kitchen</h2>
          <p style={{ fontSize: 13, color: 'var(--muted)' }}>
            Signed in as <strong>{session.user.email}</strong>
          </p>
          <form onSubmit={createHousehold} style={{ display: 'flex', gap: 8, marginTop: 14 }}>
            <input
              className="nb-input"
              value={newHouseholdName}
              onChange={(e) => setNewHouseholdName(e.target.value)}
              placeholder="Our Kitchen"
            />
            <button className="nb-btn tape" type="submit" disabled={Boolean(busy)}>
              Create
            </button>
          </form>
        </div>
      </div>
    );
  }

  const currentWeekMonday = getMondayOfWeek(todayISO);
  const uncheckedCount = visibleDocket.filter((i) => !i.checked).length;
  const hiddenOldCount = docket.length - scopedDocket.length;
  const weekMealsCount = plan.filter((p) => upcomingDates.includes(p.plan_date)).length;
  const weekPreps = prepTasks.filter((t) => upcomingDates.includes(t.prep_date));
  const weekPrepsDone = weekPreps.filter((t) => t.completed).length;
  const tilts = ['-0.6deg', '0.5deg', '-0.3deg', '0.7deg'];

  return (
    <div className="app-shell">
      <header className="nb-card" style={{ padding: '12px 14px', marginBottom: 14, display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: 10, alignItems: 'center' }}>
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <h1 style={{ margin: 0, fontSize: 22, letterSpacing: '-0.02em' }}>THE PASS</h1>
            <span className="tape-tag">{household.name}</span>
          </div>
          <div className="mono" style={{ fontSize: 10, color: 'var(--muted)', marginTop: 2 }}>
            W{weekInfo.week} · {weekInfo.year} · ID: <span style={{ userSelect: 'all' }}>{household.id.slice(0, 8)}</span>
          </div>
        </div>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          <button className="nb-btn tape" onClick={runDraftMyWeek} disabled={Boolean(busy)}>
            ★ Draft W{weekInfo.week}
          </button>
          <button className="nb-btn" onClick={() => supabase.auth.signOut()}>
            Sign Out
          </button>
        </div>
      </header>

      {busy && (
        <div className="nb-card mono" style={{ padding: '8px 12px', marginBottom: 12, background: 'var(--tape-bg)', color: 'var(--tape)', fontSize: 11, fontWeight: 700 }}>
          {busy}
        </div>
      )}
      {statusMsg && (
        <div className="nb-card" style={{ padding: '8px 12px', marginBottom: 12, fontSize: 12, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
          <span>{statusMsg}</span>
          <button className="nb-btn" style={{ padding: '2px 7px' }} onClick={() => setStatusMsg(null)}>✕</button>
        </div>
      )}

      {/* Desktop Top Nav */}
      <nav className="desktop-nav">
        {(['archive', 'plan', 'docket', 'inventory', 'service'] as Tab[]).map((t) => (
          <button key={t} className={`nb-btn ${tab === t ? 'primary' : ''}`} onClick={() => setTab(t)}>
            {t === 'archive' && `Archive (${recipes.length})`}
            {t === 'plan' && `Plan (${weekMealsCount})`}
            {t === 'docket' && `Docket (${uncheckedCount})`}
            {t === 'inventory' && `Zones (${inventory.length})`}
            {t === 'service' && 'Service Mode'}
          </button>
        ))}
      </nav>

      {/* ARCHIVE */}
      {tab === 'archive' && (
        <section style={{ display: 'grid', gap: 14 }}>
          <form className="nb-card" style={{ padding: 12, display: 'flex', gap: 8, flexWrap: 'wrap' }} onSubmit={handleCaptureRecipe}>
            <input
              className="nb-input"
              style={{ flex: 1, minWidth: 180 }}
              value={captureInput}
              onChange={(e) => {
                const val = e.target.value;
                if ((val.includes('\n') || val.length > 140) && !/^https?:\/\//i.test(val.trim())) {
                  setLongText(val);
                  setCaptureInput('');
                  setWriteMode('ai');
                  setShowWriteModal(true);
                  return;
                }
                setCaptureInput(val);
              }}
              placeholder="Paste recipe URL..."
            />
            <button className="nb-btn primary" type="submit" disabled={Boolean(busy) || !captureInput.trim()}>
              + URL
            </button>
            <button
              type="button"
              className="nb-btn"
              disabled={Boolean(busy)}
              onClick={() => {
                if (captureInput.trim() && !/^https?:\/\//i.test(captureInput.trim())) {
                  setLongText(captureInput);
                  setCaptureInput('');
                }
                setShowWriteModal(true);
              }}
            >
              ✎ Write / Paste
            </button>
            <label
              className="nb-btn tape"
              style={{ cursor: busy ? 'not-allowed' : 'pointer', opacity: busy ? 0.6 : 1 }}
            >
              📷 Photo
              <input
                type="file"
                accept="image/*"
                capture="environment"
                style={{ display: 'none' }}
                disabled={Boolean(busy)}
                onChange={handleCapturePhoto}
              />
            </label>
            <button
              type="button"
              className="nb-btn"
              disabled={Boolean(busy)}
              onClick={() => setShowIdeasModal(true)}
            >
              ★ Ideas
            </button>
          </form>

          {recipes.length > 0 && (
            <input
              className="nb-input"
              value={archiveSearch}
              onChange={(e) => setArchiveSearch(e.target.value)}
              placeholder="Search recipes or ingredients..."
            />
          )}

          {filteredRecipes.length === 0 ? (
            <div className="nb-card" style={{ padding: 24, textAlign: 'center', fontSize: 13, color: 'var(--muted)' }}>
              {recipes.length === 0 ? 'No recipes yet. Snap a cookbook page or paste text above.' : 'No matching recipes.'}
            </div>
          ) : (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))', gap: 12 }}>
              {filteredRecipes.map((r, idx) => (
                <article key={r.id} className="nb-card" style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 10, transform: `rotate(${tilts[idx % tilts.length]})` }}>
                  <div
                    onClick={() => openRecipe(r)}
                    style={{ cursor: 'pointer', display: 'flex', flexDirection: 'column', gap: 8 }}
                  >
                    {r.sketch_url ? (
                      <img
                        src={r.sketch_url}
                        alt={r.title}
                        style={{ width: '100%', height: 155, objectFit: 'cover', border: '1px solid var(--ink)', borderRadius: 2 }}
                      />
                    ) : (
                      <div className="mono" style={{ height: 92, border: '1px dashed var(--rule)', background: '#F7F4ED', display: 'grid', placeItems: 'center', fontSize: 10, color: 'var(--muted)' }}>
                        NO SKETCH · TAP TO VIEW
                      </div>
                    )}
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8 }}>
                      <h3 style={{ margin: 0, fontSize: 16, lineHeight: 1.25 }}>{r.title}</h3>
                      <span className="tape-tag">{r.version}</span>
                    </div>
                    <div className="mono" style={{ fontSize: 10, color: 'var(--muted)' }}>
                      {r.active_mins}m active · {r.total_mins}m total · {r.base_portions}p · {(r.ingredients || []).length} ing
                    </div>
                  </div>

                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 'auto', paddingTop: 6, borderTop: '1px solid var(--rule)' }}>
                    <button className="nb-btn" onClick={() => openRecipe(r)}>View</button>
                    <button className="nb-btn" onClick={() => generateSketch(r)} disabled={Boolean(busy)}>
                      {r.sketch_url ? '↻ Sketch' : '✎ Sketch'}
                    </button>
                    <button
                      className="nb-btn primary"
                      style={{ marginLeft: 'auto' }}
                      onClick={() => openDishInService(r)}
                    >
                      Serve
                    </button>
                  </div>
                </article>
              ))}
            </div>
          )}
        </section>
      )}

      {/* PLAN + PREP TASKS */}
      {tab === 'plan' && (
        <section style={{ display: 'grid', gap: 12 }}>
          <div className="nb-card" style={{ padding: 12, display: 'flex', flexWrap: 'wrap', gap: 10, justifyContent: 'space-between', alignItems: 'center' }}>
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <strong className="mono" style={{ fontSize: 14 }}>W{weekInfo.week} · {weekInfo.year}</strong>
                <span className="tape-tag">
                  {formatDayWithYear(upcomingDates[0])} – {formatDayWithYear(upcomingDates[6])}
                </span>
              </div>
              <div className="mono" style={{ fontSize: 10, color: 'var(--muted)', marginTop: 2 }}>
                {weekMealsCount} meal(s) · {weekPreps.length} prep task(s){weekPreps.length > 0 ? ` (${weekPrepsDone} done)` : ''}
              </div>
            </div>

            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
              <button type="button" className="nb-btn" onClick={() => setWeekStartISO(addDaysISO(weekStartISO, -7))}>←</button>
              <button type="button" className={`nb-btn ${weekStartISO === currentWeekMonday ? 'primary' : ''}`} onClick={() => setWeekStartISO(currentWeekMonday)}>
                Today
              </button>
              <button type="button" className="nb-btn" onClick={() => setWeekStartISO(addDaysISO(weekStartISO, 7))}>→</button>
              <input
                type="date"
                className="nb-input"
                style={{ width: 138, padding: '5px 8px', fontSize: 12 }}
                value={weekStartISO}
                onChange={(e) => {
                  if (e.target.value) setWeekStartISO(getMondayOfWeek(e.target.value));
                }}
              />
              <button type="button" className={`nb-btn ${showStreamManager ? 'primary' : ''}`} onClick={() => setShowStreamManager((v) => !v)}>
                {showStreamManager ? 'Done Streams' : '⚙ Streams'}
              </button>
              <button
                type="button"
                className="nb-btn tape"
                onClick={() => {
                  setShopFrom(upcomingDates[0]);
                  setShopTo(upcomingDates[6]);
                  setTab('docket');
                }}
              >
                Shop W{weekInfo.week} →
              </button>
            </div>
          </div>

          {showStreamManager && (
            <div className="nb-card" style={{ padding: 12, display: 'grid', gap: 10 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <h3 style={{ margin: 0, fontSize: 14 }}>Editable Meal Streams</h3>
                <span className="mono" style={{ fontSize: 10, color: 'var(--muted)' }}>SET NAME &amp; DEFAULT PORTIONS</span>
              </div>

              {streamsTableMissing ? (
                <div style={{ fontSize: 12, color: 'var(--danger)', background: 'var(--danger-bg)', padding: 10 }}>
                  Run <code>supabase/migrations/20270101_v4_streams_prep_storage.sql</code> in Supabase SQL Editor to enable custom editable streams.
                </div>
              ) : (
                <>
                  <form onSubmit={addStream} style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                    <input
                      className="nb-input"
                      style={{ flex: 1, minWidth: 160 }}
                      value={newStreamName}
                      onChange={(e) => setNewStreamName(e.target.value)}
                      placeholder="New stream (e.g. Shared, Date Night, Kids, Batch)"
                    />
                    <label className="mono" style={{ fontSize: 10, display: 'flex', alignItems: 'center', gap: 4 }}>
                      PORTIONS
                      <input
                        className="nb-input mono"
                        type="number"
                        min={1}
                        max={20}
                        style={{ width: 58 }}
                        value={newStreamPortions}
                        onChange={(e) => setNewStreamPortions(e.target.value)}
                      />
                    </label>
                    <button className="nb-btn primary" type="submit">+ Add Stream</button>
                  </form>

                  <div style={{ display: 'grid', gap: 6 }}>
                    {streams.map((s, idx) => (
                      <div key={s.id} style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                        <input
                          className="nb-input"
                          style={{ flex: 1, minWidth: 130 }}
                          defaultValue={s.name}
                          onBlur={(e) => {
                            const val = e.target.value.trim();
                            if (val && val !== s.name) updateStream(s, { name: val });
                          }}
                        />
                        <label className="mono" style={{ fontSize: 10, display: 'flex', alignItems: 'center', gap: 4 }}>
                          p:
                          <input
                            className="nb-input mono"
                            type="number"
                            min={1}
                            max={20}
                            style={{ width: 52 }}
                            defaultValue={s.default_portions}
                            onBlur={(e) => {
                              const n = Math.max(1, Number(e.target.value) || 2);
                              if (n !== s.default_portions) updateStream(s, { default_portions: n });
                            }}
                          />
                        </label>
                        <button type="button" className="nb-btn" disabled={idx === 0 || s.archived} onClick={() => shiftStreamOrder(s, -1)}>↑</button>
                        <button type="button" className="nb-btn" disabled={idx === streams.filter((x) => !x.archived).length - 1 || s.archived} onClick={() => shiftStreamOrder(s, 1)}>↓</button>
                        <button type="button" className="nb-btn" onClick={() => updateStream(s, { archived: !s.archived })}>
                          {s.archived ? 'Restore' : 'Archive'}
                        </button>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </div>
          )}

          {calEvents.length > 0 && (
            <div className="nb-card" style={{ padding: 10 }}>
              <strong className="mono" style={{ fontSize: 10 }}>CALENDAR</strong>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 6 }}>
                {calEvents.map((ev, i) => (
                  <span
                    key={i}
                    className="mono"
                    style={{
                      fontSize: 10,
                      padding: '2px 7px',
                      border: '1px solid var(--ink)',
                      background: ev.impacts_dinner ? 'var(--danger)' : '#FAF8F4',
                      color: ev.impacts_dinner ? '#fff' : 'var(--ink)',
                    }}
                  >
                    {ev.date} {ev.start_time} · {ev.summary}
                  </span>
                ))}
              </div>
            </div>
          )}

          <div style={{ display: 'grid', gap: 10 }}>
            {upcomingDates.map((isoDate) => {
              const dayEntries = plan.filter((p) => p.plan_date === isoDate);
              const dayPreps = prepTasks.filter((t) => t.prep_date === isoDate);
              const dayEvents = calEvents.filter((ev) => ev.date === isoDate);
              const chosenStreamId = dayStreamChoice[isoDate] || activeStreams[0]?.id || 'shared';
              const isMealFormOpen = Boolean(openMealFormDays[isoDate]);
              const isPrepFormOpen = Boolean(openPrepFormDays[isoDate]);

              // Group meals by stream label and sort by custom stream sort_order
              const groupedMap = new Map<string, { label: string; order: number; entries: PlanEntry[] }>();
              for (const entry of dayEntries) {
                const label = resolveStreamLabel(entry.stream_id);
                const key = label.toLowerCase();
                const existing = groupedMap.get(key);
                if (existing) {
                  existing.entries.push(entry);
                } else {
                  groupedMap.set(key, {
                    label,
                    order: getStreamSortOrder(entry.stream_id),
                    entries: [entry],
                  });
                }
              }
              const groupedStreams = Array.from(groupedMap.values()).sort((a, b) =>
                a.order !== b.order ? a.order - b.order : a.label.localeCompare(b.label)
              );

              return (
                <div key={isoDate} className="nb-card" style={{ padding: 12, display: 'grid', gap: 10 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <strong style={{ fontSize: 15 }}>{formatDayLabel(isoDate)}</strong>
                      {isoDate === todayISO && <span className="tape-tag">TODAY</span>}
                      {dayPreps.length > 0 && (
                        <span className="tape-tag amber">
                          PREP {dayPreps.filter((t) => t.completed).length}/{dayPreps.length}
                        </span>
                      )}
                      {dayEvents.some((e) => e.impacts_dinner) && (
                        <span className="mono" style={{ fontSize: 10, padding: '2px 6px', background: 'var(--danger)', color: '#fff' }}>
                          DINNER IMPACT
                        </span>
                      )}
                    </div>
                    <div style={{ display: 'flex', gap: 5, alignItems: 'center', flexWrap: 'wrap' }}>
                      <button
                        type="button"
                        className={`nb-btn ${isMealFormOpen ? 'primary' : ''}`}
                        style={{ padding: '2px 8px', fontSize: 10 }}
                        onClick={() => setOpenMealFormDays((prev) => ({ ...prev, [isoDate]: !prev[isoDate] }))}
                      >
                        {isMealFormOpen ? 'Done' : '+ Meal'}
                      </button>
                      {!prepTableMissing && (
                        <button
                          type="button"
                          className={`nb-btn ${isPrepFormOpen ? 'primary' : ''}`}
                          style={{ padding: '2px 8px', fontSize: 10 }}
                          onClick={() => setOpenPrepFormDays((prev) => ({ ...prev, [isoDate]: !prev[isoDate] }))}
                        >
                          {isPrepFormOpen ? 'Done Prep' : '+ Prep'}
                        </button>
                      )}
                      {dayEntries.some((e) => Boolean(e.recipe_id) && !e.is_leftover_chain) && (
                        <button
                          type="button"
                          className="nb-btn tape"
                          style={{ padding: '2px 8px', fontSize: 10 }}
                          onClick={() => loadDayIntoService(isoDate)}
                        >
                          🔥 Serve Day
                        </button>
                      )}
                    </div>
                  </div>

                  {/* MEALS SECTION — GROUPED & ORDERED BY STREAM */}
                  <div style={{ display: 'grid', gap: 8 }}>
                    {groupedStreams.length === 0 ? (
                      <div style={{ fontSize: 12, color: 'var(--muted)' }}>No meals planned</div>
                    ) : (
                      groupedStreams.map((group) => {
                        const accent = getStreamAccentColor(group.label);
                        return (
                          <div
                            key={group.label}
                            style={{
                              borderLeft: `3px solid ${accent}`,
                              paddingLeft: 10,
                              display: 'grid',
                              gap: 4,
                            }}
                          >
                            <div
                              className="mono"
                              style={{
                                fontSize: 10,
                                fontWeight: 700,
                                letterSpacing: '0.06em',
                                color: accent,
                                textTransform: 'uppercase',
                              }}
                            >
                              {group.label}
                            </div>
                            {group.entries.map((p, idx) => {
                              const rec = recipes.find((r) => r.id === p.recipe_id);
                              return (
                                <div
                                  key={p.id}
                                  style={{
                                    display: 'flex',
                                    justifyContent: 'space-between',
                                    alignItems: 'center',
                                    flexWrap: 'wrap',
                                    gap: 8,
                                    paddingTop: idx > 0 ? 4 : 0,
                                    borderTop: idx > 0 ? '1px dotted var(--rule)' : 'none',
                                    fontSize: 13,
                                  }}
                                >
                                  <div
                                    style={{ cursor: rec ? 'pointer' : 'default', flex: 1, minWidth: 160 }}
                                    onClick={() => rec && openRecipe(rec)}
                                  >
                                    <strong>{rec?.title || p.off_menu_title || 'Meal'}</strong>
                                  </div>
                                  <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
                                    <button
                                      type="button"
                                      className="nb-btn"
                                      style={{ padding: '1px 5px', fontSize: 10 }}
                                      onClick={() => updatePlanEntry(p.id, { portions: Math.max(1, p.portions - 1) })}
                                    >
                                      −
                                    </button>
                                    <span className="mono" style={{ fontSize: 11, minWidth: 22, textAlign: 'center', color: 'var(--muted)' }}>
                                      {p.portions}p
                                    </span>
                                    <button
                                      type="button"
                                      className="nb-btn"
                                      style={{ padding: '1px 5px', fontSize: 10 }}
                                      onClick={() => updatePlanEntry(p.id, { portions: p.portions + 1 })}
                                    >
                                      +
                                    </button>
                                    <button
                                      type="button"
                                      className="nb-btn"
                                      style={{
                                        padding: '1px 6px',
                                        fontSize: 9,
                                        background: p.is_leftover_chain ? 'var(--amber-bg)' : 'transparent',
                                        color: p.is_leftover_chain ? 'var(--amber-ink)' : 'var(--muted)',
                                        borderColor: p.is_leftover_chain ? 'var(--amber-ink)' : 'var(--rule)',
                                      }}
                                      title="Leftovers skip shopping list ingredients"
                                      onClick={() => updatePlanEntry(p.id, { is_leftover_chain: !p.is_leftover_chain })}
                                    >
                                      {p.is_leftover_chain ? '✓ Leftover' : 'Leftover'}
                                    </button>
                                    <button
                                      type="button"
                                      className="nb-btn"
                                      style={{ padding: '1px 5px', fontSize: 10, color: 'var(--muted)', borderColor: 'var(--rule)' }}
                                      onClick={() => removePlanEntry(p.id)}
                                    >
                                      ✕
                                    </button>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        );
                      })
                    )}

                    {/* Collapsible Quick-add Meal */}
                    {isMealFormOpen && (
                      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', paddingTop: 6, borderTop: '1px dashed var(--rule)' }}>
                        <select
                          className="nb-input"
                          style={{ flex: '1 1 145px', padding: '5px 6px', fontSize: 12 }}
                          value={dayRecipeChoice[isoDate] || ''}
                          onChange={(e) => {
                            setDayRecipeChoice((prev) => ({ ...prev, [isoDate]: e.target.value }));
                            if (e.target.value) setOffMenuInputs((prev) => ({ ...prev, [isoDate]: '' }));
                          }}
                        >
                          <option value="">Pick a recipe...</option>
                          {recipes.map((r) => (
                            <option key={r.id} value={r.id}>{r.title}</option>
                          ))}
                        </select>
                        <input
                          className="nb-input"
                          style={{ flex: '1 1 135px', padding: '5px 8px', fontSize: 12 }}
                          value={offMenuInputs[isoDate] || ''}
                          onChange={(e) => {
                            setOffMenuInputs((prev) => ({ ...prev, [isoDate]: e.target.value }));
                            if (e.target.value) setDayRecipeChoice((prev) => ({ ...prev, [isoDate]: '' }));
                          }}
                          placeholder="...or off-menu"
                        />
                        <select
                          className="nb-input"
                          style={{ width: 135, padding: '5px 6px', fontSize: 12 }}
                          value={chosenStreamId}
                          onChange={(e) => setDayStreamChoice((prev) => ({ ...prev, [isoDate]: e.target.value }))}
                        >
                          {activeStreams.map((s) => (
                            <option key={s.id} value={s.id}>{s.name} ({s.default_portions}p)</option>
                          ))}
                        </select>
                        <button type="button" className="nb-btn primary" style={{ padding: '5px 10px' }} onClick={() => addDayPlanEntry(isoDate)}>
                          + Add
                        </button>
                      </div>
                    )}
                  </div>

                  {/* PREP TASKS SECTION — ONLY SHOWN WHEN TASKS EXIST OR + PREP IS OPEN */}
                  {(dayPreps.length > 0 || isPrepFormOpen) && (
                    <div className="prep-strip">
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <strong className="stamped" style={{ fontSize: 10, color: 'var(--amber-ink)' }}>PREP TASKS</strong>
                        {prepTableMissing && (
                          <span className="mono" style={{ fontSize: 10, color: 'var(--danger)' }}>Run v4 SQL migration</span>
                        )}
                      </div>

                      {dayPreps.length > 0 && (
                        <div style={{ display: 'grid', gap: 5 }}>
                          {dayPreps.map((task) => {
                            const linkedRec = task.recipe_id ? recipes.find((r) => r.id === task.recipe_id) : null;
                            return (
                              <div key={task.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, fontSize: 12 }}>
                                <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', flex: 1 }}>
                                  <input
                                    type="checkbox"
                                    checked={task.completed}
                                    onChange={() => togglePrepTask(task)}
                                    style={{ width: 16, height: 16 }}
                                  />
                                  <span className={task.completed ? 'checked-strike' : ''}>
                                    {task.target_time && <strong className="mono" style={{ fontSize: 11, marginRight: 6 }}>{task.target_time}</strong>}
                                    {task.title}
                                  </span>
                                </label>
                                <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
                                  {linkedRec && (
                                    <button type="button" className="nb-btn" style={{ padding: '1px 6px', fontSize: 10 }} onClick={() => openRecipe(linkedRec)}>
                                      Spec
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    className="nb-btn"
                                    style={{ padding: '1px 6px', fontSize: 10 }}
                                    title="Push to tomorrow"
                                    onClick={() => movePrepTaskDate(task, 1)}
                                  >
                                    +1d
                                  </button>
                                  <button type="button" className="nb-btn danger" style={{ padding: '1px 6px', fontSize: 10 }} onClick={() => deletePrepTask(task.id)}>
                                    ✕
                                  </button>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}

                      {/* Collapsible Quick-add Prep Task */}
                      {!prepTableMissing && isPrepFormOpen && (
                        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', paddingTop: dayPreps.length > 0 ? 6 : 0, borderTop: dayPreps.length > 0 ? '1px dashed var(--rule)' : 'none' }}>
                          <input
                            className="nb-input"
                            style={{ flex: '2 1 160px', padding: '4px 6px', fontSize: 12 }}
                            value={prepTitleInputs[isoDate] || ''}
                            onChange={(e) => setPrepTitleInputs((prev) => ({ ...prev, [isoDate]: e.target.value }))}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                addPrepTask(isoDate);
                              }
                            }}
                            placeholder="Add prep (e.g. Breakfast egg bites, Yogurt, Defrost ragù)"
                          />
                          <input
                            className="nb-input mono"
                            style={{ width: 78, padding: '4px 6px', fontSize: 11 }}
                            value={prepTimeInputs[isoDate] || ''}
                            onChange={(e) => setPrepTimeInputs((prev) => ({ ...prev, [isoDate]: e.target.value }))}
                            placeholder="AM / 10:00"
                          />
                          <select
                            className="nb-input"
                            style={{ flex: '1 1 115px', padding: '4px 6px', fontSize: 11 }}
                            value={prepRecipeInputs[isoDate] || ''}
                            onChange={(e) => setPrepRecipeInputs((prev) => ({ ...prev, [isoDate]: e.target.value }))}
                          >
                            <option value="">Link recipe (opt)</option>
                            {recipes.map((r) => (
                              <option key={r.id} value={r.id}>{r.title}</option>
                            ))}
                          </select>
                          <button type="button" className="nb-btn primary" style={{ padding: '4px 9px', fontSize: 10 }} onClick={() => addPrepTask(isoDate)}>
                            + Add
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* DOCKET / SHOPPING LIST */}
      {tab === 'docket' && (
        <section style={{ display: 'grid', gap: 12 }}>
          <div className="nb-card" style={{ padding: 12, display: 'grid', gap: 10 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
              <div>
                <strong className="stamped" style={{ fontSize: 11, color: 'var(--tape)' }}>SHOP WINDOW</strong>
                <div className="mono" style={{ fontSize: 11, color: 'var(--muted)', marginTop: 2 }}>
                  {mealsInShopWindow.length} recipe meal(s) planned · excludes leftovers
                </div>
              </div>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                <button type="button" className="nb-btn" onClick={() => { setShopFrom(upcomingDates[0]); setShopTo(upcomingDates[6]); }}>
                  W{weekInfo.week} (Mon–Sun)
                </button>
                <button type="button" className="nb-btn" onClick={() => { setShopFrom(todayISO); setShopTo(addDaysISO(todayISO, 2)); }}>
                  Next 3d
                </button>
                <button type="button" className="nb-btn" onClick={() => { setShopFrom(todayISO); setShopTo(addDaysISO(todayISO, 6)); }}>
                  Next 7d
                </button>
              </div>
            </div>

            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'end' }}>
              <label className="mono" style={{ fontSize: 10, fontWeight: 700, display: 'grid', gap: 2 }}>
                FROM
                <input
                  type="date"
                  className="nb-input mono"
                  style={{ width: 140, padding: '5px 6px', fontSize: 12 }}
                  value={shopFrom}
                  onChange={(e) => {
                    const next = e.target.value;
                    if (!next) return;
                    setShopFrom(next);
                    if (next > shopTo) setShopTo(next);
                  }}
                />
              </label>
              <label className="mono" style={{ fontSize: 10, fontWeight: 700, display: 'grid', gap: 2 }}>
                TO
                <input
                  type="date"
                  className="nb-input mono"
                  style={{ width: 140, padding: '5px 6px', fontSize: 12 }}
                  value={shopTo}
                  onChange={(e) => {
                    const next = e.target.value;
                    if (!next) return;
                    setShopTo(next);
                    if (next < shopFrom) setShopFrom(next);
                  }}
                />
              </label>
              <button type="button" className="nb-btn tape" style={{ marginLeft: 'auto' }} disabled={Boolean(busy)} onClick={syncDocketFromPlan}>
                ↻ Sync from Plan ({mealsInShopWindow.length})
              </button>
            </div>
          </div>

          <form className="nb-card" style={{ padding: 12, display: 'flex', gap: 8, flexWrap: 'wrap' }} onSubmit={addDocketItem}>
            <input className="nb-input" style={{ flex: 1, minWidth: 160 }} value={docketName} onChange={(e) => setDocketName(e.target.value)} placeholder="Add extra item to this shop..." />
            <select className="nb-input" style={{ width: 135 }} value={docketAisle} onChange={(e) => setDocketAisle(e.target.value)}>
              <option>Produce</option>
              <option>Meat &amp; Fish</option>
              <option>Dairy</option>
              <option>Bakery</option>
              <option>Pantry</option>
              <option>Spices</option>
              <option>Frozen</option>
              <option>Household</option>
            </select>
            <button className="nb-btn primary" type="submit">+ Add</button>
          </form>

          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
            <button type="button" className="nb-btn" onClick={() => setHidePantry((v) => !v)}>
              {hidePantry ? 'Show Pantry' : 'Hide Pantry'}
            </button>
            {hiddenOldCount > 0 && (
              <button type="button" className="nb-btn" onClick={() => setShowAllDocket((v) => !v)}>
                {showAllDocket ? 'Only This Shop' : `Show Older (${hiddenOldCount})`}
              </button>
            )}
            {scopedDocket.some((d) => d.checked) && (
              <>
                <button type="button" className="nb-btn tape" onClick={openPutAwayModal}>
                  📦 Put Away ({scopedDocket.filter((d) => d.checked).length})
                </button>
                <button type="button" className="nb-btn danger" onClick={clearCheckedDocket}>
                  Clear Ticked
                </button>
              </>
            )}
            {uncheckedCount > 0 && (
              <button
                type="button"
                className="nb-btn tape"
                disabled={estimatingDocket || Boolean(busy)}
                onClick={runEstimateDocket}
              >
                {estimatingDocket ? 'Estimating...' : '★ Estimate Shop'}
              </button>
            )}
            {scopedDocket.length > 0 && (
              <button type="button" className="nb-btn danger" style={{ marginLeft: 'auto' }} onClick={() => { setDocketEstimate(null); resetCurrentShopDocket(); }}>
                Reset Shop
              </button>
            )}
          </div>

          {docketEstimate && (
            <div className="nb-card" style={{ padding: 12, background: '#F7F4ED', display: 'grid', gap: 6 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <strong className="stamped" style={{ fontSize: 12, color: 'var(--tape)' }}>
                    EST. SHOP: £{docketEstimate.total_low_gbp.toFixed(2)} – £{docketEstimate.total_high_gbp.toFixed(2)}
                  </strong>
                  <span className="mono" style={{ fontSize: 10, color: 'var(--muted)' }}>
                    {docketEstimate.priced_count} priced{docketEstimate.skipped_covered_count > 0 ? ` · ${docketEstimate.skipped_covered_count} covered in Zones` : ''}
                  </span>
                </div>
                <button type="button" className="nb-btn" style={{ padding: '1px 6px', fontSize: 10 }} onClick={() => setDocketEstimate(null)}>✕</button>
              </div>
              <div style={{ fontSize: 12, color: 'var(--muted)' }}>{docketEstimate.summary}</div>
            </div>
          )}

          <div className="docket">
            <div style={{ textAlign: 'center', borderBottom: '1.5px dashed var(--ink)', paddingBottom: 8, marginBottom: 12 }}>
              <strong className="stamped" style={{ fontSize: 13 }}>
                SHOPPING DOCKET // {formatDayLabel(shopFrom)} – {formatDayLabel(shopTo)}
              </strong>
            </div>

            {docketByAisle.length === 0 ? (
              <div className="mono" style={{ textAlign: 'center', padding: 18, fontSize: 11, color: 'var(--muted)' }}>
                NO ITEMS FOR THIS SHOP WINDOW · TAP "SYNC FROM PLAN" ABOVE
              </div>
            ) : (
              <div style={{ display: 'grid', gap: 14 }}>
                {docketByAisle.map(([aisle, items]) => (
                  <div key={aisle}>
                    <div className="stamped" style={{ fontSize: 10, fontWeight: 700, color: 'var(--tape)', borderBottom: '1px solid var(--ink)', paddingBottom: 3, marginBottom: 6 }}>
                      {aisle} ({items.filter((i) => !i.checked).length})
                    </div>
                    {items.map((item) => {
                      const stockStatus = !item.checked ? getDocketStockStatus(item) : null;
                      const estRow = !item.checked ? docketEstimate?.itemsById?.[item.id] : undefined;
                      return (
                        <div key={item.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '7px 0', borderBottom: '1px dotted #c6c0b3', fontSize: 13, gap: 8 }}>
                          <label style={{ display: 'flex', gap: 10, alignItems: 'center', cursor: 'pointer', flex: 1 }}>
                            <input type="checkbox" checked={item.checked} onChange={() => toggleDocket(item)} style={{ width: 17, height: 17 }} />
                            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
                              <span className={item.checked ? 'checked-strike' : ''}>
                                {item.qty ? <span className="mono" style={{ fontSize: 12, fontWeight: 700 }}>{formatQty(item.qty)}{item.unit ? ` ${item.unit}` : ''} </span> : null}
                                {item.name}
                              </span>
                              {item.notes && (
                                <span className="mono" style={{ fontSize: 10, color: 'var(--muted)' }}>({item.notes})</span>
                              )}
                              {stockStatus && (
                                <span
                                  className={`tape-tag ${stockStatus.status === 'covered' ? '' : 'amber'}`}
                                  style={
                                    stockStatus.status === 'partial'
                                      ? { border: '1px solid var(--amber-ink)', fontWeight: 700 }
                                      : undefined
                                  }
                                >
                                  {stockStatus.badge}
                                </span>
                              )}
                              {estRow && estRow.est_gbp > 0 && (
                                <span className="mono" style={{ fontSize: 10, color: 'var(--tape)', fontWeight: 700 }}>
                                  ~£{estRow.est_gbp.toFixed(2)}{estRow.assumed_pack ? ` · ${estRow.assumed_pack}` : ''}
                                </span>
                              )}
                            </div>
                          </label>
                          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                            <a
                              className="mono"
                              href={`https://www.tesco.com/groceries/en-GB/search?query=${encodeURIComponent(item.name)}`}
                              target="_blank"
                              rel="noreferrer"
                              style={{ fontSize: 10, color: 'var(--ink)' }}
                            >
                              TESCO
                            </a>
                            <button type="button" className="nb-btn" style={{ padding: '1px 6px', fontSize: 10 }} onClick={() => deleteDocketItem(item.id)}>✕</button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
      )}

      {/* ZONES / STORAGE INVENTORY (POLISHED FOR CATALOGING) */}
      {tab === 'inventory' && (() => {
        const query = invSearch.trim().toLowerCase();
        const getZoneIdForItem = (i: InventoryItem) =>
          i.zone_id || activeZones.find((z) => z.kind === i.zone)?.id || '';

        const isExpiringSoon = (i: InventoryItem) => {
          if (!i.expiry_date) return false;
          return daysBetweenISO(todayISO, i.expiry_date) <= 3;
        };

        const filteredInventory = inventory.filter((i) => {
          const matchesSearch =
            !query ||
            i.name.toLowerCase().includes(query) ||
            (i.notes || '').toLowerCase().includes(query);
          const matchesZone = selectedZoneFilter === 'all' || getZoneIdForItem(i) === selectedZoneFilter;
          const matchesStatus =
            invStatusFilter === 'all' ||
            (invStatusFilter === 'attention' && (i.status === 'use_soon' || i.status === 'low' || isExpiringSoon(i))) ||
            (invStatusFilter === 'out' && (i.status === 'out' || (i.quantity ?? 0) === 0));
          return matchesSearch && matchesZone && matchesStatus;
        });

        const attentionItems = inventory.filter((i) => i.status === 'use_soon' || i.status === 'low' || isExpiringSoon(i));
        const zonesToShow = selectedZoneFilter === 'all' ? activeZones : activeZones.filter((z) => z.id === selectedZoneFilter);

        return (
          <section style={{ display: 'grid', gap: 12 }}>
            {/* Single-item add form with unit, expiry & notes */}
            <form className="nb-card" style={{ padding: 12, display: 'grid', gap: 8 }} onSubmit={addInventoryItem}>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <input
                  className="nb-input"
                  style={{ flex: '2 1 170px' }}
                  value={invName}
                  onChange={(e) => setInvName(e.target.value)}
                  placeholder="Item (e.g. Chopped Tomatoes, Miso Ragù)"
                />
                <select className="nb-input" style={{ flex: '1 1 130px' }} value={invZoneId} onChange={(e) => setInvZoneId(e.target.value)}>
                  {activeZones.map((z) => (
                    <option key={z.id} value={z.id}>{z.name}</option>
                  ))}
                </select>
                <input className="nb-input mono" style={{ width: 62 }} value={invQty} onChange={(e) => setInvQty(e.target.value)} placeholder="Qty" />
                <select className="nb-input" style={{ width: 92 }} value={invUnit} onChange={(e) => setInvUnit(e.target.value)}>
                  {COMMON_UNITS.map((u) => (
                    <option key={u} value={u}>{u}</option>
                  ))}
                </select>
              </div>

              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                <select className="nb-input" style={{ width: 112 }} value={invStatus} onChange={(e) => setInvStatus(e.target.value as any)}>
                  <option value="stocked">stocked</option>
                  <option value="fresh">fresh</option>
                  <option value="use_soon">use_soon</option>
                  <option value="low">low</option>
                  <option value="out">out</option>
                </select>
                <input
                  type="date"
                  className="nb-input mono"
                  style={{ width: 138, fontSize: 12 }}
                  value={invExpiry}
                  onChange={(e) => setInvExpiry(e.target.value)}
                  title="Optional expiry / use-by date"
                />
                <input
                  className="nb-input"
                  style={{ flex: '1 1 130px' }}
                  value={invNotes}
                  onChange={(e) => setInvNotes(e.target.value)}
                  placeholder="Note (e.g. Opened, Top shelf)"
                />
                <button className="nb-btn tape" type="submit">+ Stash</button>
                <label
                  className="nb-btn primary"
                  style={{ cursor: busy ? 'not-allowed' : 'pointer', opacity: busy ? 0.6 : 1 }}
                >
                  📷 Scan Shelf
                  <input
                    type="file"
                    accept="image/*"
                    capture="environment"
                    style={{ display: 'none' }}
                    disabled={Boolean(busy)}
                    onChange={handleScanInventoryPhoto}
                  />
                </label>
                <button type="button" className={`nb-btn ${showBulkCatalog ? 'primary' : ''}`} onClick={() => setShowBulkCatalog((v) => !v)}>
                  ⚡ Bulk Add
                </button>
                <button type="button" className="nb-btn tape" onClick={() => setShowIdeasModal(true)}>
                  ★ Ideas
                </button>
                <button type="button" className={`nb-btn ${showZoneManager ? 'primary' : ''}`} onClick={() => setShowZoneManager((v) => !v)}>
                  ⚙ Zones
                </button>
              </div>
            </form>

            {/* Bulk Catalog Drawer for rapid kitchen cataloging */}
            {showBulkCatalog && (
              <form className="nb-card" style={{ padding: 12, display: 'grid', gap: 8 }} onSubmit={handleBulkCatalog}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
                  <strong className="stamped" style={{ fontSize: 11, color: 'var(--tape)' }}>
                    BULK CATALOG → {activeZones.find((z) => z.id === invZoneId)?.name || 'Selected Zone'}
                  </strong>
                  <span className="mono" style={{ fontSize: 10, color: 'var(--muted)' }}>ONE PER LINE OR COMMA-SEPARATED</span>
                </div>
                <textarea
                  className="nb-input"
                  rows={4}
                  value={bulkText}
                  onChange={(e) => setBulkText(e.target.value)}
                  placeholder={"Chopped tomatoes x4\n500g Basmati rice\n2 jars Pesto\nChickpeas x3\nSoy sauce"}
                />
                <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
                  <button type="button" className="nb-btn" onClick={() => setShowBulkCatalog(false)}>Cancel</button>
                  <button type="submit" className="nb-btn tape" disabled={Boolean(busy)}>+ Add All to Zone</button>
                </div>
              </form>
            )}

            {showZoneManager && (
              <div className="nb-card" style={{ padding: 12, display: 'grid', gap: 10 }}>
                <h3 style={{ margin: 0, fontSize: 14 }}>Storage Zones</h3>
                <form onSubmit={addZone} style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <input className="nb-input" style={{ flex: 1, minWidth: 160 }} value={newZoneName} onChange={(e) => setNewZoneName(e.target.value)} placeholder="e.g. Garage Freezer, Spice Cupboard" />
                  <select className="nb-input" style={{ width: 125 }} value={newZoneKind} onChange={(e) => setNewZoneKind(e.target.value as ZoneKind)}>
                    <option value="fridge">Fridge</option>
                    <option value="freezer">Freezer</option>
                    <option value="cupboard">Cupboard</option>
                    <option value="pantry">Pantry</option>
                    <option value="other">Other</option>
                  </select>
                  <button className="nb-btn primary" type="submit">+ Add Zone</button>
                </form>

                <div style={{ display: 'grid', gap: 6 }}>
                  {zones.map((z, idx) => (
                    <div key={z.id} style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                      <input className="nb-input" style={{ flex: 1, minWidth: 140 }} defaultValue={z.name} onBlur={(e) => renameZone(z, e.target.value)} />
                      <span className="tape-tag">{z.kind}</span>
                      <button type="button" className="nb-btn" disabled={idx === 0 || z.archived} onClick={() => shiftZoneOrder(z, -1)}>↑</button>
                      <button type="button" className="nb-btn" disabled={idx === activeZones.length - 1 || z.archived} onClick={() => shiftZoneOrder(z, 1)}>↓</button>
                      <button type="button" className="nb-btn" onClick={() => toggleArchiveZone(z)}>
                        {z.archived ? 'Restore' : 'Archive'}
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {attentionItems.length > 0 && (
              <div className="nb-card" style={{ padding: 10, display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', background: 'var(--amber-bg)' }}>
                <strong className="mono" style={{ fontSize: 10 }}>ATTENTION ({attentionItems.length}):</strong>
                {attentionItems.slice(0, 8).map((i) => (
                  <button key={i.id} type="button" className="nb-btn" style={{ fontSize: 10, padding: '2px 7px' }} onClick={() => sendInventoryToDocket(i)}>
                    {i.name} → Docket
                  </button>
                ))}
              </div>
            )}

            {/* Zone & Status filter bar */}
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
              <button type="button" className={`nb-btn ${selectedZoneFilter === 'all' ? 'primary' : ''}`} onClick={() => selectZoneTab('all')}>
                All ({inventory.length})
              </button>
              {activeZones.map((z) => (
                <button key={z.id} type="button" className={`nb-btn ${selectedZoneFilter === z.id ? 'primary' : ''}`} onClick={() => selectZoneTab(z.id)}>
                  {z.name} ({inventory.filter((i) => getZoneIdForItem(i) === z.id).length})
                </button>
              ))}
            </div>

            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
              <button type="button" className={`nb-btn ${invStatusFilter === 'all' ? 'primary' : ''}`} onClick={() => setInvStatusFilter('all')}>All Status</button>
              <button type="button" className={`nb-btn ${invStatusFilter === 'attention' ? 'primary' : ''}`} onClick={() => setInvStatusFilter('attention')}>Use Soon / Low</button>
              <button type="button" className={`nb-btn ${invStatusFilter === 'out' ? 'primary' : ''}`} onClick={() => setInvStatusFilter('out')}>Out of Stock</button>
              <input className="nb-input" style={{ marginLeft: 'auto', minWidth: 160, flex: '1 1 160px', maxWidth: 260 }} value={invSearch} onChange={(e) => setInvSearch(e.target.value)} placeholder="Search items or notes..." />
            </div>

            <div style={{ display: 'grid', gap: 10 }}>
              {zonesToShow.map((zone) => {
                const items = filteredInventory.filter((i) => getZoneIdForItem(i) === zone.id);
                return (
                  <div key={zone.id} className="nb-card" style={{ padding: 12 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                      <h3 style={{ margin: 0, fontSize: 15 }}>{zone.name}</h3>
                      <span className="tape-tag">{items.length}</span>
                    </div>

                    {items.length === 0 ? (
                      <div style={{ fontSize: 12, color: 'var(--muted)' }}>Empty</div>
                    ) : (
                      <div style={{ display: 'grid', gap: 6 }}>
                        {items.map((item) => {
                          const isEditing = editingInvId === item.id;
                          const expDays = item.expiry_date ? daysBetweenISO(todayISO, item.expiry_date) : null;
                          return (
                            <div key={item.id} style={{ display: 'grid', gap: 6, padding: '7px 0', borderBottom: '1px solid var(--rule)', fontSize: 13 }}>
                              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', justifyContent: 'space-between' }}>
                                <div style={{ minWidth: 140, flex: 1, cursor: 'pointer' }} onClick={() => setEditingInvId(isEditing ? null : item.id)}>
                                  <strong>{item.name}</strong>
                                  {item.unit && <span className="mono" style={{ fontSize: 11, color: 'var(--muted)', marginLeft: 5 }}>({item.unit})</span>}
                                  {item.notes && <span style={{ fontSize: 11, color: 'var(--muted)', marginLeft: 6 }}>· {item.notes}</span>}
                                  {expDays !== null && (
                                    <span className={`tape-tag ${expDays < 0 ? 'danger' : expDays <= 3 ? 'amber' : ''}`} style={{ marginLeft: 6 }}>
                                      {expDays < 0 ? 'EXPIRED' : expDays === 0 ? 'EXP TODAY' : `EXP ${formatDayLabel(item.expiry_date!)}`}
                                    </span>
                                  )}
                                </div>
                                <div style={{ display: 'flex', gap: 4, alignItems: 'center', flexWrap: 'wrap' }}>
                                  <button type="button" className="nb-btn" style={{ padding: '2px 7px' }} onClick={() => updateInventoryQty(item, -1)}>−</button>
                                  <span className="mono" style={{ minWidth: 22, textAlign: 'center', fontSize: 12 }}>{item.quantity ?? 1}</span>
                                  <button type="button" className="nb-btn" style={{ padding: '2px 7px' }} onClick={() => updateInventoryQty(item, 1)}>+</button>
                                  <select className="nb-input" style={{ width: 92, padding: '2px 4px', fontSize: 11 }} value={item.status} onChange={(e) => updateInventoryItem(item, { status: e.target.value as InventoryItem['status'] })}>
                                    <option value="stocked">stocked</option>
                                    <option value="fresh">fresh</option>
                                    <option value="use_soon">use_soon</option>
                                    <option value="low">low</option>
                                    <option value="out">out</option>
                                  </select>
                                  <select className="nb-input" style={{ width: 112, padding: '2px 4px', fontSize: 11 }} value={getZoneIdForItem(item)} onChange={(e) => moveInventoryItem(item, e.target.value)}>
                                    {activeZones.map((z) => (
                                      <option key={z.id} value={z.id}>→ {z.name}</option>
                                    ))}
                                  </select>
                                  <button type="button" className="nb-btn" style={{ padding: '2px 7px', fontSize: 10 }} onClick={() => setEditingInvId(isEditing ? null : item.id)}>
                                    {isEditing ? 'Done' : 'Edit'}
                                  </button>
                                  <button type="button" className="nb-btn" style={{ padding: '2px 7px', fontSize: 10 }} onClick={() => sendInventoryToDocket(item)}>Docket</button>
                                  <button type="button" className="nb-btn danger" style={{ padding: '2px 7px', fontSize: 10 }} onClick={() => deleteInventoryItem(item)}>✕</button>
                                </div>
                              </div>

                              {isEditing && (
                                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', padding: '6px 8px', background: '#F7F4ED' }}>
                                  <input
                                    className="nb-input"
                                    style={{ flex: '2 1 140px', fontSize: 12 }}
                                    defaultValue={item.name}
                                    onBlur={(e) => e.target.value.trim() && updateInventoryItem(item, { name: e.target.value.trim() })}
                                    placeholder="Name"
                                  />
                                  <select
                                    className="nb-input"
                                    style={{ width: 90, fontSize: 12 }}
                                    defaultValue={item.unit || 'item'}
                                    onChange={(e) => updateInventoryItem(item, { unit: e.target.value })}
                                  >
                                    {COMMON_UNITS.map((u) => (
                                      <option key={u} value={u}>{u}</option>
                                    ))}
                                  </select>
                                  <input
                                    type="date"
                                    className="nb-input mono"
                                    style={{ width: 136, fontSize: 12 }}
                                    defaultValue={item.expiry_date || ''}
                                    onChange={(e) => updateInventoryItem(item, { expiry_date: e.target.value || null })}
                                  />
                                  <input
                                    className="nb-input"
                                    style={{ flex: '1 1 130px', fontSize: 12 }}
                                    defaultValue={item.notes || ''}
                                    onBlur={(e) => updateInventoryItem(item, { notes: e.target.value.trim() || null })}
                                    placeholder="Notes (opened, shelf...)"
                                  />
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        );
      })()}

      {/* SERVICE MODE (MULTI-DISH EXPEDITER) */}
      {tab === 'service' && (
        <section className="nb-card dot-grid" style={{ padding: 14, display: 'grid', gap: 14 }}>
          {/* Service Ticket Header */}
          <div className="nb-card" style={{ padding: 12, display: 'grid', gap: 10 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
              <div>
                <strong className="stamped" style={{ fontSize: 11, color: 'var(--tape)' }}>
                  SERVICE TICKET ({effectiveTicket.length} DISH{effectiveTicket.length === 1 ? '' : 'ES'})
                </strong>
                <div className="mono" style={{ fontSize: 10, color: 'var(--muted)', marginTop: 2 }}>
                  COMBINE MAINS, SIDES OR KIDS &amp; ADULTS ON ONE FIRING BOARD
                </div>
              </div>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                <button type="button" className="nb-btn" onClick={() => loadDayIntoService(todayISO)}>
                  Load Today&apos;s Plan
                </button>
                {serviceTicket.length > 0 && (
                  <button
                    type="button"
                    className="nb-btn danger"
                    onClick={() => {
                      setServiceTicket([]);
                      setExpeditedPlan(null);
                      setDoneSteps({});
                    }}
                  >
                    Clear
                  </button>
                )}
                <button
                  type="button"
                  className={`nb-btn ${serviceTimingMode === 'start_now' ? 'tape' : ''}`}
                  onClick={startCookingNow}
                >
                  ▶ Start Now
                </button>
                {serviceTimingMode === 'start_now' ? (
                  <>
                    <label className="mono" style={{ fontSize: 10, fontWeight: 700, display: 'flex', alignItems: 'center', gap: 4 }}>
                      START:
                      <input
                        className="nb-input mono"
                        type="time"
                        style={{ width: 88, padding: '3px 4px', fontSize: 12 }}
                        value={startTime}
                        onChange={(e) => applyStartTime(e.target.value)}
                      />
                    </label>
                    <span className="tape-tag">EST. SERVE {serveTime}</span>
                  </>
                ) : (
                  <label className="mono" style={{ fontSize: 10, fontWeight: 700, display: 'flex', alignItems: 'center', gap: 4 }}>
                    ALL SERVE:
                    <input
                      className="nb-input mono"
                      type="time"
                      style={{ width: 92, padding: '3px 4px', fontSize: 12 }}
                      value={serveTime}
                      onChange={(e) => applyMasterServeTime(e.target.value)}
                    />
                  </label>
                )}
              </div>
            </div>

            {/* Active Dishes on Ticket */}
            {effectiveTicket.length > 0 && (
              <div style={{ display: 'grid', gap: 6 }}>
                {effectiveTicket.map((dish) => {
                  const rec = recipes.find((r) => r.id === dish.recipeId);
                  if (!rec) return null;
                  const isManaged = serviceTicket.some((d) => d.ticketId === dish.ticketId);
                  return (
                    <div
                      key={dish.ticketId}
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        flexWrap: 'wrap',
                        gap: 8,
                        paddingBottom: 6,
                        borderBottom: '1px solid var(--rule)',
                        fontSize: 13,
                      }}
                    >
                      <div style={{ flex: '1 1 160px', cursor: 'pointer' }} onClick={() => openRecipe(rec)}>
                        {dish.streamLabel && <span className="tape-tag" style={{ marginRight: 6 }}>{dish.streamLabel}</span>}
                        <strong>{rec.title}</strong>{' '}
                        <span className="mono" style={{ fontSize: 10, color: 'var(--muted)' }}>({rec.version})</span>
                      </div>

                      <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                        <label className="mono" style={{ fontSize: 10, display: 'flex', alignItems: 'center', gap: 3 }}>
                          SERVE
                          <input
                            type="time"
                            className="nb-input mono"
                            style={{ width: 88, padding: '2px 4px', fontSize: 11 }}
                            value={dish.serveTime}
                            onChange={(e) => {
                              if (isManaged) {
                                updateTicketDish(dish.ticketId, { serveTime: e.target.value });
                              } else {
                                setServiceTicket([{ ...dish, serveTime: e.target.value }]);
                                setExpeditedPlan(null);
                              }
                            }}
                          />
                        </label>
                        <button
                          type="button"
                          className="nb-btn"
                          style={{ padding: '1px 6px', fontSize: 10 }}
                          onClick={() => {
                            const nextP = Math.max(1, dish.portions - 1);
                            if (isManaged) updateTicketDish(dish.ticketId, { portions: nextP });
                            else setServiceTicket([{ ...dish, portions: nextP }]);
                          }}
                        >
                          −
                        </button>
                        <span className="mono" style={{ fontSize: 11, minWidth: 22, textAlign: 'center' }}>{dish.portions}p</span>
                        <button
                          type="button"
                          className="nb-btn"
                          style={{ padding: '1px 6px', fontSize: 10 }}
                          onClick={() => {
                            const nextP = dish.portions + 1;
                            if (isManaged) updateTicketDish(dish.ticketId, { portions: nextP });
                            else setServiceTicket([{ ...dish, portions: nextP }]);
                          }}
                        >
                          +
                        </button>
                        {isManaged && (
                          <button
                            type="button"
                            className="nb-btn danger"
                            style={{ padding: '2px 6px', fontSize: 10 }}
                            onClick={() => removeTicketDish(dish.ticketId)}
                          >
                            ✕
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {/* Add Another Dish / Side */}
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
              <select
                className="nb-input"
                style={{ flex: '1 1 180px', padding: '5px 6px', fontSize: 12 }}
                value={addDishRecipeId}
                onChange={(e) => setAddDishRecipeId(e.target.value)}
              >
                <option value="">+ Add side dish or second meal...</option>
                {recipes.map((r) => (
                  <option key={r.id} value={r.id}>{r.title} ({r.version})</option>
                ))}
              </select>
              <button
                type="button"
                className="nb-btn primary"
                disabled={!addDishRecipeId}
                onClick={() => {
                  if (serviceTicket.length === 0 && effectiveTicket.length > 0) {
                    const rec = recipes.find((r) => r.id === addDishRecipeId);
                    if (rec) {
                      setServiceTicket([
                        ...effectiveTicket,
                        { ticketId: `${rec.id}-${Date.now()}`, recipeId: rec.id, serveTime, portions: rec.base_portions || 2 },
                      ]);
                      setAddDishRecipeId('');
                      setExpeditedPlan(null);
                    }
                  } else {
                    addDishToTicket(addDishRecipeId);
                  }
                }}
              >
                + Add Dish
              </button>
            </div>

            {/* Kitchen Kit + AI Expediter Bar */}
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', paddingTop: 8, borderTop: '1px dashed var(--rule)' }}>
              <span className="mono" style={{ fontSize: 10, color: 'var(--muted)', fontWeight: 700 }}>KIT:</span>
              <button type="button" className="nb-btn" style={{ padding: '3px 7px', fontSize: 10 }} onClick={() => setKitOvens((o) => (o === 1 ? 2 : 1))}>
                {kitOvens} Oven{kitOvens > 1 ? 's' : ''}
              </button>
              <button type="button" className="nb-btn" style={{ padding: '3px 7px', fontSize: 10 }} onClick={() => setKitHobs((h) => (h === 4 ? 2 : h === 2 ? 5 : 4))}>
                {kitHobs} Hobs
              </button>
              <button type="button" className={`nb-btn ${kitAirFryer ? 'primary' : ''}`} style={{ padding: '3px 7px', fontSize: 10 }} onClick={() => setKitAirFryer((v) => !v)}>
                Air Fryer
              </button>
              <button type="button" className={`nb-btn ${kitBbq ? 'primary' : ''}`} style={{ padding: '3px 7px', fontSize: 10 }} onClick={() => setKitBbq((v) => !v)}>
                BBQ / Grill
              </button>
              <button type="button" className={`nb-btn ${kitSousVide ? 'primary' : ''}`} style={{ padding: '3px 7px', fontSize: 10 }} onClick={() => setKitSousVide((v) => !v)}>
                Sous-Vide
              </button>

              <div style={{ marginLeft: 'auto', display: 'flex', gap: 6 }}>
                {expeditedPlan && (
                  <button type="button" className="nb-btn" style={{ padding: '4px 8px', fontSize: 10 }} onClick={() => setExpeditedPlan(null)}>
                    Reset
                  </button>
                )}
                <button
                  type="button"
                  className="nb-btn tape"
                  disabled={Boolean(busy) || effectiveTicket.length === 0}
                  onClick={runOptimizeService}
                >
                  ★ Optimize Service
                </button>
              </div>
            </div>
          </div>

          {/* AI Expediter Conflict & Compromise Callouts */}
          {expeditedPlan && (
            <div className="nb-card" style={{ padding: 12, background: 'var(--amber-bg)', display: 'grid', gap: 8 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                <strong className="stamped" style={{ fontSize: 11, color: 'var(--amber-ink)' }}>
                  ★ AI EXPEDITER BRIEF
                </strong>
                <span className="tape-tag amber">OPTIMIZED SCHEDULE</span>
              </div>
              <div style={{ fontSize: 13 }}>{expeditedPlan.summary}</div>
              {expeditedPlan.compromises.length > 0 && (
                <div style={{ display: 'grid', gap: 6, marginTop: 2 }}>
                  {expeditedPlan.compromises.map((c, idx) => (
                    <div key={idx} style={{ background: '#FFFDF8', borderLeft: '3px solid var(--amber-ink)', padding: '6px 9px', fontSize: 12 }}>
                      <strong className="mono" style={{ fontSize: 11 }}>{c.title}:</strong> {c.detail}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Unified Mise en Place */}
          {effectiveTicket.length > 0 && (
            <div className="nb-card" style={{ padding: 12, display: 'grid', gap: 10 }}>
              <strong className="stamped" style={{ fontSize: 10, color: 'var(--tape)' }}>
                MISE EN PLACE {effectiveTicket.length > 1 ? `(${effectiveTicket.length} DISHES)` : ''}
              </strong>
              {effectiveTicket.map((dish) => {
                const rec = recipes.find((r) => r.id === dish.recipeId);
                if (!rec || !(rec.ingredients || []).length) return null;
                const scale = dish.portions / (rec.base_portions || 2);
                return (
                  <div key={dish.ticketId} style={{ display: 'grid', gap: 4 }}>
                    {effectiveTicket.length > 1 && (
                      <div className="mono" style={{ fontSize: 10, fontWeight: 700, color: 'var(--muted)', borderBottom: '1px dotted var(--rule)', paddingBottom: 2 }}>
                        {rec.title.toUpperCase()} · {dish.portions}P (SERVE {dish.serveTime})
                      </div>
                    )}
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(190px, 1fr))', gap: 4, fontSize: 12 }}>
                      {rec.ingredients.map((ing, i) => (
                        <div key={i}>
                          <span className="mono" style={{ fontWeight: 700 }}>{formatQty(ing.qty * scale)} {ing.unit}</span> {ing.name}
                          {ing.prep ? <span style={{ color: 'var(--muted)' }}> ({ing.prep})</span> : ''}
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Interleaved / Expedited Firing Timeline */}
          {displaySteps.length > 0 ? (
            <div style={{ display: 'grid', gap: 8 }}>
              {displaySteps.map((s) => {
                const isDone = Boolean(doneSteps[s.key]);
                return (
                  <label
                    key={s.key}
                    className="nb-card"
                    style={{
                      padding: 12,
                      display: 'flex',
                      gap: 10,
                      alignItems: 'flex-start',
                      cursor: 'pointer',
                      opacity: isDone ? 0.55 : 1,
                      background: s.isCompromise ? '#FFFBF0' : undefined,
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={isDone}
                      onChange={() => setDoneSteps((prev) => ({ ...prev, [s.key]: !isDone }))}
                      style={{ marginTop: 3, width: 17, height: 17 }}
                    />
                    <div style={{ display: 'grid', gap: 3, flex: 1 }}>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
                        <strong className="mono" style={{ fontSize: 11, color: 'var(--tape)' }}>
                          {s.clock_start}{s.clock_end ? `–${s.clock_end}` : ''} ({s.duration_mins}m)
                        </strong>
                        {(effectiveTicket.length > 1 || expeditedPlan) && (
                          <span className="tape-tag">{s.dishTitle}</span>
                        )}
                        {s.streamLabel && <span className="tape-tag amber">{s.streamLabel}</span>}
                        {s.equipment && (
                          <span className="mono" style={{ fontSize: 10, color: 'var(--muted)' }}>[{s.equipment}]</span>
                        )}
                      </div>
                      <span className={isDone ? 'checked-strike' : ''} style={{ fontSize: 13 }}>{s.text}</span>
                    </div>
                  </label>
                );
              })}
            </div>
          ) : (
            <p style={{ fontSize: 12, color: 'var(--muted)', margin: 0 }}>
              Add a dish above or tap &quot;Load Today&apos;s Plan&quot; to build your firing schedule.
            </p>
          )}

          {/* Cook's Log Bar (with Dish Selector when multiple dishes active) */}
          <form onSubmit={logCookSession} style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {ticketRecipeIds.length > 1 && (
              <select
                className="nb-input"
                style={{ width: 185, fontSize: 12 }}
                value={selectedRecipeId || ticketRecipeIds[0]}
                onChange={(e) => setSelectedRecipeId(e.target.value)}
              >
                {ticketRecipeIds.map((rid) => {
                  const r = recipes.find((x) => x.id === rid);
                  return r ? <option key={rid} value={rid}>{r.title}</option> : null;
                })}
              </select>
            )}
            <input
              className="nb-input"
              style={{ flex: 1, minWidth: 200 }}
              value={cookNote}
              onChange={(e) => setCookNote(e.target.value)}
              placeholder="Cook's Log note (e.g. cut salt 20%, 2 mins less)..."
            />
            <button className="nb-btn primary" type="submit">Log Cook</button>
          </form>

          {activeRecipeLogs.length > 0 && (
            <div className="nb-card" style={{ padding: 12, display: 'grid', gap: 6 }}>
              <strong className="stamped" style={{ fontSize: 10, color: 'var(--muted)' }}>
                PREVIOUS COOK NOTES {activeRecipe ? `· ${activeRecipe.title.toUpperCase()}` : ''}
              </strong>
              {activeRecipeLogs.map((l) => (
                <div key={l.id} style={{ fontSize: 12, borderBottom: '1px solid var(--rule)', paddingBottom: 4 }}>
                  <span className="mono" style={{ fontSize: 10, color: 'var(--muted)' }}>
                    {new Date(l.created_at).toLocaleDateString('en-GB')} · {l.recipe_version || 'v1.0'}
                  </span>
                  <div>{l.notes}</div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* RECIPE VIEWER MODAL */}
      {viewingRecipe && (() => {
        const scale = viewPortions / (viewingRecipe.base_portions || 2);
        return (
          <div
            onClick={() => setViewingRecipe(null)}
            style={{
              position: 'fixed',
              inset: 0,
              background: 'rgba(26, 26, 24, 0.65)',
              display: 'grid',
              placeItems: 'center',
              padding: 14,
              zIndex: 100,
            }}
          >
            <div
              className="nb-card"
              onClick={(e) => e.stopPropagation()}
              style={{ width: '100%', maxWidth: 620, maxHeight: '90vh', overflowY: 'auto', padding: 16, display: 'grid', gap: 14 }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10 }}>
                <div>
                  <h2 style={{ margin: 0, fontSize: 20, lineHeight: 1.2 }}>{viewingRecipe.title}</h2>
                  <div className="mono" style={{ fontSize: 11, color: 'var(--muted)', marginTop: 4 }}>
                    {viewingRecipe.active_mins}m active · {viewingRecipe.total_mins}m total · {viewingRecipe.version}
                  </div>
                </div>
                <button className="nb-btn" onClick={() => setViewingRecipe(null)}>✕</button>
              </div>

              {viewingRecipe.sketch_url && (
                <img
                  src={viewingRecipe.sketch_url}
                  alt={viewingRecipe.title}
                  style={{ width: '100%', maxHeight: 220, objectFit: 'cover', border: '1px solid var(--ink)' }}
                />
              )}

              {viewingRecipe.description && (
                <p style={{ margin: 0, fontSize: 13 }}>{viewingRecipe.description}</p>
              )}

              <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 10px', background: '#F7F4ED', border: '1px solid var(--rule)' }}>
                <span className="mono" style={{ fontSize: 11, fontWeight: 700 }}>PORTIONS:</span>
                <button className="nb-btn" style={{ padding: '2px 8px' }} onClick={() => setViewPortions((p) => Math.max(1, p - 1))}>−</button>
                <strong className="mono" style={{ minWidth: 24, textAlign: 'center' }}>{viewPortions}</strong>
                <button className="nb-btn" style={{ padding: '2px 8px' }} onClick={() => setViewPortions((p) => p + 1)}>+</button>
                <span className="mono" style={{ fontSize: 10, color: 'var(--muted)', marginLeft: 'auto' }}>
                  BASE {viewingRecipe.base_portions}p
                </span>
              </div>

              <div>
                <strong className="stamped" style={{ fontSize: 11, color: 'var(--tape)' }}>INGREDIENTS</strong>
                <ul style={{ margin: '6px 0 0', paddingLeft: 18, fontSize: 13, display: 'grid', gap: 4 }}>
                  {(viewingRecipe.ingredients || []).map((ing, i) => (
                    <li key={i}>
                      <span className="mono" style={{ fontWeight: 700 }}>{formatQty(ing.qty * scale)} {ing.unit}</span> {ing.name}
                      {ing.prep ? <span style={{ color: 'var(--muted)' }}> ({ing.prep})</span> : ''}
                    </li>
                  ))}
                </ul>
              </div>

              <div>
                <strong className="stamped" style={{ fontSize: 11, color: 'var(--tape)' }}>METHOD</strong>
                <ol style={{ margin: '6px 0 0', paddingLeft: 18, fontSize: 13, display: 'grid', gap: 6 }}>
                  {(viewingRecipe.steps || []).map((s) => (
                    <li key={s.step_num}>
                      {s.text} <span className="mono" style={{ fontSize: 11, color: 'var(--muted)' }}>({s.duration_mins}m)</span>
                    </li>
                  ))}
                </ol>
              </div>

              {/* Revision History & Recent Cook Notes */}
              <div style={{ borderTop: '1px dashed var(--rule)', paddingTop: 10, display: 'grid', gap: 8 }}>
                <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="nb-btn"
                    style={{ fontSize: 10, padding: '3px 8px' }}
                    onClick={() => setShowHistory((v) => !v)}
                  >
                    {showHistory ? '▾ Hide History' : `▸ Revision History (${recipeVersions.length})`}
                  </button>
                  <button
                    type="button"
                    className="nb-btn"
                    style={{ fontSize: 10, padding: '3px 8px' }}
                    onClick={() => startEditRecipe(viewingRecipe)}
                  >
                    ✎ Edit / Bump Version
                  </button>
                </div>

                {showHistory && (
                  <div style={{ background: '#F7F4ED', padding: 10, display: 'grid', gap: 6 }}>
                    {versionsTableMissing ? (
                      <div className="mono" style={{ fontSize: 10, color: 'var(--danger)' }}>
                        Run supabase/migrations/20270101_v6_recipe_versions.sql in Supabase SQL Editor to enable version snapshots.
                      </div>
                    ) : recipeVersions.length === 0 ? (
                      <div className="mono" style={{ fontSize: 10, color: 'var(--muted)' }}>
                        No previous versions saved yet. Tap "Edit / Bump Version" to create a revision.
                      </div>
                    ) : (
                      recipeVersions.map((ver) => (
                        <div key={ver.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, borderBottom: '1px solid var(--rule)', paddingBottom: 5, fontSize: 12 }}>
                          <div>
                            <span className="tape-tag">{ver.version}</span>{' '}
                            <span className="mono" style={{ fontSize: 10, color: 'var(--muted)' }}>
                              {new Date(ver.created_at).toLocaleDateString('en-GB')}
                            </span>
                            {ver.change_note && <div style={{ fontSize: 11, marginTop: 2 }}>{ver.change_note}</div>}
                          </div>
                          <button type="button" className="nb-btn" style={{ padding: '2px 7px', fontSize: 10 }} onClick={() => restoreRecipeVersion(ver)}>
                            Restore
                          </button>
                        </div>
                      ))
                    )}
                  </div>
                )}
              </div>

              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', paddingTop: 10, borderTop: '1px solid var(--rule)', alignItems: 'center' }}>
                <input
                  type="date"
                  className="nb-input"
                  style={{ width: 145, padding: '6px 8px', fontSize: 12 }}
                  value={viewPlanDate}
                  onChange={(e) => setViewPlanDate(e.target.value)}
                />
                {activeStreams.map((s) => (
                  <button
                    key={s.id}
                    className="nb-btn"
                    onClick={() => addToPlan(viewingRecipe, s, viewPlanDate, viewPortions)}
                  >
                    + {s.name}
                  </button>
                ))}
                <button
                  className="nb-btn primary"
                  onClick={() => {
                    const rec = viewingRecipe;
                    const p = viewPortions;
                    setViewingRecipe(null);
                    openDishInService(rec, p);
                  }}
                >
                  Serve
                </button>
                <button
                  className="nb-btn danger"
                  style={{ marginLeft: 'auto' }}
                  onClick={() => deleteRecipe(viewingRecipe.id)}
                >
                  Delete
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* EDIT / VERSION RECIPE MODAL */}
      {editingRecipe && (() => {
        const recentLogs = cookLogs.filter((l) => l.recipe_id === editingRecipe.id).slice(0, 3);
        const nextMinor = bumpVersion(editingRecipe.version, 'minor');
        const nextMajor = bumpVersion(editingRecipe.version, 'major');
        return (
          <div
            onClick={() => setEditingRecipe(null)}
            style={{
              position: 'fixed',
              inset: 0,
              background: 'rgba(26, 26, 24, 0.72)',
              display: 'grid',
              placeItems: 'center',
              padding: 14,
              zIndex: 120,
            }}
          >
            <div
              className="nb-card"
              onClick={(e) => e.stopPropagation()}
              style={{ width: '100%', maxWidth: 660, maxHeight: '92vh', overflowY: 'auto', padding: 16, display: 'grid', gap: 12 }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                <div>
                  <h2 style={{ margin: 0, fontSize: 18 }}>Edit Spec · {editingRecipe.version}</h2>
                  <div className="mono" style={{ fontSize: 10, color: 'var(--muted)' }}>
                    TWEAK INGREDIENTS, TIMINGS &amp; BUMP VERSION
                  </div>
                </div>
                <button type="button" className="nb-btn" onClick={() => setEditingRecipe(null)}>✕</button>
              </div>

              {recentLogs.length > 0 && (
                <div style={{ background: 'var(--amber-bg)', padding: 10, display: 'grid', gap: 4 }}>
                  <strong className="stamped" style={{ fontSize: 10, color: 'var(--amber-ink)' }}>RECENT COOK&apos;S LOG NOTES</strong>
                  {recentLogs.map((l) => (
                    <div key={l.id} style={{ fontSize: 12 }}>
                      <span className="mono" style={{ fontSize: 10, color: 'var(--muted)' }}>
                        {new Date(l.created_at).toLocaleDateString('en-GB')} ({l.recipe_version || 'v1.0'}):
                      </span>{' '}
                      {l.notes}
                    </div>
                  ))}
                </div>
              )}

              <form onSubmit={handleSaveEditedRecipe} style={{ display: 'grid', gap: 10 }}>
                <input
                  className="nb-input"
                  style={{ fontSize: 15, fontWeight: 600 }}
                  required
                  value={editTitle}
                  onChange={(e) => setEditTitle(e.target.value)}
                  placeholder="Recipe title"
                />
                <input
                  className="nb-input"
                  value={editDesc}
                  onChange={(e) => setEditDesc(e.target.value)}
                  placeholder="Short description"
                />
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <label className="mono" style={{ fontSize: 10, display: 'grid', gap: 2, flex: 1, minWidth: 85 }}>
                    PORTIONS
                    <input className="nb-input mono" type="number" min={1} value={editPortions} onChange={(e) => setEditPortions(e.target.value)} />
                  </label>
                  <label className="mono" style={{ fontSize: 10, display: 'grid', gap: 2, flex: 1, minWidth: 85 }}>
                    ACTIVE (MINS)
                    <input className="nb-input mono" type="number" min={1} value={editActiveMins} onChange={(e) => setEditActiveMins(e.target.value)} />
                  </label>
                  <label className="mono" style={{ fontSize: 10, display: 'grid', gap: 2, flex: 1, minWidth: 85 }}>
                    TOTAL (MINS)
                    <input className="nb-input mono" type="number" min={1} value={editTotalMins} onChange={(e) => setEditTotalMins(e.target.value)} />
                  </label>
                </div>

                <label className="mono" style={{ fontSize: 10, display: 'grid', gap: 4 }}>
                  INGREDIENTS (ONE PER LINE — QTY UNIT NAME, PREP)
                  <textarea
                    className="nb-textarea"
                    rows={6}
                    value={editIngredientsText}
                    onChange={(e) => setEditIngredientsText(e.target.value)}
                  />
                </label>

                <label className="mono" style={{ fontSize: 10, display: 'grid', gap: 4 }}>
                  METHOD (ONE STEP PER LINE — ADD (10m) FOR TIMINGS)
                  <textarea
                    className="nb-textarea"
                    rows={6}
                    value={editStepsText}
                    onChange={(e) => setEditStepsText(e.target.value)}
                  />
                </label>

                <div style={{ background: '#F7F4ED', padding: 10, display: 'grid', gap: 8, border: '1px solid var(--rule)' }}>
                  <strong className="stamped" style={{ fontSize: 10, color: 'var(--tape)' }}>VERSIONING</strong>
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    <button type="button" className={`nb-btn ${editSaveMode === 'fix' ? 'primary' : ''}`} onClick={() => setEditSaveMode('fix')}>
                      Save Fix ({editingRecipe.version})
                    </button>
                    <button type="button" className={`nb-btn ${editSaveMode === 'minor' ? 'primary' : ''}`} onClick={() => setEditSaveMode('minor')}>
                      Minor Bump ({nextMinor})
                    </button>
                    <button type="button" className={`nb-btn ${editSaveMode === 'major' ? 'primary' : ''}`} onClick={() => setEditSaveMode('major')}>
                      Major Overhaul ({nextMajor})
                    </button>
                  </div>
                  {editSaveMode !== 'fix' && (
                    <input
                      className="nb-input"
                      value={editChangeNote}
                      onChange={(e) => setEditChangeNote(e.target.value)}
                      placeholder="Change note (e.g. Cut salt 20%, swapped white miso for red)"
                    />
                  )}
                </div>

                <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
                  <button type="button" className="nb-btn" onClick={() => setEditingRecipe(null)}>Cancel</button>
                  <button type="submit" className="nb-btn tape" disabled={Boolean(busy) || !editTitle.trim()}>
                    ✓ Save {editSaveMode === 'fix' ? editingRecipe.version : editSaveMode === 'minor' ? nextMinor : nextMajor}
                  </button>
                </div>
              </form>
            </div>
          </div>
        );
      })()}

      {/* WRITE / PASTE RECIPE NOTEBOOK MODAL */}
      {showWriteModal && (
        <div
          onClick={() => setShowWriteModal(false)}
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(26, 26, 24, 0.65)',
            display: 'grid',
            placeItems: 'center',
            padding: 14,
            zIndex: 110,
          }}
        >
          <div
            className="nb-card"
            onClick={(e) => e.stopPropagation()}
            style={{ width: '100%', maxWidth: 660, maxHeight: '92vh', overflowY: 'auto', padding: 16, display: 'grid', gap: 12 }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
              <div>
                <h2 style={{ margin: 0, fontSize: 18 }}>New Recipe Sheet</h2>
                <div className="mono" style={{ fontSize: 10, color: 'var(--muted)' }}>
                  PASTE CAPTIONS, DICTATE, OR TYPE A MANUAL SPEC
                </div>
              </div>
              <button type="button" className="nb-btn" onClick={() => setShowWriteModal(false)}>✕</button>
            </div>

            <div style={{ display: 'flex', gap: 6 }}>
              <button
                type="button"
                className={`nb-btn ${writeMode === 'ai' ? 'primary' : ''}`}
                onClick={() => setWriteMode('ai')}
              >
                ★ AI Parse (Paste / Dictate)
              </button>
              <button
                type="button"
                className={`nb-btn ${writeMode === 'manual' ? 'primary' : ''}`}
                onClick={() => setWriteMode('manual')}
              >
                ✎ Manual Spec
              </button>
            </div>

            {writeMode === 'ai' ? (
              <form onSubmit={handleParseLongText} style={{ display: 'grid', gap: 10 }}>
                <textarea
                  className="nb-textarea"
                  rows={11}
                  autoFocus
                  value={longText}
                  onChange={(e) => setLongText(e.target.value)}
                  placeholder={"Paste an Instagram caption, blog text, or tap your keyboard mic to dictate...\n\nExample:\nMiso butter pasta for 2. 200g rigatoni, 40g butter, 1 tbsp white miso, 50g parmesan. Boil pasta 10 mins, melt butter with miso and pasta water, toss together."}
                />
                <div style={{ display: 'flex', gap: 8, justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap' }}>
                  <span className="mono" style={{ fontSize: 10, color: 'var(--muted)' }}>
                    {longText.trim().length} chars · Converts to UK metric &amp; timed steps
                  </span>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <button type="button" className="nb-btn" onClick={() => setShowWriteModal(false)}>Cancel</button>
                    <button type="submit" className="nb-btn tape" disabled={Boolean(busy) || !longText.trim()}>
                      ★ Parse &amp; Save
                    </button>
                  </div>
                </div>
              </form>
            ) : (
              <form onSubmit={handleSaveManualRecipe} style={{ display: 'grid', gap: 10 }}>
                <input
                  className="nb-input"
                  style={{ fontSize: 15, fontWeight: 600 }}
                  autoFocus
                  required
                  value={manTitle}
                  onChange={(e) => setManTitle(e.target.value)}
                  placeholder="Recipe title (e.g. Sunday Sourdough Focaccia)"
                />
                <input
                  className="nb-input"
                  value={manDesc}
                  onChange={(e) => setManDesc(e.target.value)}
                  placeholder="Short note / description (optional)"
                />
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <label className="mono" style={{ fontSize: 10, display: 'grid', gap: 2, flex: 1, minWidth: 85 }}>
                    PORTIONS
                    <input className="nb-input mono" type="number" min={1} value={manPortions} onChange={(e) => setManPortions(e.target.value)} />
                  </label>
                  <label className="mono" style={{ fontSize: 10, display: 'grid', gap: 2, flex: 1, minWidth: 85 }}>
                    ACTIVE (MINS)
                    <input className="nb-input mono" type="number" min={1} value={manActiveMins} onChange={(e) => setManActiveMins(e.target.value)} />
                  </label>
                  <label className="mono" style={{ fontSize: 10, display: 'grid', gap: 2, flex: 1, minWidth: 85 }}>
                    TOTAL (MINS)
                    <input className="nb-input mono" type="number" min={1} value={manTotalMins} onChange={(e) => setManTotalMins(e.target.value)} />
                  </label>
                </div>

                <label className="mono" style={{ fontSize: 10, display: 'grid', gap: 4 }}>
                  INGREDIENTS (ONE PER LINE — QTY UNIT NAME, PREP)
                  <textarea
                    className="nb-textarea"
                    rows={5}
                    value={manIngredientsText}
                    onChange={(e) => setManIngredientsText(e.target.value)}
                    placeholder={"200g rigatoni\n40g unsalted butter, cubed\n1 tbsp white miso\n50g parmesan, finely grated"}
                  />
                </label>

                <label className="mono" style={{ fontSize: 10, display: 'grid', gap: 4 }}>
                  METHOD (ONE STEP PER LINE — ADD (10m) FOR TIMINGS)
                  <textarea
                    className="nb-textarea"
                    rows={5}
                    value={manStepsText}
                    onChange={(e) => setManStepsText(e.target.value)}
                    placeholder={"Boil salted water and cook pasta until al dente (10m)\nWhisk butter, miso and a ladle of pasta water in a warm pan (2m)\nToss pasta and parmesan through the glaze (1m)"}
                  />
                </label>

                <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
                  <button type="button" className="nb-btn" onClick={() => setShowWriteModal(false)}>Cancel</button>
                  <button type="submit" className="nb-btn tape" disabled={Boolean(busy) || !manTitle.trim()}>
                    ✓ Save Spec
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      {/* SCAN SHELF REVIEW MODAL */}
      {scannedItems && (
        <div
          onClick={() => setScannedItems(null)}
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(26, 26, 24, 0.65)',
            display: 'grid',
            placeItems: 'center',
            padding: 14,
            zIndex: 110,
          }}
        >
          <div
            className="nb-card"
            onClick={(e) => e.stopPropagation()}
            style={{ width: '100%', maxWidth: 660, maxHeight: '90vh', overflowY: 'auto', padding: 16, display: 'grid', gap: 12 }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
              <div>
                <h2 style={{ margin: 0, fontSize: 18 }}>Review Scanned Items ({scannedItems.length})</h2>
                <div className="mono" style={{ fontSize: 10, color: 'var(--muted)' }}>
                  EDIT QUANTITIES, UNITS OR ZONES BEFORE STASHING
                </div>
              </div>
              <button className="nb-btn" onClick={() => setScannedItems(null)}>✕</button>
            </div>

            <div style={{ display: 'grid', gap: 8 }}>
              {scannedItems.map((it, idx) => (
                <div key={it.id} style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', paddingBottom: 8, borderBottom: '1px solid var(--rule)' }}>
                  <input
                    className="nb-input"
                    style={{ flex: '2 1 140px', fontSize: 12 }}
                    value={it.name}
                    onChange={(e) => {
                      const val = e.target.value;
                      setScannedItems((prev) => prev ? prev.map((x, i) => i === idx ? { ...x, name: val } : x) : null);
                    }}
                  />
                  <input
                    className="nb-input mono"
                    type="number"
                    min={1}
                    style={{ width: 54, fontSize: 12 }}
                    value={it.quantity}
                    onChange={(e) => {
                      const val = Math.max(1, Number(e.target.value) || 1);
                      setScannedItems((prev) => prev ? prev.map((x, i) => i === idx ? { ...x, quantity: val } : x) : null);
                    }}
                  />
                  <select
                    className="nb-input"
                    style={{ width: 84, fontSize: 11 }}
                    value={it.unit}
                    onChange={(e) => {
                      const val = e.target.value;
                      setScannedItems((prev) => prev ? prev.map((x, i) => i === idx ? { ...x, unit: val } : x) : null);
                    }}
                  >
                    {COMMON_UNITS.map((u) => <option key={u} value={u}>{u}</option>)}
                  </select>
                  <select
                    className="nb-input"
                    style={{ width: 115, fontSize: 11 }}
                    value={it.zone_id}
                    onChange={(e) => {
                      const val = e.target.value;
                      setScannedItems((prev) => prev ? prev.map((x, i) => i === idx ? { ...x, zone_id: val } : x) : null);
                    }}
                  >
                    {activeZones.map((z) => <option key={z.id} value={z.id}>{z.name}</option>)}
                  </select>
                  <button
                    type="button"
                    className="nb-btn danger"
                    style={{ padding: '2px 7px', fontSize: 10 }}
                    onClick={() => setScannedItems((prev) => prev ? prev.filter((_, i) => i !== idx) : null)}
                  >
                    ✕
                  </button>
                </div>
              ))}
            </div>

            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', paddingTop: 6 }}>
              <button type="button" className="nb-btn" onClick={() => setScannedItems(null)}>Cancel</button>
              <button type="button" className="nb-btn tape" disabled={Boolean(busy) || !scannedItems.length} onClick={commitScannedItems}>
                + Stash All ({scannedItems.length})
              </button>
            </div>
          </div>
        </div>
      )}

      {/* KITCHEN IDEAS MODAL (WHAT TO COOK FROM STORAGE) */}
      {showIdeasModal && (
        <div
          onClick={() => setShowIdeasModal(false)}
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(26, 26, 24, 0.65)',
            display: 'grid',
            placeItems: 'center',
            padding: 14,
            zIndex: 115,
          }}
        >
          <div
            className="nb-card"
            onClick={(e) => e.stopPropagation()}
            style={{ width: '100%', maxWidth: 680, maxHeight: '92vh', overflowY: 'auto', padding: 16, display: 'grid', gap: 12 }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
              <div>
                <h2 style={{ margin: 0, fontSize: 18 }}>★ Kitchen Ideas</h2>
                <div className="mono" style={{ fontSize: 10, color: 'var(--muted)' }}>
                  SUGGESTIONS BUILT FROM YOUR {inventory.filter((i) => i.status !== 'out' && (i.quantity ?? 1) > 0).length} STOCKED ITEMS
                </div>
              </div>
              <button type="button" className="nb-btn" onClick={() => setShowIdeasModal(false)}>✕</button>
            </div>

            {/* Preset Chips */}
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              {IDEA_PRESETS.map((p) => (
                <button
                  key={p.label}
                  type="button"
                  className="nb-btn"
                  style={{ fontSize: 10, padding: '3px 8px' }}
                  disabled={ideasLoading}
                  onClick={() => {
                    setIdeasPrompt(p.prompt);
                    runSuggestIdeas(undefined, p.prompt);
                  }}
                >
                  {p.label}
                </button>
              ))}
            </div>

            <form onSubmit={runSuggestIdeas} style={{ display: 'grid', gap: 10 }}>
              <textarea
                className="nb-textarea"
                rows={3}
                value={ideasPrompt}
                onChange={(e) => setIdeasPrompt(e.target.value)}
                placeholder="What are you in the mood for? (e.g. a sweet bake with the kids, warm weekend breakfast, something using up the hispi cabbage...)"
              />

              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                <button
                  type="button"
                  className={`nb-btn ${ideasStockMode === 'in_stock_only' ? 'primary' : ''}`}
                  style={{ fontSize: 10, padding: '4px 8px' }}
                  onClick={() => setIdeasStockMode('in_stock_only')}
                >
                  In Stock Only
                </button>
                <button
                  type="button"
                  className={`nb-btn ${ideasStockMode === 'flexible' ? 'primary' : ''}`}
                  style={{ fontSize: 10, padding: '4px 8px' }}
                  onClick={() => setIdeasStockMode('flexible')}
                >
                  Flexible (1–2 Extras)
                </button>
                <button
                  type="button"
                  className={`nb-btn ${ideasPrioritiseUseSoon ? 'primary' : ''}`}
                  style={{ fontSize: 10, padding: '4px 8px' }}
                  onClick={() => setIdeasPrioritiseUseSoon((v) => !v)}
                >
                  {ideasPrioritiseUseSoon ? '✓ Prioritise Use-Soon' : 'Prioritise Use-Soon'}
                </button>
                <button
                  type="submit"
                  className="nb-btn tape"
                  style={{ marginLeft: 'auto' }}
                  disabled={ideasLoading || !ideasPrompt.trim()}
                >
                  {ideasLoading ? 'Thinking...' : '★ Suggest Ideas'}
                </button>
              </div>
            </form>

            {ideasSummary && (
              <div style={{ background: '#F7F4ED', padding: '8px 10px', fontSize: 12, borderLeft: '3px solid var(--tape)' }}>
                {ideasSummary}
              </div>
            )}

            {ideasResults.length > 0 && (
              <div style={{ display: 'grid', gap: 10 }}>
                {ideasResults.map((idea, idx) => {
                  const matchedRec = idea.matched_recipe_id
                    ? recipes.find((r) => r.id === idea.matched_recipe_id)
                    : null;
                  const missing = idea.missing_items || [];
                  const isReady = missing.length === 0;
                  return (
                    <div key={idx} className="nb-card" style={{ padding: 12, display: 'grid', gap: 8 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8, flexWrap: 'wrap' }}>
                        <strong style={{ fontSize: 15 }}>{idea.title}</strong>
                        <div style={{ display: 'flex', gap: 5, alignItems: 'center', flexWrap: 'wrap' }}>
                          <span className="mono" style={{ fontSize: 10, color: 'var(--muted)' }}>~{idea.est_mins}m</span>
                          {isReady ? (
                            <span className="tape-tag">READY TO COOK</span>
                          ) : (
                            <span className="tape-tag amber">+{missing.length} NEEDED</span>
                          )}
                          {matchedRec && <span className="tape-tag">IN ARCHIVE</span>}
                        </div>
                      </div>

                      <div style={{ fontSize: 13 }}>{idea.pitch}</div>

                      {(idea.uses_from_stock || []).length > 0 && (
                        <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap', alignItems: 'center' }}>
                          <span className="mono" style={{ fontSize: 10, color: 'var(--muted)', fontWeight: 700 }}>USES:</span>
                          {idea.uses_from_stock.map((u, ui) => (
                            <span
                              key={ui}
                              className={`tape-tag ${u.is_use_soon ? 'amber' : ''}`}
                              style={{ fontSize: 10 }}
                            >
                              {u.name}{u.zone ? ` (${u.zone})` : ''}
                            </span>
                          ))}
                        </div>
                      )}

                      {!isReady && (
                        <div className="mono" style={{ fontSize: 11, color: 'var(--amber-ink)' }}>
                          <strong>Missing:</strong> {missing.join(', ')}
                        </div>
                      )}

                      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', paddingTop: 6, borderTop: '1px solid var(--rule)' }}>
                        {matchedRec ? (
                          <button
                            type="button"
                            className="nb-btn primary"
                            onClick={() => {
                              setShowIdeasModal(false);
                              openRecipe(matchedRec);
                            }}
                          >
                            Open in Archive
                          </button>
                        ) : (
                          <button
                            type="button"
                            className="nb-btn tape"
                            disabled={savingIdeaIdx !== null || Boolean(busy)}
                            onClick={() => turnIdeaIntoRecipe(idea, idx)}
                          >
                            {savingIdeaIdx === idx ? 'Building Recipe...' : '★ Turn into Full Recipe'}
                          </button>
                        )}
                        {!isReady && (
                          <button
                            type="button"
                            className="nb-btn"
                            onClick={() => addMissingIdeaItemsToDocket(idea)}
                          >
                            + Missing to Docket
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* PUT AWAY MODAL (DOCKET -> ZONES) */}
      {putAwayItems && (
        <div
          onClick={() => setPutAwayItems(null)}
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(26, 26, 24, 0.65)',
            display: 'grid',
            placeItems: 'center',
            padding: 14,
            zIndex: 110,
          }}
        >
          <div
            className="nb-card"
            onClick={(e) => e.stopPropagation()}
            style={{ width: '100%', maxWidth: 660, maxHeight: '90vh', overflowY: 'auto', padding: 16, display: 'grid', gap: 12 }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
              <div>
                <h2 style={{ margin: 0, fontSize: 18 }}>Put Away Groceries ({putAwayItems.filter((i) => i.include).length})</h2>
                <div className="mono" style={{ fontSize: 10, color: 'var(--muted)' }}>
                  ZONES SUGGESTED FROM EXISTING STOCK &amp; AISLE · EXISTING ITEMS WILL INCREMENT
                </div>
              </div>
              <button className="nb-btn" onClick={() => setPutAwayItems(null)}>✕</button>
            </div>

            <div style={{ display: 'grid', gap: 8 }}>
              {putAwayItems.map((it, idx) => (
                <div key={it.docket_id} style={{ display: 'grid', gap: 4, paddingBottom: 8, borderBottom: '1px solid var(--rule)', opacity: it.include ? 1 : 0.45 }}>
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                    <input
                      type="checkbox"
                      checked={it.include}
                      onChange={() => setPutAwayItems((prev) => prev ? prev.map((x, i) => i === idx ? { ...x, include: !x.include } : x) : null)}
                      style={{ width: 16, height: 16 }}
                    />
                    <strong style={{ flex: '2 1 130px', fontSize: 13 }}>{it.name}</strong>
                    <input
                      className="nb-input mono"
                      type="number"
                      min={1}
                      style={{ width: 54, fontSize: 12 }}
                      value={it.quantity}
                      onChange={(e) => {
                        const val = Math.max(1, Number(e.target.value) || 1);
                        setPutAwayItems((prev) => prev ? prev.map((x, i) => i === idx ? { ...x, quantity: val } : x) : null);
                      }}
                    />
                    <select
                      className="nb-input"
                      style={{ width: 82, fontSize: 11 }}
                      value={it.unit}
                      onChange={(e) => {
                        const val = e.target.value;
                        setPutAwayItems((prev) => prev ? prev.map((x, i) => i === idx ? { ...x, unit: val } : x) : null);
                      }}
                    >
                      {COMMON_UNITS.map((u) => <option key={u} value={u}>{u}</option>)}
                    </select>
                    <select
                      className="nb-input"
                      style={{ width: 125, fontSize: 11 }}
                      value={it.zone_id}
                      onChange={(e) => {
                        const val = e.target.value;
                        const z = activeZones.find((zn) => zn.id === val);
                        setPutAwayItems((prev) =>
                          prev
                            ? prev.map((x, i) =>
                                i === idx
                                  ? { ...x, zone_id: val, status: z?.kind === 'fridge' ? 'fresh' : 'stocked' }
                                  : x
                              )
                            : null
                        );
                      }}
                    >
                      {activeZones.map((z) => <option key={z.id} value={z.id}>→ {z.name}</option>)}
                    </select>
                  </div>
                  <div className="mono" style={{ fontSize: 10, color: 'var(--tape)', paddingLeft: 24 }}>
                    {it.reason}
                  </div>
                </div>
              ))}
            </div>

            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', paddingTop: 6 }}>
              <button type="button" className="nb-btn" onClick={() => setPutAwayItems(null)}>Cancel</button>
              <button type="button" className="nb-btn tape" disabled={Boolean(busy)} onClick={commitPutAway}>
                ✓ Confirm &amp; Put Away ({putAwayItems.filter((i) => i.include).length})
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Mobile Sticky Bottom Nav */}
      <nav className="bottom-nav">
        <button className={tab === 'archive' ? 'active' : ''} onClick={() => setTab('archive')}>
          <span>Archive</span>
          <span>{recipes.length}</span>
        </button>
        <button className={tab === 'plan' ? 'active' : ''} onClick={() => setTab('plan')}>
          <span>Plan</span>
          <span>{weekMealsCount}</span>
        </button>
        <button className={tab === 'docket' ? 'active' : ''} onClick={() => setTab('docket')}>
          <span>Docket</span>
          <span>{uncheckedCount}</span>
        </button>
        <button className={tab === 'inventory' ? 'active' : ''} onClick={() => setTab('inventory')}>
          <span>Zones</span>
          <span>{inventory.length}</span>
        </button>
        <button className={tab === 'service' ? 'active' : ''} onClick={() => setTab('service')}>
          <span>Serve</span>
          <span>⏱</span>
        </button>
      </nav>
    </div>
  );
}

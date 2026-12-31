import React, { useEffect, useMemo, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { supabase } from './lib/supabase';
import { AuthGate } from './components/AuthGate';
import { buildServeTimeSchedule, type MethodStep } from './lib/kitchen-logic';

type Tab = 'archive' | 'plan' | 'docket' | 'inventory' | 'service';
type ZoneKind = 'fridge' | 'freezer' | 'cupboard' | 'pantry' | 'other';
type PlanStream = 'shared' | 'us' | 'kids';

interface Household {
  id: string;
  name: string;
  calendar_ics_urls: string[];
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

interface InventoryItem {
  id: string;
  name: string;
  zone?: 'freezer' | 'fridge' | 'cupboard' | null;
  zone_id?: string | null;
  status: 'stocked' | 'fresh' | 'use_soon' | 'low' | 'out';
  quantity: number | null;
  unit: string | null;
}

interface DocketItem {
  id: string;
  name: string;
  qty: number | null;
  unit: string | null;
  aisle: string;
  checked: boolean;
  is_pantry: boolean;
}

interface PlanEntry {
  id: string;
  plan_date: string;
  stream_id: PlanStream | string;
  recipe_id: string | null;
  off_menu_title: string | null;
  portions: number;
  is_leftover_chain: boolean;
  serve_time: string | null;
}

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

function formatDayWithYear(isoDate: string): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(y, (m || 1) - 1, d || 1);
  return dt.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

function formatQty(qty: number): string {
  if (!Number.isFinite(qty)) return '';
  return Number.isInteger(qty) ? String(qty) : String(Math.round(qty * 10) / 10);
}

export function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [authReady, setAuthReady] = useState(false);

  const [household, setHousehold] = useState<Household | null>(null);
  const [newHouseholdName, setNewHouseholdName] = useState('Our Kitchen');
  const [tab, setTab] = useState<Tab>('archive');

  const [recipes, setRecipes] = useState<Recipe[]>([]);
  const [cookLogs, setCookLogs] = useState<CookLog[]>([]);
  const [zones, setZones] = useState<StorageZone[]>([]);
  const [inventory, setInventory] = useState<InventoryItem[]>([]);
  const [docket, setDocket] = useState<DocketItem[]>([]);
  const [plan, setPlan] = useState<PlanEntry[]>([]);
  const [calEvents, setCalEvents] = useState<Array<{ date: string; start_time: string; summary: string; impacts_dinner: boolean }>>([]);

  // Capture & Archive states
  const [captureInput, setCaptureInput] = useState('');
  const [archiveSearch, setArchiveSearch] = useState('');
  const [viewingRecipe, setViewingRecipe] = useState<Recipe | null>(null);
  const [viewPortions, setViewPortions] = useState<number>(2);
  const [viewPlanDate, setViewPlanDate] = useState<string>(formatLocalDateISO(0));
  const [busy, setBusy] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  // Inventory & zone management
  const [invName, setInvName] = useState('');
  const [invZoneId, setInvZoneId] = useState<string>('');
  const [invStatus, setInvStatus] = useState<InventoryItem['status']>('fresh');
  const [invQty, setInvQty] = useState('1');
  const [showZoneManager, setShowZoneManager] = useState(false);
  const [newZoneName, setNewZoneName] = useState('');
  const [newZoneKind, setNewZoneKind] = useState<ZoneKind>('fridge');
  const [selectedZoneFilter, setSelectedZoneFilter] = useState<string>('all');
  const [invSearch, setInvSearch] = useState('');

  // Plan week navigation & inline off-menu inputs
  const todayISO = useMemo(() => formatLocalDateISO(0), []);
  const [weekStartISO, setWeekStartISO] = useState<string>(() => getMondayOfWeek(formatLocalDateISO(0)));
  const [offMenuInputs, setOffMenuInputs] = useState<Record<string, string>>({});
  const [offMenuStreams, setOffMenuStreams] = useState<Record<string, PlanStream>>({});

  // Docket form
  const [docketName, setDocketName] = useState('');
  const [docketAisle, setDocketAisle] = useState('Produce');
  const [hidePantry, setHidePantry] = useState(true);

  // Service mode
  const [selectedRecipeId, setSelectedRecipeId] = useState<string>('');
  const [serveTime, setServeTime] = useState('19:30');
  const [cookNote, setCookNote] = useState('');
  const [doneSteps, setDoneSteps] = useState<Record<number, boolean>>({});

  const upcomingDates = useMemo(
    () => Array.from({ length: 7 }, (_, i) => addDaysISO(weekStartISO, i)),
    [weekStartISO]
  );

  const weekInfo = useMemo(() => getISOWeekInfo(weekStartISO), [weekStartISO]);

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
    const [hhRes, zoneRes, recRes, invRes, docRes, planRes, logRes] = await Promise.all([
      supabase.from('households').select('*').eq('id', hid).single(),
      supabase.from('storage_zones').select('*').eq('household_id', hid).order('sort_order').order('name'),
      supabase.from('recipes').select('*').eq('household_id', hid).order('created_at', { ascending: false }),
      supabase.from('inventory_items').select('*').eq('household_id', hid).order('name'),
      supabase.from('docket_items').select('*').eq('household_id', hid).order('aisle').order('name'),
      supabase.from('meal_plan_entries').select('*').eq('household_id', hid).order('plan_date'),
      supabase.from('cook_logs').select('*').eq('household_id', hid).order('created_at', { ascending: false }),
    ]);

    if (hhRes.data) setHousehold(hhRes.data);
    const loadedZones = (zoneRes.data as StorageZone[]) || [];
    setZones(loadedZones);
    const active = loadedZones.filter((z) => !z.archived);
    if (active.length && !active.some((z) => z.id === invZoneId)) {
      setInvZoneId(active[0].id);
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
      const weekStart = new Date(now);
      weekStart.setDate(now.getDate() - 1);
      const weekEnd = new Date(now);
      weekEnd.setDate(now.getDate() + 14);
      const { data: calData } = await supabase.functions.invoke('fetch-calendar', {
        body: {
          icsUrls: hhRes.data.calendar_ics_urls,
          weekStart: weekStart.toISOString(),
          weekEnd: weekEnd.toISOString(),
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
      .on('postgres_changes', { event: '*', schema: 'public', table: 'storage_zones' }, () => loadHouseholdAndData(session.user.id))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'docket_items' }, () => loadHouseholdAndData(session.user.id))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'meal_plan_entries' }, () => loadHouseholdAndData(session.user.id))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'inventory_items' }, () => loadHouseholdAndData(session.user.id))
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [session?.user?.id]);

  function openRecipe(r: Recipe) {
    setViewingRecipe(r);
    setViewPortions(r.base_portions || 2);
    setViewPlanDate(upcomingDates.includes(todayISO) ? todayISO : upcomingDates[0]);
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

      await supabase.from('storage_zones').insert([
        { household_id: hh.id, name: 'Fridge', kind: 'fridge', sort_order: 1, archived: false },
        { household_id: hh.id, name: 'Freezer', kind: 'freezer', sort_order: 2, archived: false },
        { household_id: hh.id, name: 'Cupboard', kind: 'cupboard', sort_order: 3, archived: false },
      ]);

      await loadHouseholdAndData(session.user.id);
      setStatusMsg('Household created.');
    } catch (e: any) {
      setStatusMsg(e?.message || 'Could not create household');
    } finally {
      setBusy(null);
    }
  }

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

  async function addToPlan(recipe: Recipe, streamId: PlanStream, targetDate?: string, customPortions?: number) {
    if (!household) return;
    const planDate = targetDate || (upcomingDates.includes(todayISO) ? todayISO : upcomingDates[0]);
    const portions = customPortions || (streamId === 'kids' ? 3 : recipe.base_portions || 2);
    const scaleFactor = portions / (recipe.base_portions || 2);

    await supabase.from('meal_plan_entries').insert({
      household_id: household.id,
      plan_date: planDate,
      stream_id: streamId,
      recipe_id: recipe.id,
      portions,
      serve_time: '19:30',
    });

    const rows = (recipe.ingredients || []).map((ing) => ({
      household_id: household.id,
      week_start: weekStartISO,
      name: ing.name,
      qty: ing.qty ? Math.round(ing.qty * scaleFactor * 10) / 10 : null,
      unit: ing.unit,
      aisle: ing.aisle || 'Other',
      is_pantry: Boolean(ing.is_pantry),
      checked: false,
      source: 'plan',
    }));
    if (rows.length) await supabase.from('docket_items').insert(rows);

    await loadHouseholdAndData(session!.user.id);
    setStatusMsg(`Added "${recipe.title}" (${portions}p · ${streamId.toUpperCase()}) to ${formatDayLabel(planDate)} & Docket.`);
  }

  async function addOffMenuEntry(isoDate: string) {
    if (!household) return;
    const title = (offMenuInputs[isoDate] || '').trim();
    if (!title) return;
    const streamId = offMenuStreams[isoDate] || 'shared';

    const { error } = await supabase.from('meal_plan_entries').insert({
      household_id: household.id,
      plan_date: isoDate,
      stream_id: streamId,
      recipe_id: null,
      off_menu_title: title,
      portions: streamId === 'kids' ? 3 : 2,
      is_leftover_chain: false,
      serve_time: '19:30',
    });

    if (error) {
      setStatusMsg(error.message);
      return;
    }
    setOffMenuInputs((prev) => ({ ...prev, [isoDate]: '' }));
    await loadHouseholdAndData(session!.user.id);
    setStatusMsg(`Added "${title}" to ${formatDayLabel(isoDate)}.`);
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
        body: { weekDates: upcomingDates, recipes, inventory, calendarEvents: calEvents },
      });
      if (error) throw error;

      const entries = (data?.days || []).map((d: any) => ({
        household_id: household.id,
        plan_date: d.plan_date,
        stream_id: d.stream_id || 'shared',
        recipe_id: d.recipe_id || null,
        off_menu_title: d.off_menu_title || null,
        portions: d.stream_id === 'kids' ? 3 : 2,
        is_leftover_chain: Boolean(d.is_leftover_chain),
      }));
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

    await supabase.from('inventory_items').insert({
      household_id: household.id,
      name: invName.trim(),
      zone: legacyZone,
      zone_id: chosen?.id ?? null,
      status: invStatus,
      quantity: Number(invQty) || 1,
      unit: chosen?.kind === 'freezer' ? 'portions' : 'item',
    });
    setInvName('');
    await loadHouseholdAndData(session!.user.id);
  }

  async function updateInventoryQty(item: InventoryItem, delta: number) {
    const next = Math.max(0, (item.quantity ?? 1) + delta);
    await supabase
      .from('inventory_items')
      .update({ quantity: next, status: next === 0 ? 'out' : item.status === 'out' ? 'stocked' : item.status })
      .eq('id', item.id);
    if (session?.user?.id) await loadHouseholdAndData(session.user.id);
  }

  async function updateInventoryStatus(item: InventoryItem, status: InventoryItem['status']) {
    await supabase.from('inventory_items').update({ status }).eq('id', item.id);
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
    await supabase.from('docket_items').insert({
      household_id: household.id,
      week_start: todayISO,
      name: item.name,
      qty: 1,
      unit: item.unit || 'item',
      aisle: 'Other',
      is_pantry: false,
      checked: false,
      source: 'inventory',
    });
    if (session?.user?.id) await loadHouseholdAndData(session.user.id);
    setStatusMsg(`Added "${item.name}" to Docket.`);
  }

  async function addDocketItem(e: React.FormEvent) {
    e.preventDefault();
    if (!household || !docketName.trim()) return;
    await supabase.from('docket_items').insert({
      household_id: household.id,
      week_start: todayISO,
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
    await supabase.from('docket_items').delete().eq('household_id', household.id).eq('checked', true);
    if (session?.user?.id) await loadHouseholdAndData(session.user.id);
    setStatusMsg('Cleared ticked items.');
  }

  async function logCookSession(e: React.FormEvent) {
    e.preventDefault();
    if (!household || !selectedRecipeId) return;
    const rec = recipes.find((r) => r.id === selectedRecipeId);
    await supabase.from('cook_logs').insert({
      household_id: household.id,
      recipe_id: selectedRecipeId,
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

  const activeRecipeLogs = useMemo(
    () => (activeRecipe ? cookLogs.filter((l) => l.recipe_id === activeRecipe.id) : []),
    [cookLogs, activeRecipe]
  );

  const timedSteps = useMemo(() => {
    if (!activeRecipe?.steps?.length) return [];
    return buildServeTimeSchedule(activeRecipe.steps, serveTime);
  }, [activeRecipe, serveTime]);

  const visibleDocket = useMemo(
    () => docket.filter((d) => (hidePantry ? !d.is_pantry : true)),
    [docket, hidePantry]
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
            {t === 'plan' && `Plan (${plan.length})`}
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
              style={{ flex: 1, minWidth: 200 }}
              value={captureInput}
              onChange={(e) => setCaptureInput(e.target.value)}
              placeholder="Paste URL or type/dictate recipe text..."
            />
            <button className="nb-btn primary" type="submit" disabled={Boolean(busy)}>
              + Capture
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
                      onClick={() => {
                        setSelectedRecipeId(r.id);
                        setDoneSteps({});
                        setTab('service');
                      }}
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

      {/* PLAN */}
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
                {plan.filter((p) => upcomingDates.includes(p.plan_date)).length} meal(s) planned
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
                style={{ width: 140, padding: '5px 8px', fontSize: 12 }}
                value={weekStartISO}
                onChange={(e) => {
                  if (e.target.value) setWeekStartISO(getMondayOfWeek(e.target.value));
                }}
              />
            </div>
          </div>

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

          <div style={{ display: 'grid', gap: 8 }}>
            {upcomingDates.map((isoDate) => {
              const dayEntries = plan.filter((p) => p.plan_date === isoDate);
              const dayEvents = calEvents.filter((ev) => ev.date === isoDate);
              const streamChoice = offMenuStreams[isoDate] || 'shared';

              return (
                <div key={isoDate} className="nb-card" style={{ padding: 12, display: 'grid', gap: 8 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <strong style={{ fontSize: 14 }}>{formatDayLabel(isoDate)}</strong>
                      {isoDate === todayISO && <span className="tape-tag">TODAY</span>}
                    </div>
                    {dayEvents.some((e) => e.impacts_dinner) && (
                      <span className="mono" style={{ fontSize: 10, padding: '2px 6px', background: 'var(--danger)', color: '#fff' }}>
                        DINNER IMPACT
                      </span>
                    )}
                  </div>

                  {dayEntries.length === 0 ? (
                    <div style={{ fontSize: 12, color: 'var(--muted)' }}>Open</div>
                  ) : (
                    <div style={{ display: 'grid', gap: 6 }}>
                      {dayEntries.map((p) => {
                        const rec = recipes.find((r) => r.id === p.recipe_id);
                        return (
                          <div key={p.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, borderBottom: '1px solid var(--rule)', paddingBottom: 5, fontSize: 13 }}>
                            <div
                              style={{ cursor: rec ? 'pointer' : 'default' }}
                              onClick={() => rec && openRecipe(rec)}
                            >
                              <span className="tape-tag">{String(p.stream_id)}</span>{' '}
                              <strong>{rec?.title || p.off_menu_title || 'Meal'}</strong>
                              {p.is_leftover_chain && <span className="mono" style={{ fontSize: 10, color: 'var(--muted)' }}> · LEFTOVER</span>}
                            </div>
                            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                              <span className="mono" style={{ fontSize: 11 }}>{p.portions}p</span>
                              <button type="button" className="nb-btn" style={{ padding: '2px 6px', fontSize: 10 }} onClick={() => removePlanEntry(p.id)}>✕</button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    <input
                      className="nb-input"
                      style={{ flex: 1, minWidth: 150, padding: '5px 8px', fontSize: 12 }}
                      value={offMenuInputs[isoDate] || ''}
                      onChange={(e) => setOffMenuInputs((prev) => ({ ...prev, [isoDate]: e.target.value }))}
                      placeholder="Off-menu (e.g. Pub, Leftovers)"
                    />
                    <select
                      className="nb-input"
                      style={{ width: 96, padding: '5px 6px', fontSize: 12 }}
                      value={streamChoice}
                      onChange={(e) => setOffMenuStreams((prev) => ({ ...prev, [isoDate]: e.target.value as PlanStream }))}
                    >
                      <option value="shared">Shared</option>
                      <option value="us">Us</option>
                      <option value="kids">Kids</option>
                    </select>
                    <button type="button" className="nb-btn" style={{ padding: '5px 10px' }} onClick={() => addOffMenuEntry(isoDate)}>
                      + Add
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* DOCKET */}
      {tab === 'docket' && (
        <section style={{ display: 'grid', gap: 12 }}>
          <form className="nb-card" style={{ padding: 12, display: 'flex', gap: 8, flexWrap: 'wrap' }} onSubmit={addDocketItem}>
            <input className="nb-input" style={{ flex: 1, minWidth: 160 }} value={docketName} onChange={(e) => setDocketName(e.target.value)} placeholder="Add item..." />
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

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'space-between' }}>
            <button type="button" className="nb-btn" onClick={() => setHidePantry((v) => !v)}>
              {hidePantry ? 'Show Pantry' : 'Hide Pantry'}
            </button>
            {docket.some((d) => d.checked) && (
              <button type="button" className="nb-btn danger" onClick={clearCheckedDocket}>
                Clear Ticked
              </button>
            )}
          </div>

          <div className="docket">
            <div style={{ textAlign: 'center', borderBottom: '1.5px dashed var(--ink)', paddingBottom: 8, marginBottom: 12 }}>
              <strong className="stamped" style={{ fontSize: 13 }}>KITCHEN DOCKET // W{weekInfo.week}</strong>
            </div>

            {docketByAisle.length === 0 ? (
              <div className="mono" style={{ textAlign: 'center', padding: 16, fontSize: 11, color: 'var(--muted)' }}>
                DOCKET CLEAR
              </div>
            ) : (
              <div style={{ display: 'grid', gap: 14 }}>
                {docketByAisle.map(([aisle, items]) => (
                  <div key={aisle}>
                    <div className="stamped" style={{ fontSize: 10, fontWeight: 700, color: 'var(--tape)', borderBottom: '1px solid var(--ink)', paddingBottom: 3, marginBottom: 6 }}>
                      {aisle} ({items.filter((i) => !i.checked).length})
                    </div>
                    {items.map((item) => (
                      <div key={item.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '7px 0', borderBottom: '1px dotted #c6c0b3', fontSize: 13, gap: 8 }}>
                        <label style={{ display: 'flex', gap: 10, alignItems: 'center', cursor: 'pointer', flex: 1 }}>
                          <input type="checkbox" checked={item.checked} onChange={() => toggleDocket(item)} style={{ width: 17, height: 17 }} />
                          <span className={item.checked ? 'checked-strike' : ''}>
                            {item.qty ? <span className="mono" style={{ fontSize: 12 }}>{formatQty(item.qty)}{item.unit || ''} </span> : null}
                            {item.name}
                          </span>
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
                    ))}
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
      )}

      {/* ZONES / INVENTORY */}
      {tab === 'inventory' && (() => {
        const query = invSearch.trim().toLowerCase();
        const getZoneIdForItem = (i: InventoryItem) =>
          i.zone_id || activeZones.find((z) => z.kind === i.zone)?.id || '';

        const filteredInventory = inventory.filter((i) => {
          const matchesSearch = !query || i.name.toLowerCase().includes(query);
          const matchesZone = selectedZoneFilter === 'all' || getZoneIdForItem(i) === selectedZoneFilter;
          return matchesSearch && matchesZone;
        });

        const attentionItems = inventory.filter((i) => i.status === 'use_soon' || i.status === 'low');
        const zonesToShow = selectedZoneFilter === 'all' ? activeZones : activeZones.filter((z) => z.id === selectedZoneFilter);

        return (
          <section style={{ display: 'grid', gap: 12 }}>
            <form className="nb-card" style={{ padding: 12, display: 'flex', gap: 8, flexWrap: 'wrap' }} onSubmit={addInventoryItem}>
              <input className="nb-input" style={{ flex: 1, minWidth: 160 }} value={invName} onChange={(e) => setInvName(e.target.value)} placeholder="Item (e.g. Miso Ragù, Coriander)" />
              <select className="nb-input" style={{ width: 150 }} value={invZoneId} onChange={(e) => setInvZoneId(e.target.value)}>
                {activeZones.map((z) => (
                  <option key={z.id} value={z.id}>{z.name}</option>
                ))}
              </select>
              <select className="nb-input" style={{ width: 115 }} value={invStatus} onChange={(e) => setInvStatus(e.target.value as any)}>
                <option value="fresh">fresh</option>
                <option value="use_soon">use_soon</option>
                <option value="stocked">stocked</option>
                <option value="low">low</option>
                <option value="out">out</option>
              </select>
              <input className="nb-input mono" style={{ width: 62 }} value={invQty} onChange={(e) => setInvQty(e.target.value)} />
              <button className="nb-btn tape" type="submit">+ Stash</button>
              <button type="button" className="nb-btn" onClick={() => setShowZoneManager((v) => !v)}>
                {showZoneManager ? 'Done' : 'Zones'}
              </button>
            </form>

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
                <strong className="mono" style={{ fontSize: 10 }}>USE SOON / LOW:</strong>
                {attentionItems.map((i) => (
                  <button key={i.id} type="button" className="nb-btn" style={{ fontSize: 10, padding: '2px 7px' }} onClick={() => sendInventoryToDocket(i)}>
                    {i.name} → Docket
                  </button>
                ))}
              </div>
            )}

            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
              <button type="button" className={`nb-btn ${selectedZoneFilter === 'all' ? 'primary' : ''}`} onClick={() => setSelectedZoneFilter('all')}>
                All ({inventory.length})
              </button>
              {activeZones.map((z) => (
                <button key={z.id} type="button" className={`nb-btn ${selectedZoneFilter === z.id ? 'primary' : ''}`} onClick={() => setSelectedZoneFilter(z.id)}>
                  {z.name} ({inventory.filter((i) => getZoneIdForItem(i) === z.id).length})
                </button>
              ))}
              <input className="nb-input" style={{ marginLeft: 'auto', minWidth: 160, flex: '1 1 160px', maxWidth: 240 }} value={invSearch} onChange={(e) => setInvSearch(e.target.value)} placeholder="Search..." />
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
                        {items.map((item) => (
                          <div key={item.id} style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', justifyContent: 'space-between', padding: '6px 0', borderBottom: '1px solid var(--rule)', fontSize: 13 }}>
                            <strong style={{ minWidth: 130, flex: 1 }}>{item.name}</strong>
                            <div style={{ display: 'flex', gap: 4, alignItems: 'center', flexWrap: 'wrap' }}>
                              <button type="button" className="nb-btn" style={{ padding: '2px 7px' }} onClick={() => updateInventoryQty(item, -1)}>−</button>
                              <span className="mono" style={{ minWidth: 22, textAlign: 'center', fontSize: 12 }}>{item.quantity ?? 1}</span>
                              <button type="button" className="nb-btn" style={{ padding: '2px 7px' }} onClick={() => updateInventoryQty(item, 1)}>+</button>
                              <select className="nb-input" style={{ width: 96, padding: '2px 4px', fontSize: 11 }} value={item.status} onChange={(e) => updateInventoryStatus(item, e.target.value as InventoryItem['status'])}>
                                <option value="fresh">fresh</option>
                                <option value="use_soon">use_soon</option>
                                <option value="stocked">stocked</option>
                                <option value="low">low</option>
                                <option value="out">out</option>
                              </select>
                              <select className="nb-input" style={{ width: 115, padding: '2px 4px', fontSize: 11 }} value={getZoneIdForItem(item)} onChange={(e) => moveInventoryItem(item, e.target.value)}>
                                {activeZones.map((z) => (
                                  <option key={z.id} value={z.id}>→ {z.name}</option>
                                ))}
                              </select>
                              <button type="button" className="nb-btn" style={{ padding: '2px 7px', fontSize: 10 }} onClick={() => sendInventoryToDocket(item)}>Docket</button>
                              <button type="button" className="nb-btn danger" style={{ padding: '2px 7px', fontSize: 10 }} onClick={() => deleteInventoryItem(item)}>✕</button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        );
      })()}

      {/* SERVICE MODE */}
      {tab === 'service' && (
        <section className="nb-card dot-grid" style={{ padding: 14, display: 'grid', gap: 14 }}>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'end' }}>
            <label className="mono" style={{ fontSize: 10, fontWeight: 700, flex: 1, minWidth: 190, display: 'grid', gap: 4 }}>
              RECIPE
              <select
                className="nb-input"
                value={selectedRecipeId}
                onChange={(e) => {
                  setSelectedRecipeId(e.target.value);
                  setDoneSteps({});
                }}
              >
                {recipes.map((r) => (
                  <option key={r.id} value={r.id}>{r.title} ({r.version})</option>
                ))}
              </select>
            </label>
            <label className="mono" style={{ fontSize: 10, fontWeight: 700, display: 'grid', gap: 4 }}>
              SERVE TIME
              <input className="nb-input mono" type="time" value={serveTime} onChange={(e) => setServeTime(e.target.value)} />
            </label>
          </div>

          {activeRecipe && (activeRecipe.ingredients || []).length > 0 && (
            <div className="nb-card" style={{ padding: 12 }}>
              <strong className="stamped" style={{ fontSize: 10, color: 'var(--tape)' }}>MISE EN PLACE</strong>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(190px, 1fr))', gap: 4, marginTop: 8, fontSize: 12 }}>
                {activeRecipe.ingredients.map((ing, i) => (
                  <div key={i}>
                    <span className="mono" style={{ fontWeight: 700 }}>{formatQty(ing.qty)} {ing.unit}</span> {ing.name}
                    {ing.prep ? <span style={{ color: 'var(--muted)' }}> ({ing.prep})</span> : ''}
                  </div>
                ))}
              </div>
            </div>
          )}

          {timedSteps.length > 0 ? (
            <div style={{ display: 'grid', gap: 8 }}>
              {timedSteps.map((s) => {
                const isDone = Boolean(doneSteps[s.step_num]);
                return (
                  <label
                    key={s.step_num}
                    className="nb-card"
                    style={{
                      padding: 12,
                      display: 'flex',
                      gap: 10,
                      alignItems: 'flex-start',
                      cursor: 'pointer',
                      opacity: isDone ? 0.55 : 1,
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={isDone}
                      onChange={() => setDoneSteps((prev) => ({ ...prev, [s.step_num]: !isDone }))}
                      style={{ marginTop: 3, width: 17, height: 17 }}
                    />
                    <div style={{ display: 'grid', gap: 2 }}>
                      <strong className="mono" style={{ fontSize: 11, color: 'var(--tape)' }}>
                        {s.clock_start}–{s.clock_end} ({s.duration_mins}m)
                      </strong>
                      <span className={isDone ? 'checked-strike' : ''} style={{ fontSize: 13 }}>{s.text}</span>
                    </div>
                  </label>
                );
              })}
            </div>
          ) : (
            <p style={{ fontSize: 12, color: 'var(--muted)', margin: 0 }}>No timed steps on this recipe yet.</p>
          )}

          <form onSubmit={logCookSession} style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <input className="nb-input" style={{ flex: 1, minWidth: 200 }} value={cookNote} onChange={(e) => setCookNote(e.target.value)} placeholder="Cook's Log note (e.g. cut salt 20%, 2 mins less)..." />
            <button className="nb-btn primary" type="submit">Log Cook</button>
          </form>

          {activeRecipeLogs.length > 0 && (
            <div className="nb-card" style={{ padding: 12, display: 'grid', gap: 6 }}>
              <strong className="stamped" style={{ fontSize: 10, color: 'var(--muted)' }}>PREVIOUS COOK NOTES</strong>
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

              {/* Portion Scaler */}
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

              {/* Add to Plan with Day Picker */}
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', paddingTop: 10, borderTop: '1px solid var(--rule)', alignItems: 'center' }}>
                <input
                  type="date"
                  className="nb-input"
                  style={{ width: 145, padding: '6px 8px', fontSize: 12 }}
                  value={viewPlanDate}
                  onChange={(e) => setViewPlanDate(e.target.value)}
                />
                <button className="nb-btn" onClick={() => addToPlan(viewingRecipe, 'shared', viewPlanDate, viewPortions)}>+ Shared</button>
                <button className="nb-btn" onClick={() => addToPlan(viewingRecipe, 'kids', viewPlanDate, viewPortions)}>+ Kids</button>
                <button
                  className="nb-btn primary"
                  onClick={() => {
                    setSelectedRecipeId(viewingRecipe.id);
                    setDoneSteps({});
                    setViewingRecipe(null);
                    setTab('service');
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

      {/* Mobile Sticky Bottom Nav */}
      <nav className="bottom-nav">
        <button className={tab === 'archive' ? 'active' : ''} onClick={() => setTab('archive')}>
          <span>Archive</span>
          <span>{recipes.length}</span>
        </button>
        <button className={tab === 'plan' ? 'active' : ''} onClick={() => setTab('plan')}>
          <span>Plan</span>
          <span>{plan.length}</span>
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

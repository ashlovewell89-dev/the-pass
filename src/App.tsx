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

function formatLocalDateISO(offsetDays = 0): string {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function formatDayLabel(isoDate: string): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(y, (m || 1) - 1, d || 1);
  return dt.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
}

export function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [authReady, setAuthReady] = useState(false);

  const [household, setHousehold] = useState<Household | null>(null);
  const [newHouseholdName, setNewHouseholdName] = useState('Our Kitchen');
  const [tab, setTab] = useState<Tab>('archive');

  const [recipes, setRecipes] = useState<Recipe[]>([]);
  const [zones, setZones] = useState<StorageZone[]>([]);
  const [inventory, setInventory] = useState<InventoryItem[]>([]);
  const [docket, setDocket] = useState<DocketItem[]>([]);
  const [plan, setPlan] = useState<PlanEntry[]>([]);
  const [calEvents, setCalEvents] = useState<Array<{ date: string; start_time: string; summary: string; impacts_dinner: boolean }>>([]);

  // Quick capture & drafting states
  const [captureInput, setCaptureInput] = useState('');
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

  // Plan inline off-menu inputs keyed by date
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
    const [hhRes, zoneRes, recRes, invRes, docRes, planRes] = await Promise.all([
      supabase.from('households').select('*').eq('id', hid).single(),
      supabase.from('storage_zones').select('*').eq('household_id', hid).order('sort_order').order('name'),
      supabase.from('recipes').select('*').eq('household_id', hid).order('created_at', { ascending: false }),
      supabase.from('inventory_items').select('*').eq('household_id', hid).order('name'),
      supabase.from('docket_items').select('*').eq('household_id', hid).order('aisle'),
      supabase.from('meal_plan_entries').select('*').eq('household_id', hid).order('plan_date'),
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
      .on('postgres_changes', { event: '*', schema: 'public', table: 'storage_zones' }, () => {
        loadHouseholdAndData(session.user.id);
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'docket_items' }, () => {
        loadHouseholdAndData(session.user.id);
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'meal_plan_entries' }, () => {
        loadHouseholdAndData(session.user.id);
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'inventory_items' }, () => {
        loadHouseholdAndData(session.user.id);
      })
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [session?.user?.id]);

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
      setStatusMsg('Household created! Share your Household ID with Lauren to link her account.');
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
      await loadHouseholdAndData(session.user!.id);
      setStatusMsg(`Saved "${saved.title}". Tap SKETCH on the card to draw it.`);
    } catch (e: any) {
      setStatusMsg(e?.message || 'Capture failed');
    } finally {
      setBusy(null);
    }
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
      await loadHouseholdAndData(session.user!.id);
      setStatusMsg(`Sketch cached for "${recipe.title}".`);
    } catch (e: any) {
      setStatusMsg(e?.message || 'Sketch failed');
    } finally {
      setBusy(null);
    }
  }

  async function addToPlan(recipe: Recipe, streamId: PlanStream) {
    if (!household) return;
    const today = formatLocalDateISO(0);
    await supabase.from('meal_plan_entries').insert({
      household_id: household.id,
      plan_date: today,
      stream_id: streamId,
      recipe_id: recipe.id,
      portions: streamId === 'kids' ? 3 : 2,
      serve_time: '19:30',
    });

    const rows = (recipe.ingredients || []).map((ing) => ({
      household_id: household.id,
      week_start: today,
      name: ing.name,
      qty: ing.qty,
      unit: ing.unit,
      aisle: ing.aisle || 'Other',
      is_pantry: Boolean(ing.is_pantry),
      checked: false,
      source: 'plan',
    }));
    if (rows.length) await supabase.from('docket_items').insert(rows);

    await loadHouseholdAndData(session.user!.id);
    setStatusMsg(`Added "${recipe.title}" (${streamId.toUpperCase()}) to plan & docket.`);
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
    await loadHouseholdAndData(session.user!.id);
    setStatusMsg(`Added "${title}" to ${formatDayLabel(isoDate)}.`);
  }

  async function removePlanEntry(entryId: string) {
    await supabase.from('meal_plan_entries').delete().eq('id', entryId);
    if (session?.user?.id) await loadHouseholdAndData(session.user.id);
  }

  async function runDraftMyWeek() {
    if (!household) return;
    setBusy('Drafting your week with Gemini...');
    try {
      const dates = Array.from({ length: 7 }, (_, i) => formatLocalDateISO(i));
      const { data, error } = await supabase.functions.invoke('draft-week', {
        body: { weekDates: dates, recipes, inventory, calendarEvents: calEvents },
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
      await loadHouseholdAndData(session.user!.id);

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
  const day = dt.getDay(); // 0 = Sun, 1 = Mon, ...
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
    const targetDate = upcomingDates.includes(todayISO) ? todayISO : upcomingDates[0];
    await supabase.from('meal_plan_entries').insert({
      household_id: household.id,
      plan_date: targetDate,
      stream_id: streamId,
      recipe_id: recipe.id,
      portions: streamId === 'kids' ? 3 : 2,
      serve_time: '19:30',
    });

    const rows = (recipe.ingredients || []).map((ing) => ({
      household_id: household.id,
      week_start: weekStartISO,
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
    setStatusMsg(`Added "${recipe.title}" (${streamId.toUpperCase()}) to ${formatDayLabel(targetDate)} & docket.`);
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
      await loadHouseholdAndData(session.user!.id);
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
    await loadHouseholdAndData(session.user!.id);
  }

  async function renameZone(zone: StorageZone, name: string) {
    const trimmed = name.trim();
    if (!trimmed || trimmed === zone.name) return;
    await supabase.from('storage_zones').update({ name: trimmed }).eq('id', zone.id);
    await loadHouseholdAndData(session.user!.id);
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
    await loadHouseholdAndData(session.user!.id);
  }

  async function toggleArchiveZone(zone: StorageZone) {
    await supabase.from('storage_zones').update({ archived: !zone.archived }).eq('id', zone.id);
    await loadHouseholdAndData(session.user!.id);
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
    await loadHouseholdAndData(session.user!.id);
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
    await loadHouseholdAndData(session.user!.id);
  }

  async function toggleDocket(item: DocketItem) {
    await supabase.from('docket_items').update({ checked: !item.checked }).eq('id', item.id);
    await loadHouseholdAndData(session.user!.id);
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
    setStatusMsg(`Logged cook session for "${rec?.title}".`);
  }

  const activeZones = useMemo(() => zones.filter((z) => !z.archived), [zones]);

  const activeRecipe = useMemo(
    () => recipes.find((r) => r.id === selectedRecipeId) || recipes[0] || null,
    [recipes, selectedRecipeId]
  );

  const timedSteps = useMemo(() => {
    if (!activeRecipe?.steps?.length) return [];
    return buildServeTimeSchedule(activeRecipe.steps, serveTime);
  }, [activeRecipe, serveTime]);

  if (!authReady) return <div style={{ padding: 24 }}>Loading...</div>;
  if (!session) return <AuthGate />;

  if (!household) {
    return (
      <div style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', padding: 16 }}>
        <div className="nb-card" style={{ width: '100%', maxWidth: 460, padding: 24 }}>
          <div className="tape-tag" style={{ marginBottom: 10 }}>STEP 1 // HOUSEHOLD</div>
          <h2 style={{ margin: '0 0 8px' }}>Create Your Kitchen</h2>
          <p style={{ fontSize: 12, color: 'var(--muted)' }}>
            Logged in as <strong>{session.user.email}</strong>. Your User ID is:{' '}
            <code style={{ userSelect: 'all' }}>{session.user.id}</code>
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
          <p style={{ fontSize: 11, color: 'var(--muted)', marginTop: 14 }}>
            To link Lauren: have her sign up, then in Supabase Table Editor → <code>household_members</code> add her UID with your Household ID.
          </p>
        </div>
      </div>
    );
  }

  const visibleDocket = docket.filter((d) => (hidePantry ? !d.is_pantry : true));
  const currentWeekMonday = getMondayOfWeek(todayISO);

  return (
    <div style={{ maxWidth: 980, margin: '0 auto', padding: 16 }}>
      <header className="nb-card" style={{ padding: 16, marginBottom: 14, display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: 12, alignItems: 'center' }}>
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <h1 style={{ margin: 0, fontSize: 26 }}>THE PASS</h1>
            <span className="tape-tag">{household.name}</span>
          </div>
          <div style={{ fontSize: 11, color: 'var(--muted)', marginTop: 4 }}>
            ID: <span style={{ userSelect: 'all' }}>{household.id}</span>
          </div>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button className="nb-btn tape" onClick={runDraftMyWeek} disabled={Boolean(busy)}>
            ★ Draft W{weekInfo.week}
          </button>
          <button className="nb-btn" onClick={() => supabase.auth.signOut()}>
            Sign Out
          </button>
        </div>
      </header>

      {busy && (
        <div className="nb-card" style={{ padding: 10, marginBottom: 12, background: '#DCE8DE', fontSize: 12 }}>
          {busy}
        </div>
      )}
      {statusMsg && (
        <div className="nb-card" style={{ padding: 10, marginBottom: 12, fontSize: 12, display: 'flex', justifyContent: 'space-between', gap: 8 }}>
          <span>{statusMsg}</span>
          <button className="nb-btn" style={{ padding: '2px 8px' }} onClick={() => setStatusMsg(null)}>✕</button>
        </div>
      )}

      <nav style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 14 }}>
        {(['archive', 'plan', 'docket', 'inventory', 'service'] as Tab[]).map((t) => (
          <button
            key={t}
            className={`nb-btn ${tab === t ? 'primary' : ''}`}
            onClick={() => setTab(t)}
          >
            {t === 'archive' && `Archive (${recipes.length})`}
            {t === 'plan' && `Plan (${plan.length})`}
            {t === 'docket' && `Docket (${visibleDocket.filter((i) => !i.checked).length})`}
            {t === 'inventory' && `Zones (${inventory.length})`}
            {t === 'service' && 'Service Mode'}
          </button>
        ))}
      </nav>

      {tab === 'archive' && (
        <section style={{ display: 'grid', gap: 14 }}>
          <form className="nb-card" style={{ padding: 14, display: 'flex', gap: 8, flexWrap: 'wrap' }} onSubmit={handleCaptureRecipe}>
            <input
              className="nb-input"
              style={{ flex: 1, minWidth: 240 }}
              value={captureInput}
              onChange={(e) => setCaptureInput(e.target.value)}
              placeholder="Paste a recipe URL or type/dictate ingredients & method..."
            />
            <button className="nb-btn primary" type="submit" disabled={Boolean(busy)}>
              + Capture Spec
            </button>
          </form>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', gap: 14 }}>
            {recipes.map((r) => (
              <article key={r.id} className="nb-card" style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 10 }}>
                {r.sketch_url ? (
                  <img
                    src={r.sketch_url}
                    alt={r.title}
                    style={{ width: '100%', height: 180, objectFit: 'cover', border: '1.5px solid #181816' }}
                  />
                ) : (
                  <div style={{ height: 120, border: '1.5px dashed #181816', display: 'grid', placeItems: 'center', fontSize: 11, color: 'var(--muted)' }}>
                    NO SKETCH CACHED
                  </div>
                )}
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8 }}>
                  <h3 style={{ margin: 0, fontSize: 17 }}>{r.title}</h3>
                  <span className="tape-tag">{r.version}</span>
                </div>
                <div style={{ fontSize: 11, color: 'var(--muted)' }}>
                  ACTIVE {r.active_mins}m · TOTAL {r.total_mins}m · {r.base_portions}p
                </div>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 'auto' }}>
                  <button className="nb-btn" onClick={() => generateSketch(r)} disabled={Boolean(busy)}>
                    {r.sketch_url ? '↻ Re-Sketch' : '✎ Sketch'}
                  </button>
                  <button className="nb-btn" onClick={() => addToPlan(r, 'shared')}>+ Shared</button>
                  <button className="nb-btn" onClick={() => addToPlan(r, 'kids')}>+ Kids</button>
                  <button
                    className="nb-btn primary"
                    onClick={() => {
                      setSelectedRecipeId(r.id);
                      setTab('service');
                    }}
                  >
                    Serve
                  </button>
                </div>
              </article>
            ))}
          </div>
        </section>
      )}

      {tab === 'plan' && (
        <section style={{ display: 'grid', gap: 14 }}>
          <div className="nb-card" style={{ padding: 12, display: 'flex', flexWrap: 'wrap', gap: 10, justifyContent: 'space-between', alignItems: 'center' }}>
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <strong style={{ fontSize: 15 }}>W{weekInfo.week} · {weekInfo.year}</strong>
                <span className="tape-tag">
                  {formatDayWithYear(upcomingDates[0])} – {formatDayWithYear(upcomingDates[6])}
                </span>
              </div>
              <div style={{ fontSize: 11, color: 'var(--muted)', marginTop: 2 }}>
                {plan.filter((p) => upcomingDates.includes(p.plan_date)).length} meal(s) planned this week
              </div>
            </div>

            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
              <button
                type="button"
                className="nb-btn"
                onClick={() => setWeekStartISO(addDaysISO(weekStartISO, -7))}
              >
                ← Prev
              </button>
              <button
                type="button"
                className={`nb-btn ${weekStartISO === currentWeekMonday ? 'primary' : ''}`}
                onClick={() => setWeekStartISO(currentWeekMonday)}
              >
                This Week
              </button>
              <button
                type="button"
                className="nb-btn"
                onClick={() => setWeekStartISO(addDaysISO(weekStartISO, 7))}
              >
                Next →
              </button>
              <input
                type="date"
                className="nb-input"
                style={{ width: 150, padding: '5px 8px', fontSize: 12 }}
                value={weekStartISO}
                onChange={(e) => {
                  if (e.target.value) setWeekStartISO(getMondayOfWeek(e.target.value));
                }}
                title="Jump to any date's week"
              />
            </div>
          </div>

          {calEvents.length > 0 && (
            <div className="nb-card" style={{ padding: 12 }}>
              <strong style={{ fontSize: 11 }}>GOOGLE CALENDAR EVENTS (DINNER IMPACT)</strong>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 8 }}>
                {calEvents.map((ev, i) => (
                  <span
                    key={i}
                    style={{
                      fontSize: 11,
                      padding: '3px 8px',
                      border: '1px solid #181816',
                      background: ev.impacts_dinner ? '#C83E2B' : '#FAF8F4',
                      color: ev.impacts_dinner ? '#fff' : '#181816',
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
              const dayEvents = calEvents.filter((ev) => ev.date === isoDate);
              const streamChoice = offMenuStreams[isoDate] || 'shared';

              return (
                <div key={isoDate} className="nb-card" style={{ padding: 12, display: 'grid', gap: 8 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <strong style={{ fontSize: 14 }}>{formatDayLabel(isoDate)}</strong>
                      {isoDate === todayISO && <span className="tape-tag">TODAY</span>}
                      <span style={{ fontSize: 11, color: 'var(--muted)' }}>{isoDate}</span>
                    </div>
                    {dayEvents.some((e) => e.impacts_dinner) && (
                      <span style={{ fontSize: 11, padding: '2px 7px', background: '#C83E2B', color: '#fff', border: '1px solid #181816' }}>
                        Dinner impact
                      </span>
                    )}
                  </div>

                  {dayEntries.length === 0 ? (
                    <div style={{ fontSize: 12, color: 'var(--muted)' }}>Open / Off-menu</div>
                  ) : (
                    <div style={{ display: 'grid', gap: 6 }}>
                      {dayEntries.map((p) => {
                        const rec = recipes.find((r) => r.id === p.recipe_id);
                        return (
                          <div key={p.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, borderBottom: '1px solid #e2ddd2', paddingBottom: 4, fontSize: 12 }}>
                            <div>
                              <span className="tape-tag">{String(p.stream_id).toUpperCase()}</span>{' '}
                              <strong>{rec?.title || p.off_menu_title || 'Meal'}</strong>{' '}
                              {p.is_leftover_chain && <span>(LEFTOVER)</span>}
                            </div>
                            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                              <span>{p.portions}p</span>
                              <button
                                type="button"
                                className="nb-btn"
                                style={{ padding: '1px 6px', fontSize: 11 }}
                                onClick={() => removePlanEntry(p.id)}
                                title="Remove from plan"
                              >
                                ✕
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 2 }}>
                    <input
                      className="nb-input"
                      style={{ flex: 1, minWidth: 160, padding: '5px 8px', fontSize: 12 }}
                      value={offMenuInputs[isoDate] || ''}
                      onChange={(e) => setOffMenuInputs((prev) => ({ ...prev, [isoDate]: e.target.value }))}
                      placeholder="Add off-menu meal (e.g. Leftover curry, Pub)"
                    />
                    <select
                      className="nb-input"
                      style={{ width: 105, padding: '5px 6px', fontSize: 12 }}
                      value={streamChoice}
                      onChange={(e) => setOffMenuStreams((prev) => ({ ...prev, [isoDate]: e.target.value as PlanStream }))}
                    >
                      <option value="shared">Shared</option>
                      <option value="us">Us</option>
                      <option value="kids">Kids</option>
                    </select>
                    <button
                      type="button"
                      className="nb-btn"
                      style={{ padding: '5px 10px', fontSize: 12 }}
                      onClick={() => addOffMenuEntry(isoDate)}
                    >
                      + Add
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {tab === 'docket' && (
        <section style={{ display: 'grid', gap: 14 }}>
          <form className="nb-card" style={{ padding: 12, display: 'flex', gap: 8, flexWrap: 'wrap' }} onSubmit={addDocketItem}>
            <input className="nb-input" style={{ flex: 1, minWidth: 180 }} value={docketName} onChange={(e) => setDocketName(e.target.value)} placeholder="Add item to docket..." />
            <select className="nb-input" style={{ width: 150 }} value={docketAisle} onChange={(e) => setDocketAisle(e.target.value)}>
              <option>Produce</option>
              <option>Meat &amp; Fish</option>
              <option>Dairy</option>
              <option>Bakery</option>
              <option>Pantry</option>
              <option>Household</option>
            </select>
            <button className="nb-btn primary" type="submit">+ Add</button>
            <button type="button" className="nb-btn" onClick={() => setHidePantry((v) => !v)}>
              {hidePantry ? 'Show Pantry' : 'Hide Pantry'}
            </button>
          </form>

          <div className="docket">
            <div style={{ textAlign: 'center', borderBottom: '1.5px dashed #181816', paddingBottom: 8, marginBottom: 10 }}>
              <strong className="stamped">KITCHEN DOCKET // LIVE SYNC</strong>
            </div>
            {visibleDocket.map((item) => (
              <div key={item.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '6px 0', borderBottom: '1px dotted #aaa', fontSize: 13 }}>
                <label style={{ display: 'flex', gap: 8, alignItems: 'center', cursor: 'pointer', flex: 1 }}>
                  <input type="checkbox" checked={item.checked} onChange={() => toggleDocket(item)} />
                  <span className={item.checked ? 'checked-strike' : ''}>
                    {item.qty ? `${item.qty}${item.unit || ''} ` : ''}{item.name}
                  </span>
                </label>
                <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                  <span style={{ fontSize: 10, color: 'var(--muted)' }}>{item.aisle}</span>
                  <a
                    href={`https://www.tesco.com/groceries/en-GB/search?query=${encodeURIComponent(item.name)}`}
                    target="_blank"
                    rel="noreferrer"
                    style={{ fontSize: 10, color: '#181816' }}
                  >
                    TESCO
                  </a>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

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
        const zonesToShow = selectedZoneFilter === 'all'
          ? activeZones
          : activeZones.filter((z) => z.id === selectedZoneFilter);

        return (
          <section style={{ display: 'grid', gap: 14 }}>
            <form className="nb-card" style={{ padding: 12, display: 'flex', gap: 8, flexWrap: 'wrap' }} onSubmit={addInventoryItem}>
              <input className="nb-input" style={{ flex: 1, minWidth: 180 }} value={invName} onChange={(e) => setInvName(e.target.value)} placeholder="Item (e.g. Miso Ragù, Coriander)" />
              <select className="nb-input" style={{ width: 170 }} value={invZoneId} onChange={(e) => setInvZoneId(e.target.value)}>
                {activeZones.map((z) => (
                  <option key={z.id} value={z.id}>{z.name}</option>
                ))}
              </select>
              <select className="nb-input" style={{ width: 130 }} value={invStatus} onChange={(e) => setInvStatus(e.target.value as any)}>
                <option value="fresh">fresh</option>
                <option value="use_soon">use_soon</option>
                <option value="stocked">stocked</option>
                <option value="low">low</option>
                <option value="out">out</option>
              </select>
              <input className="nb-input" style={{ width: 70 }} value={invQty} onChange={(e) => setInvQty(e.target.value)} />
              <button className="nb-btn tape" type="submit">+ Stash</button>
              <button type="button" className="nb-btn" onClick={() => setShowZoneManager((v) => !v)}>
                {showZoneManager ? 'Done Zones' : 'Manage Zones'}
              </button>
            </form>

            {showZoneManager && (
              <div className="nb-card" style={{ padding: 14, display: 'grid', gap: 10 }}>
                <h3 style={{ margin: 0, fontSize: 15 }}>Storage Zones (Fridges, Freezers &amp; Cupboards)</h3>
                <form onSubmit={addZone} style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <input
                    className="nb-input"
                    style={{ flex: 1, minWidth: 180 }}
                    value={newZoneName}
                    onChange={(e) => setNewZoneName(e.target.value)}
                    placeholder="e.g. Garage Freezer, Drinks Fridge, Spice Cupboard"
                  />
                  <select className="nb-input" style={{ width: 140 }} value={newZoneKind} onChange={(e) => setNewZoneKind(e.target.value as ZoneKind)}>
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
                    <div key={z.id} style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                      <input
                        className="nb-input"
                        style={{ flex: 1, minWidth: 160 }}
                        defaultValue={z.name}
                        onBlur={(e) => renameZone(z, e.target.value)}
                      />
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
              <div className="nb-card" style={{ padding: 10, display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', background: '#FDF3E7' }}>
                <strong style={{ fontSize: 11 }}>USE SOON / LOW:</strong>
                {attentionItems.map((i) => (
                  <button
                    key={i.id}
                    type="button"
                    className="nb-btn"
                    style={{ fontSize: 11, padding: '2px 8px' }}
                    onClick={() => sendInventoryToDocket(i)}
                    title="Click to add to Docket"
                  >
                    {i.name} ({i.status}) → Docket
                  </button>
                ))}
              </div>
            )}

            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              <button
                type="button"
                className={`nb-btn ${selectedZoneFilter === 'all' ? 'primary' : ''}`}
                onClick={() => setSelectedZoneFilter('all')}
              >
                All ({inventory.length})
              </button>
              {activeZones.map((z) => {
                const count = inventory.filter((i) => getZoneIdForItem(i) === z.id).length;
                return (
                  <button
                    key={z.id}
                    type="button"
                    className={`nb-btn ${selectedZoneFilter === z.id ? 'primary' : ''}`}
                    onClick={() => setSelectedZoneFilter(z.id)}
                  >
                    {z.name} ({count})
                  </button>
                );
              })}
              <input
                className="nb-input"
                style={{ marginLeft: 'auto', minWidth: 180, flex: '1 1 180px', maxWidth: 260 }}
                value={invSearch}
                onChange={(e) => setInvSearch(e.target.value)}
                placeholder="Search items..."
              />
            </div>

            <div style={{ display: 'grid', gap: 12 }}>
              {zonesToShow.map((zone) => {
                const items = filteredInventory.filter((i) => getZoneIdForItem(i) === zone.id);
                return (
                  <div key={zone.id} className="nb-card" style={{ padding: 12 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                      <h3 style={{ margin: 0, fontSize: 15 }}>{zone.name}</h3>
                      <span className="tape-tag">{items.length}</span>
                    </div>

                    {items.length === 0 ? (
                      <div style={{ fontSize: 12, color: 'var(--muted)', padding: '6px 0' }}>
                        {query ? 'No matching items in this zone.' : 'Nothing stashed here yet.'}
                      </div>
                    ) : (
                      <div style={{ display: 'grid', gap: 6 }}>
                        {items.map((item) => (
                          <div
                            key={item.id}
                            style={{
                              display: 'flex',
                              flexWrap: 'wrap',
                              gap: 8,
                              alignItems: 'center',
                              justifyContent: 'space-between',
                              padding: '6px 0',
                              borderBottom: '1px solid #e2ddd2',
                              fontSize: 12,
                            }}
                          >
                            <strong style={{ minWidth: 140, flex: 1 }}>{item.name}</strong>
                            <div style={{ display: 'flex', gap: 4, alignItems: 'center', flexWrap: 'wrap' }}>
                              <button type="button" className="nb-btn" style={{ padding: '2px 7px' }} onClick={() => updateInventoryQty(item, -1)}>−</button>
                              <span style={{ minWidth: 22, textAlign: 'center' }}>{item.quantity ?? 1}</span>
                              <button type="button" className="nb-btn" style={{ padding: '2px 7px' }} onClick={() => updateInventoryQty(item, 1)}>+</button>

                              <select
                                className="nb-input"
                                style={{ width: 105, padding: '2px 4px', fontSize: 11 }}
                                value={item.status}
                                onChange={(e) => updateInventoryStatus(item, e.target.value as InventoryItem['status'])}
                              >
                                <option value="fresh">fresh</option>
                                <option value="use_soon">use_soon</option>
                                <option value="stocked">stocked</option>
                                <option value="low">low</option>
                                <option value="out">out</option>
                              </select>

                              <select
                                className="nb-input"
                                style={{ width: 125, padding: '2px 4px', fontSize: 11 }}
                                value={getZoneIdForItem(item)}
                                onChange={(e) => moveInventoryItem(item, e.target.value)}
                              >
                                {activeZones.map((z) => (
                                  <option key={z.id} value={z.id}>→ {z.name}</option>
                                ))}
                              </select>

                              <button type="button" className="nb-btn" style={{ padding: '2px 7px', fontSize: 11 }} onClick={() => sendInventoryToDocket(item)} title="Add to Docket">
                                Docket
                              </button>
                              <button type="button" className="nb-btn" style={{ padding: '2px 7px', fontSize: 11 }} onClick={() => deleteInventoryItem(item)} title="Remove">
                                ✕
                              </button>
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

      {tab === 'service' && (
        <section className="nb-card dot-grid" style={{ padding: 16, display: 'grid', gap: 14 }}>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'end' }}>
            <label style={{ fontSize: 11, fontWeight: 700, flex: 1, minWidth: 200 }}>
              RECIPE
              <select className="nb-input" value={selectedRecipeId} onChange={(e) => setSelectedRecipeId(e.target.value)}>
                {recipes.map((r) => (
                  <option key={r.id} value={r.id}>{r.title} ({r.version})</option>
                ))}
              </select>
            </label>
            <label style={{ fontSize: 11, fontWeight: 700 }}>
              SERVE TIME
              <input className="nb-input" type="time" value={serveTime} onChange={(e) => setServeTime(e.target.value)} />
            </label>
          </div>

          {timedSteps.length > 0 ? (
            <div style={{ display: 'grid', gap: 8 }}>
              {timedSteps.map((s) => (
                <div key={s.step_num} className="nb-card" style={{ padding: 10, display: 'flex', gap: 12, alignItems: 'center' }}>
                  <strong style={{ fontSize: 13, minWidth: 105 }}>{s.clock_start}–{s.clock_end}</strong>
                  <span style={{ fontSize: 13 }}>{s.text}</span>
                </div>
              ))}
            </div>
          ) : (
            <p style={{ fontSize: 12, color: 'var(--muted)' }}>No timed steps on this recipe yet.</p>
          )}

          <form onSubmit={logCookSession} style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <input className="nb-input" style={{ flex: 1 }} value={cookNote} onChange={(e) => setCookNote(e.target.value)} placeholder="Cook's Log note (e.g. cut salt 20%, 2 mins less)..." />
            <button className="nb-btn primary" type="submit">Log Cook</button>
          </form>
        </section>
      )}
    </div>
  );
}

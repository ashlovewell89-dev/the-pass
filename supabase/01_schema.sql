-- ============================================================================
-- THE PASS — Complete Supabase Database Schema & Row Level Security (RLS)
-- Covers: Multi-tenant Households, Recipes, Versioned Cook's Log,
--         3-Zone Inventory (Freezer/Fridge/Cupboard), Multi-Stream Planner,
--         Standing Orders, Thermal Kitchen Docket, & Sketch Storage.
-- ============================================================================

-- Enable UUID extension
create extension if not exists "pgcrypto";

-- 1. HOUSEHOLDS (Multi-tenant root — supports 1 household today, 10,000 tomorrow)
create table public.households (
  id uuid primary key default gen_random_uuid(),
  name text not null default 'Our Kitchen',
  calendar_ics_urls text[] not null default '{}',
  streams jsonb not null default '[
    {"id": "us", "name": "Us", "default_portions": 2},
    {"id": "kids", "name": "Kids", "default_portions": 3}
  ]'::jsonb,
  combined_portions numeric not null default 4,
  created_at timestamptz not null default now()
);

-- 2. HOUSEHOLD MEMBERS (Links auth.users to a household)
create table public.household_members (
  household_id uuid not null references public.households(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  display_name text,
  role text not null default 'member' check (role in ('owner', 'member')),
  joined_at timestamptz not null default now(),
  primary key (household_id, user_id)
);

-- 3. RECIPES (Structured ingredients + timed steps for Serve Mode)
create table public.recipes (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  title text not null,
  description text,
  source_url text,
  version text not null default 'v1.0',
  active_mins int not null default 20,
  total_mins int not null default 35,
  base_portions numeric not null default 2,
  equipment text[] not null default '{}',
  tags text[] not null default '{}',
  is_batch_cookable boolean not null default false,
  -- Structured ingredients: [{qty, unit, name, prep, aisle, is_pantry}]
  ingredients jsonb not null default '[]'::jsonb,
  -- Structured steps: [{step_num, text, duration_mins, active, parallel, ingredient_refs}]
  steps jsonb not null default '[]'::jsonb,
  -- Archived master versions: [{version, archived_at, ingredients, steps, note}]
  version_history jsonb not null default '[]'::jsonb,
  sketch_url text,
  photo_url text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 4. COOK'S LOG (Timestamped iterations, guest hosting log, & Wrapped data)
create table public.cook_logs (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  recipe_id uuid not null references public.recipes(id) on delete cascade,
  cooked_by uuid references auth.users(id) on delete set null,
  cooked_at timestamptz not null default now(),
  recipe_version text not null default 'v1.0',
  notes text,
  cooked_for text[] not null default '{}', -- Guest & Hosting Log e.g. ['Dave', 'Sarah (dairy-free)']
  tweaks_promoted boolean not null default false,
  rating int check (rating between 1 and 5)
);

-- 5. 3-ZONE INVENTORY (Freezer = exact counts, Fridge = traffic light, Cupboard = Kanban)
create table public.inventory_items (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  name text not null,
  zone text not null check (zone in ('freezer', 'fridge', 'cupboard')),
  status text not null default 'stocked' check (status in ('stocked', 'fresh', 'use_soon', 'low', 'out')),
  quantity numeric,
  unit text,
  aisle text default 'Pantry',
  linked_recipe_id uuid references public.recipes(id) on delete set null, -- For frozen batch meals
  added_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 6. MULTI-STREAM WEEKLY PLANNER (Us / Kids / Shared / Off-Menu / Leftover Chains)
create table public.meal_plan_entries (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  plan_date date not null,
  stream_id text not null default 'shared', -- 'us', 'kids', or 'shared'
  recipe_id uuid references public.recipes(id) on delete set null,
  off_menu_title text, -- e.g. 'Fish fingers & peas', 'Takeaway'
  portions numeric not null default 2,
  is_leftover_chain boolean not null default false, -- True = do not double-count on docket
  linked_parent_entry_id uuid references public.meal_plan_entries(id) on delete set null,
  from_freezer_item_id uuid references public.inventory_items(id) on delete set null,
  serve_time time, -- e.g. '19:30' for Service Mode back-timing
  created_at timestamptz not null default now()
);

-- 7. STANDING ORDER (Non-recipe recurring shop staples)
create table public.standing_order_items (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  name text not null,
  qty numeric not null default 1,
  unit text default 'pack',
  aisle text not null default 'Household',
  is_active boolean not null default true
);

-- 8. THERMAL KITCHEN DOCKET (Active live-sync shopping list)
create table public.docket_items (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  week_start date not null,
  name text not null,
  qty numeric,
  unit text,
  aisle text not null default 'Other',
  is_pantry boolean not null default false,
  checked boolean not null default false,
  source text not null default 'plan' check (source in ('plan', 'standing_order', 'inventory_low', 'manual')),
  created_at timestamptz not null default now()
);

-- ============================================================================
-- HELPER FUNCTION & ROW LEVEL SECURITY (RLS)
-- ============================================================================

create or replace function public.is_household_member(target_household_id uuid)
returns boolean
language sql
security definer
stable
as $$
  select exists (
    select 1
    from public.household_members
    where household_id = target_household_id
      and user_id = auth.uid()
  );
$$;

-- Enable RLS & lock down grants on all tables
do $$
declare
  t text;
begin
  foreach t in array array[
    'households', 'household_members', 'recipes', 'cook_logs',
    'inventory_items', 'meal_plan_entries', 'standing_order_items', 'docket_items'
  ] loop
    execute format('alter table public.%I enable row level security;', t);
    execute format('revoke all on table public.%I from anon, authenticated;', t);
    execute format('grant select, insert, update, delete on table public.%I to authenticated;', t);
  end loop;
end $$;

-- Households policies
create policy "Members view own household"
  on public.households for select to authenticated
  using (public.is_household_member(id));

create policy "Authenticated users can create a household"
  on public.households for insert to authenticated
  with check (true);

create policy "Members update own household"
  on public.households for update to authenticated
  using (public.is_household_member(id))
  with check (public.is_household_member(id));

-- Household members policies
create policy "Members view household roster"
  on public.household_members for select to authenticated
  using (public.is_household_member(household_id));

create policy "Users can join/insert own membership"
  on public.household_members for insert to authenticated
  with check (auth.uid() = user_id);

-- Standard household-scoped CRUD policies for all operational tables
do $$
declare
  t text;
begin
  foreach t in array array[
    'recipes', 'cook_logs', 'inventory_items',
    'meal_plan_entries', 'standing_order_items', 'docket_items'
  ] loop
    execute format(
      'create policy "Household select %I" on public.%I for select to authenticated using (public.is_household_member(household_id));',
      t, t
    );
    execute format(
      'create policy "Household insert %I" on public.%I for insert to authenticated with check (public.is_household_member(household_id));',
      t, t
    );
    execute format(
      'create policy "Household update %I" on public.%I for update to authenticated using (public.is_household_member(household_id)) with check (public.is_household_member(household_id));',
      t, t
    );
    execute format(
      'create policy "Household delete %I" on public.%I for delete to authenticated using (public.is_household_member(household_id));',
      t, t
    );
  end loop;
end $$;

-- Enable Supabase Realtime on live-sync tables (Supermarket Docket & Weekly Plan)
alter publication supabase_realtime add table public.docket_items;
alter publication supabase_realtime add table public.meal_plan_entries;
alter publication supabase_realtime add table public.inventory_items;

-- Storage bucket for AI-generated Chef's Notebook sketches
insert into storage.buckets (id, name, public)
values ('sketches', 'sketches', true)
on conflict (id) do nothing;

create policy "Authenticated upload sketches"
  on storage.objects for insert to authenticated
  with check (bucket_id = 'sketches');

create policy "Public read sketches"
  on storage.objects for select to public
  using (bucket_id = 'sketches');

-- THE PASS — v4 Migration: Editable Plan Streams, Prep Tasks, Polished Storage & Scoped Docket
-- Safe to run once (or re-run) in Supabase -> SQL Editor -> New Query -> Run

-- 1. Editable meal-planning streams
CREATE TABLE IF NOT EXISTS public.plan_streams (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id uuid NOT NULL REFERENCES public.households(id) ON DELETE CASCADE,
  name text NOT NULL,
  default_portions integer NOT NULL DEFAULT 2,
  sort_order integer NOT NULL DEFAULT 1,
  archived boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.plan_streams ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.plan_streams TO authenticated, service_role;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'plan_streams' AND policyname = 'Household members manage plan_streams'
  ) THEN
    CREATE POLICY "Household members manage plan_streams"
      ON public.plan_streams FOR ALL
      USING (
        EXISTS (
          SELECT 1 FROM public.household_members hm
          WHERE hm.household_id = plan_streams.household_id AND hm.user_id = auth.uid()
        )
      )
      WITH CHECK (
        EXISTS (
          SELECT 1 FROM public.household_members hm
          WHERE hm.household_id = plan_streams.household_id AND hm.user_id = auth.uid()
        )
      );
  END IF;
END $$;

INSERT INTO public.plan_streams (household_id, name, default_portions, sort_order, archived)
SELECT h.id, s.name, s.default_portions, s.sort_order, false
FROM public.households h
CROSS JOIN (
  VALUES ('Shared', 4, 1), ('Adults', 2, 2), ('Kids', 3, 3)
) AS s(name, default_portions, sort_order)
WHERE NOT EXISTS (
  SELECT 1 FROM public.plan_streams ps WHERE ps.household_id = h.id
);

-- 2. Day-assigned Prep Tasks (e.g. Sunday breakfast prep, defrosting, batch cooking)
CREATE TABLE IF NOT EXISTS public.prep_tasks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id uuid NOT NULL REFERENCES public.households(id) ON DELETE CASCADE,
  prep_date date NOT NULL,
  title text NOT NULL,
  recipe_id uuid REFERENCES public.recipes(id) ON DELETE SET NULL,
  target_time text,
  notes text,
  completed boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_prep_tasks_household_date ON public.prep_tasks (household_id, prep_date);

ALTER TABLE public.prep_tasks ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.prep_tasks TO authenticated, service_role;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'prep_tasks' AND policyname = 'Household members manage prep_tasks'
  ) THEN
    CREATE POLICY "Household members manage prep_tasks"
      ON public.prep_tasks FOR ALL
      USING (
        EXISTS (
          SELECT 1 FROM public.household_members hm
          WHERE hm.household_id = prep_tasks.household_id AND hm.user_id = auth.uid()
        )
      )
      WITH CHECK (
        EXISTS (
          SELECT 1 FROM public.household_members hm
          WHERE hm.household_id = prep_tasks.household_id AND hm.user_id = auth.uid()
        )
      );
  END IF;
END $$;

-- 3. Polished Storage / Inventory columns (expiry date + notes)
ALTER TABLE public.inventory_items ADD COLUMN IF NOT EXISTS expiry_date date;
ALTER TABLE public.inventory_items ADD COLUMN IF NOT EXISTS notes text;

-- 4. Scoped Docket day-tags column
ALTER TABLE public.docket_items ADD COLUMN IF NOT EXISTS notes text;

-- 5. Ensure core table privileges are intact
GRANT SELECT, INSERT, UPDATE, DELETE ON public.recipes TO authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.storage_zones TO authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.inventory_items TO authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.docket_items TO authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.meal_plan_entries TO authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.cook_logs TO authenticated, service_role;

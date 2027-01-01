-- THE PASS — v6 Migration: Recipe Revision History (recipe_versions)
-- Safe to run once (or re-run) in Supabase -> SQL Editor -> New Query -> Run

CREATE TABLE IF NOT EXISTS public.recipe_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id uuid NOT NULL REFERENCES public.households(id) ON DELETE CASCADE,
  recipe_id uuid NOT NULL REFERENCES public.recipes(id) ON DELETE CASCADE,
  version text NOT NULL,
  title text NOT NULL,
  description text,
  active_mins integer NOT NULL DEFAULT 20,
  total_mins integer NOT NULL DEFAULT 35,
  base_portions numeric NOT NULL DEFAULT 2,
  ingredients jsonb NOT NULL DEFAULT '[]'::jsonb,
  steps jsonb NOT NULL DEFAULT '[]'::jsonb,
  change_note text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_recipe_versions_recipe_created
  ON public.recipe_versions (recipe_id, created_at DESC);

ALTER TABLE public.recipe_versions ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.recipe_versions TO authenticated, service_role;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'recipe_versions'
      AND policyname = 'Household members manage recipe_versions'
  ) THEN
    CREATE POLICY "Household members manage recipe_versions"
      ON public.recipe_versions
      FOR ALL
      USING (
        EXISTS (
          SELECT 1 FROM public.household_members hm
          WHERE hm.household_id = recipe_versions.household_id
            AND hm.user_id = auth.uid()
        )
      )
      WITH CHECK (
        EXISTS (
          SELECT 1 FROM public.household_members hm
          WHERE hm.household_id = recipe_versions.household_id
            AND hm.user_id = auth.uid()
        )
      );
  END IF;
END $$;

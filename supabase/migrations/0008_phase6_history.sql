-- Iqra Phase 6 — Source-Grounded Seerah & History Explorer Schema + RLS
-- Source: Iqra_Product_and_Engineering_Specification_v1.docx (§§3.7, 9.3, 13, 14)
-- Applies cleanly on top of 0001..0007. Do NOT rerun earlier migrations.
--
-- SECURITY INVARIANTS:
--   1. RLS enabled on public.history_entries — strictly owner-only (auth.uid() = owner_id).
--   2. Raw camera images, OCR images, and API keys are NEVER stored in Supabase.
--   3. Every historical entry preserves source attribution, confidence level, and
--      separately structured conflicting reports (never flattened into one narrative).

CREATE TABLE IF NOT EXISTS public.history_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  entry_type text NOT NULL CHECK (entry_type IN ('event', 'person', 'place')),
  period_key text NOT NULL CHECK (period_key IN ('pre_prophethood', 'makkan', 'madinan', 'later_history')),
  sort_order integer NOT NULL DEFAULT 100,
  title text NOT NULL CHECK (char_length(trim(title)) > 0),
  title_ur text,
  date_label text NOT NULL DEFAULT '',
  summary text NOT NULL DEFAULT '',
  summary_ur text,
  confidence text NOT NULL DEFAULT 'user_notes' CHECK (confidence IN (
    'established_event',
    'approximate_date',
    'disputed_details',
    'user_notes'
  )),
  sources jsonb NOT NULL DEFAULT '[]'::jsonb,
  conflicting_reports jsonb NOT NULL DEFAULT '[]'::jsonb,
  related_people text[] NOT NULL DEFAULT '{}',
  related_places text[] NOT NULL DEFAULT '{}',
  linked_book_id text,
  linked_vault_item_id text,
  language text NOT NULL DEFAULT 'en' CHECK (language IN ('en', 'ur', 'ar', 'mixed')),
  visibility text NOT NULL DEFAULT 'private' CHECK (visibility = 'private'),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

DROP TRIGGER IF EXISTS history_entries_updated_at ON public.history_entries;
CREATE TRIGGER history_entries_updated_at
  BEFORE UPDATE ON public.history_entries
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE INDEX IF NOT EXISTS history_entries_owner_order_idx
  ON public.history_entries(owner_id, sort_order ASC, created_at ASC);
CREATE INDEX IF NOT EXISTS history_entries_owner_period_idx
  ON public.history_entries(owner_id, period_key);

ALTER TABLE public.history_entries ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS history_entries_all_own ON public.history_entries;
CREATE POLICY history_entries_all_own ON public.history_entries
  FOR ALL USING (auth.uid() = owner_id)
  WITH CHECK (auth.uid() = owner_id AND visibility = 'private');

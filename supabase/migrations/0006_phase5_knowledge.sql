-- Iqra Phase 5 Knowledge Vault, What We Learned & Flashcards Schema + RLS
-- Source: Iqra_Product_and_Engineering_Specification_v1.docx (§§3.4, 3.6, 9.1, 9.2, 9.3, 12, 14)
-- SECURITY INVARIANTS:
--   1. RLS enabled on EVERY Phase 5 table.
--   2. Strictly owner-only (auth.uid() = owner_id) in Phase 5 — private Vault items, reflections,
--      learning recaps, and flashcards are NEVER exposed to other users or room members automatically.
--   3. API keys and complete book files are NEVER stored here.
-- NOTE: Run once in Supabase SQL Editor on top of 0001..0005. Verify with supabase/tests/phase5_rls_sql_editor.sql.

-- 1. knowledge_items (central searchable vault)
CREATE TABLE IF NOT EXISTS public.knowledge_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  source_type text NOT NULL
    CHECK (source_type IN ('explanation', 'note', 'reflection', 'recap', 'term', 'reference')),
  source_id text,
  book_id text,
  book_title text,
  chapter_label text,
  locator_type text
    CHECK (locator_type IS NULL OR locator_type IN ('pdf_page', 'epub_cfi', 'physical_page')),
  locator_value text,
  room_id text,
  room_name text,
  title text NOT NULL DEFAULT '',
  body text NOT NULL CHECK (char_length(trim(body)) > 0),
  topic_tags text[] NOT NULL DEFAULT '{}',
  language text NOT NULL DEFAULT 'en'
    CHECK (language IN ('en', 'ur', 'ar', 'mixed')),
  provenance_label text NOT NULL DEFAULT 'PERSONAL NOTE',
  searchable_text text NOT NULL DEFAULT '',
  visibility text NOT NULL DEFAULT 'private'
    CHECK (visibility = 'private'),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 2. learning_recaps (What We Learned structured entries)
CREATE TABLE IF NOT EXISTS public.learning_recaps (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  room_id text,
  book_id text,
  book_title text,
  chapter_label text,
  locator_type text
    CHECK (locator_type IS NULL OR locator_type IN ('pdf_page', 'epub_cfi', 'physical_page')),
  locator_value text,
  title text NOT NULL DEFAULT '',
  what_happened text NOT NULL DEFAULT '',
  what_we_learned text NOT NULL DEFAULT '',
  nasiha text NOT NULL DEFAULT '',
  practical_actions text NOT NULL DEFAULT '',
  questions_to_investigate text NOT NULL DEFAULT '',
  our_reflections text NOT NULL DEFAULT '',
  approval_status text NOT NULL DEFAULT 'approved'
    CHECK (approval_status IN ('draft', 'approved')),
  ai_generated boolean NOT NULL DEFAULT false,
  ai_model text,
  ai_warnings text,
  language text NOT NULL DEFAULT 'en'
    CHECK (language IN ('en', 'ur', 'ar', 'mixed')),
  visibility text NOT NULL DEFAULT 'private'
    CHECK (visibility = 'private'),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 3. flashcards (simple transparent spaced repetition — no streaks/rankings)
CREATE TABLE IF NOT EXISTS public.flashcards (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  source_type text,
  source_id text,
  book_id text,
  book_title text,
  chapter_label text,
  locator_type text
    CHECK (locator_type IS NULL OR locator_type IN ('pdf_page', 'epub_cfi', 'physical_page')),
  locator_value text,
  question text NOT NULL CHECK (char_length(trim(question)) > 0),
  answer text NOT NULL CHECK (char_length(trim(answer)) > 0),
  card_type text NOT NULL DEFAULT 'flashcard'
    CHECK (card_type IN ('flashcard', 'comprehension')),
  provenance_label text NOT NULL DEFAULT 'USER APPROVED',
  difficulty text NOT NULL DEFAULT 'good'
    CHECK (difficulty IN ('again', 'hard', 'good', 'easy')),
  reps integer NOT NULL DEFAULT 0 CHECK (reps >= 0),
  lapses integer NOT NULL DEFAULT 0 CHECK (lapses >= 0),
  ease_factor double precision NOT NULL DEFAULT 2.5 CHECK (ease_factor >= 1.3),
  interval_days integer NOT NULL DEFAULT 0 CHECK (interval_days >= 0),
  next_review_at timestamptz NOT NULL DEFAULT now(),
  last_reviewed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Updated-at triggers
DROP TRIGGER IF EXISTS knowledge_items_updated_at ON public.knowledge_items;
CREATE TRIGGER knowledge_items_updated_at BEFORE UPDATE ON public.knowledge_items
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS learning_recaps_updated_at ON public.learning_recaps;
CREATE TRIGGER learning_recaps_updated_at BEFORE UPDATE ON public.learning_recaps
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS flashcards_updated_at ON public.flashcards;
CREATE TRIGGER flashcards_updated_at BEFORE UPDATE ON public.flashcards
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Indexes (Spec §9.2)
CREATE INDEX IF NOT EXISTS knowledge_items_owner_updated_idx
  ON public.knowledge_items(owner_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS knowledge_items_owner_tags_idx
  ON public.knowledge_items USING GIN(topic_tags);
CREATE INDEX IF NOT EXISTS learning_recaps_owner_updated_idx
  ON public.learning_recaps(owner_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS flashcards_due_idx
  ON public.flashcards(owner_id, next_review_at ASC);

-- Enable Row Level Security on EVERY Phase 5 table
ALTER TABLE public.knowledge_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.learning_recaps ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.flashcards ENABLE ROW LEVEL SECURITY;

-- Strictly owner-only RLS policies
CREATE POLICY knowledge_items_all_own ON public.knowledge_items
  FOR ALL USING (auth.uid() = owner_id)
  WITH CHECK (auth.uid() = owner_id AND visibility = 'private');

CREATE POLICY learning_recaps_all_own ON public.learning_recaps
  FOR ALL USING (auth.uid() = owner_id)
  WITH CHECK (auth.uid() = owner_id AND visibility = 'private');

CREATE POLICY flashcards_all_own ON public.flashcards
  FOR ALL USING (auth.uid() = owner_id)
  WITH CHECK (auth.uid() = owner_id);

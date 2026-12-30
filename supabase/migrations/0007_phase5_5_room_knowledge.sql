-- Iqra Phase 5.5 — Collaborative Room Knowledge Schema & RLS
-- Source: Iqra_Product_and_Engineering_Specification_v1.docx (§§3.2–3.6, 4.2, 9.3, 10.2, 13.3)
-- Applies cleanly on top of 0001..0006. Do NOT rerun earlier migrations.
--
-- DESIGN:
--   1. Reuses public.room_shared_items (zero duplicate shared-content tables).
--   2. Adds public.room_study_collections for optional chapter / session / topic grouping.
--   3. Preserves strict privacy boundary: NO foreign keys or joins to private Vault tables
--      (knowledge_items, notes, learning_recaps, flashcards, voice_transcripts).
--      Every publication is an explicit detached snapshot copy.
--   4. Prevents accidental duplicate publishing via (room_id, author_id, source_digest).
--   5. Only active, non-revoked members can read room knowledge.
--   6. Only the original author can edit or unshare their own published item.
--   7. Private Vault tables are NEVER registered in supabase_realtime.

-- 1. Optional study collections (chapter / session / topic)
CREATE TABLE IF NOT EXISTS public.room_study_collections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id uuid NOT NULL REFERENCES public.reading_rooms(id) ON DELETE CASCADE,
  created_by uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  title text NOT NULL CHECK (char_length(trim(title)) > 0),
  collection_type text NOT NULL DEFAULT 'topic'
    CHECK (collection_type IN ('chapter', 'session', 'topic')),
  description text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

DROP TRIGGER IF EXISTS room_study_collections_updated_at ON public.room_study_collections;
CREATE TRIGGER room_study_collections_updated_at
  BEFORE UPDATE ON public.room_study_collections
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE INDEX IF NOT EXISTS room_study_collections_room_idx
  ON public.room_study_collections(room_id, collection_type, created_at DESC);

-- 2. Extend public.room_shared_items for all collaborative room knowledge types
ALTER TABLE public.room_shared_items
  ADD COLUMN IF NOT EXISTS collection_id uuid REFERENCES public.room_study_collections(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS language text NOT NULL DEFAULT 'en',
  ADD COLUMN IF NOT EXISTS provenance_label text NOT NULL DEFAULT 'SHARED NOTE',
  ADD COLUMN IF NOT EXISTS ai_warnings text,
  ADD COLUMN IF NOT EXISTS source_digest text;

DO $$
DECLARE
  v_conname text;
BEGIN
  -- Expand item_type check constraint cleanly
  SELECT conname INTO v_conname
  FROM pg_constraint
  WHERE conrelid = 'public.room_shared_items'::regclass
    AND contype = 'c'
    AND pg_get_constraintdef(oid) LIKE '%item_type%';

  IF v_conname IS NOT NULL THEN
    EXECUTE format('ALTER TABLE public.room_shared_items DROP CONSTRAINT %I', v_conname);
  END IF;

  ALTER TABLE public.room_shared_items
    ADD CONSTRAINT room_shared_items_item_type_check
    CHECK (item_type IN (
      'note',
      'ai_explanation',
      'reflection',
      'what_we_learned',
      'term',
      'reference',
      'flashcard_deck',
      'comprehension_set'
    ));

  -- Add language check constraint if missing
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'room_shared_items_language_check'
  ) THEN
    ALTER TABLE public.room_shared_items
      ADD CONSTRAINT room_shared_items_language_check
      CHECK (language IN ('en', 'ur', 'ar', 'mixed'));
  END IF;
END;
$$;

-- Prevent duplicate accidental publishing of the same content by the same author in one room
CREATE UNIQUE INDEX IF NOT EXISTS room_shared_items_dedup_idx
  ON public.room_shared_items(room_id, author_id, source_digest)
  WHERE source_digest IS NOT NULL;

CREATE INDEX IF NOT EXISTS room_shared_items_collection_idx
  ON public.room_shared_items(room_id, collection_id, created_at DESC);

CREATE INDEX IF NOT EXISTS room_shared_items_type_idx
  ON public.room_shared_items(room_id, item_type, created_at DESC);

-- 3. Expand room_events event_type check for unshare + collection creation
DO $$
DECLARE
  v_conname text;
BEGIN
  SELECT conname INTO v_conname
  FROM pg_constraint
  WHERE conrelid = 'public.room_events'::regclass
    AND contype = 'c'
    AND pg_get_constraintdef(oid) LIKE '%event_type%';

  IF v_conname IS NOT NULL THEN
    EXECUTE format('ALTER TABLE public.room_events DROP CONSTRAINT %I', v_conname);
  END IF;

  ALTER TABLE public.room_events
    ADD CONSTRAINT room_events_event_type_check
    CHECK (event_type IN (
      'room_created',
      'member_joined',
      'member_left',
      'member_revoked',
      'ownership_transferred',
      'location_updated',
      'item_shared',
      'item_unshared',
      'collection_created',
      'session_recap'
    ));
END;
$$;

-- 4. RLS on room_study_collections
ALTER TABLE public.room_study_collections ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS room_study_collections_select_member ON public.room_study_collections;
DROP POLICY IF EXISTS room_study_collections_insert_member ON public.room_study_collections;
DROP POLICY IF EXISTS room_study_collections_update_author_or_owner ON public.room_study_collections;
DROP POLICY IF EXISTS room_study_collections_delete_author_or_owner ON public.room_study_collections;

CREATE POLICY room_study_collections_select_member ON public.room_study_collections
  FOR SELECT USING (public.is_active_room_member(room_id));

CREATE POLICY room_study_collections_insert_member ON public.room_study_collections
  FOR INSERT WITH CHECK (public.is_active_room_member(room_id) AND auth.uid() = created_by);

CREATE POLICY room_study_collections_update_author_or_owner ON public.room_study_collections
  FOR UPDATE USING (
    public.is_active_room_member(room_id)
    AND (auth.uid() = created_by OR public.is_room_owner(room_id))
  )
  WITH CHECK (
    public.is_active_room_member(room_id)
    AND (auth.uid() = created_by OR public.is_room_owner(room_id))
  );

CREATE POLICY room_study_collections_delete_author_or_owner ON public.room_study_collections
  FOR DELETE USING (
    public.is_active_room_member(room_id)
    AND (auth.uid() = created_by OR public.is_room_owner(room_id))
  );

-- 5. Tighten room_shared_items UPDATE/DELETE to author-only (spec Phase 5.5 §5)
--    Owners still retain creator-only whole-room deletion via delete_reading_room().
DROP POLICY IF EXISTS room_shared_items_update_author_or_owner ON public.room_shared_items;
DROP POLICY IF EXISTS room_shared_items_delete_author_or_owner ON public.room_shared_items;
DROP POLICY IF EXISTS room_shared_items_update_author ON public.room_shared_items;
DROP POLICY IF EXISTS room_shared_items_delete_author ON public.room_shared_items;

CREATE POLICY room_shared_items_update_author ON public.room_shared_items
  FOR UPDATE USING (
    public.is_active_room_member(room_id)
    AND auth.uid() = author_id
  )
  WITH CHECK (
    public.is_active_room_member(room_id)
    AND auth.uid() = author_id
  );

CREATE POLICY room_shared_items_delete_author ON public.room_shared_items
  FOR DELETE USING (
    public.is_active_room_member(room_id)
    AND auth.uid() = author_id
  );

-- 6. Register ONLY room_study_collections in Realtime (private Vault tables NEVER registered)
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    BEGIN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.room_study_collections;
    EXCEPTION WHEN duplicate_object THEN NULL;
    END;
  END IF;
END;
$$;

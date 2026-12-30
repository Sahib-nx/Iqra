-- Iqra Phase 4 Enhancements Migration (Additive & Safe)
-- Source: Iqra_Product_and_Engineering_Specification_v1.docx (§§3.5, 4.2, 9.3, 10, 14)
-- Applies cleanly on top of 0004_phase4_rooms.sql. Do NOT rerun 0001 or 0004.
-- SECURITY INVARIANTS:
--   1. Only bibliographic metadata + SHA-256 book_fingerprint are stored on reading_rooms (NEVER local file paths or book files).
--   2. Creator-only room deletion via delete_reading_room() cascades ONLY room tables — never personal books/notes/transcripts.
--   3. Ownership transfer via transfer_room_ownership() atomically promotes an active member and updates reading_rooms.owner_id.
--   4. Owners cannot leave without transferring ownership or deleting the room.
--   5. Current owner can revoke invites created by a previous owner after ownership transfer.
--   6. Private notes and voice transcripts remain strictly owner-only.

-- 1. Shared book metadata & fingerprint columns on reading_rooms (no file paths)
ALTER TABLE public.reading_rooms
  ADD COLUMN IF NOT EXISTS book_fingerprint text,
  ADD COLUMN IF NOT EXISTS book_language text NOT NULL DEFAULT 'en',
  ADD COLUMN IF NOT EXISTS book_total_pages integer;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'reading_rooms_book_language_check'
  ) THEN
    ALTER TABLE public.reading_rooms
      ADD CONSTRAINT reading_rooms_book_language_check
      CHECK (book_language IN ('en', 'ur', 'ar', 'mixed'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'reading_rooms_book_total_pages_check'
  ) THEN
    ALTER TABLE public.reading_rooms
      ADD CONSTRAINT reading_rooms_book_total_pages_check
      CHECK (book_total_pages IS NULL OR book_total_pages > 0);
  END IF;
END;
$$;

-- 2. Structured AI/voice recap columns on room_session_recaps
ALTER TABLE public.room_session_recaps
  ADD COLUMN IF NOT EXISTS key_takeaways text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS approved_voice_transcript text,
  ADD COLUMN IF NOT EXISTS raw_voice_transcript text,
  ADD COLUMN IF NOT EXISTS ai_generated boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS ai_model text,
  ADD COLUMN IF NOT EXISTS ai_warnings text;

-- 3. Allow ownership_transferred event type in room_events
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
      'session_recap'
    ));
END;
$$;

-- 4. Prevent owner from leaving without transferring ownership (enforce in RLS)
DROP POLICY IF EXISTS room_members_update_owner_or_self_leave ON public.room_members;
CREATE POLICY room_members_update_owner_or_self_leave ON public.room_members
  FOR UPDATE USING (
    public.is_room_owner(room_id)
    OR (auth.uid() = user_id AND role = 'member' AND status = 'active')
  )
  WITH CHECK (
    (public.is_room_owner(room_id) AND NOT (auth.uid() = user_id AND status IN ('left', 'revoked')))
    OR (auth.uid() = user_id AND role = 'member' AND status = 'left')
  );

-- 5. Split room_invites policies so a new owner can manage/revoke invites after transfer
DROP POLICY IF EXISTS room_invites_all_owner ON public.room_invites;
DROP POLICY IF EXISTS room_invites_select_owner ON public.room_invites;
DROP POLICY IF EXISTS room_invites_insert_owner ON public.room_invites;
DROP POLICY IF EXISTS room_invites_update_owner ON public.room_invites;
DROP POLICY IF EXISTS room_invites_delete_owner ON public.room_invites;

CREATE POLICY room_invites_select_owner ON public.room_invites
  FOR SELECT USING (public.is_room_owner(room_id));

CREATE POLICY room_invites_insert_owner ON public.room_invites
  FOR INSERT WITH CHECK (public.is_room_owner(room_id) AND created_by = auth.uid());

CREATE POLICY room_invites_update_owner ON public.room_invites
  FOR UPDATE USING (public.is_room_owner(room_id))
  WITH CHECK (public.is_room_owner(room_id));

CREATE POLICY room_invites_delete_owner ON public.room_invites
  FOR DELETE USING (public.is_room_owner(room_id));

-- 6. Atomic ownership transfer RPC
CREATE OR REPLACE FUNCTION public.transfer_room_ownership(
  p_room_id uuid,
  p_new_owner_id uuid
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_target public.room_members%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required.'
      USING ERRCODE = '42501';
  END IF;

  IF NOT public.is_room_owner(p_room_id) THEN
    RAISE EXCEPTION 'Only the current room owner can transfer ownership.'
      USING ERRCODE = '42501';
  END IF;

  IF p_new_owner_id IS NULL OR p_new_owner_id = v_uid THEN
    RAISE EXCEPTION 'Select a different active member to receive ownership.'
      USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_target
  FROM public.room_members
  WHERE room_id = p_room_id
    AND user_id = p_new_owner_id
    AND status = 'active'
    AND revoked_at IS NULL
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Target user must be an active member of this room.'
      USING ERRCODE = '42501';
  END IF;

  UPDATE public.room_members
  SET role = 'member', updated_at = now()
  WHERE room_id = p_room_id AND user_id = v_uid;

  UPDATE public.room_members
  SET role = 'owner', updated_at = now()
  WHERE room_id = p_room_id AND user_id = p_new_owner_id;

  UPDATE public.reading_rooms
  SET owner_id = p_new_owner_id, updated_at = now()
  WHERE id = p_room_id;

  INSERT INTO public.room_events (room_id, actor_id, event_type, summary)
  VALUES (p_room_id, v_uid, 'ownership_transferred', 'Transferred room ownership');
END;
$$;

-- 7. Creator-only room deletion RPC (never touches personal books/notes/transcripts)
CREATE OR REPLACE FUNCTION public.delete_reading_room(p_room_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Authentication required.'
      USING ERRCODE = '42501';
  END IF;

  IF NOT public.is_room_owner(p_room_id) THEN
    RAISE EXCEPTION 'Only the room owner can delete this room.'
      USING ERRCODE = '42501';
  END IF;

  DELETE FROM public.reading_rooms WHERE id = p_room_id;
END;
$$;

-- 8. Tighten RPC execute grants to authenticated users only
REVOKE ALL ON FUNCTION public.join_room_by_invite(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.join_room_by_invite(text, text) TO authenticated;

REVOKE ALL ON FUNCTION public.transfer_room_ownership(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.transfer_room_ownership(uuid, uuid) TO authenticated;

REVOKE ALL ON FUNCTION public.delete_reading_room(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.delete_reading_room(uuid) TO authenticated;

-- 9. Ensure room_session_recaps participates in Supabase Realtime
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    BEGIN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.room_session_recaps;
    EXCEPTION WHEN duplicate_object THEN NULL;
    END;
  END IF;
END;
$$;

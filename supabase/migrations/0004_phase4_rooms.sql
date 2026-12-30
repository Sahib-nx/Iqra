-- Iqra Phase 4 Collaborative Reading Rooms Schema & Row Level Security
-- Source: Iqra_Product_and_Engineering_Specification_v1.docx (§§3.5, 9.3, 10.2, 13, 14)
-- SECURITY INVARIANTS:
--   1. RLS enabled on EVERY room table.
--   2. Only ACTIVE, non-revoked members (status = 'active' AND revoked_at IS NULL) can access shared data.
--   3. Revoked members immediately lose read and write access across ALL room tables.
--   4. Invite tokens are stored ONLY as SHA-256 hashes (token_hash). Plaintext invite codes are never stored.
--   5. Private notes (public.notes) and voice transcripts (public.voice_transcripts) remain strictly owner-only.
--   6. Private book files (PDF/EPUB) are NEVER uploaded automatically; rooms share bibliographic metadata + location only.
-- NOTE: Prepared locally in Phase 4. Run in Supabase SQL Editor and verify with supabase/tests/phase4_rls_sql_editor.sql.

-- 1. reading_rooms (metadata + shared reading position only — no uploaded book files)
CREATE TABLE IF NOT EXISTS public.reading_rooms (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (char_length(trim(name)) > 0),
  description text NOT NULL DEFAULT '',
  owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  book_title text NOT NULL DEFAULT '',
  book_author text NOT NULL DEFAULT '',
  book_edition text,
  book_format text NOT NULL DEFAULT 'physical'
    CHECK (book_format IN ('pdf', 'epub', 'physical')),
  shared_locator_type text NOT NULL DEFAULT 'physical_page'
    CHECK (shared_locator_type IN ('pdf_page', 'epub_cfi', 'physical_page')),
  shared_locator_value text NOT NULL DEFAULT '1',
  shared_chapter_label text,
  shared_progress_percent double precision NOT NULL DEFAULT 0
    CHECK (shared_progress_percent >= 0 AND shared_progress_percent <= 100),
  location_version integer NOT NULL DEFAULT 1 CHECK (location_version >= 1),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 2. room_members
CREATE TABLE IF NOT EXISTS public.room_members (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id uuid NOT NULL REFERENCES public.reading_rooms(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  display_name text NOT NULL DEFAULT '',
  role text NOT NULL DEFAULT 'member'
    CHECK (role IN ('owner', 'member')),
  status text NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'left', 'revoked')),
  joined_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (room_id, user_id)
);

-- 3. room_invites (SHA-256 token hash ONLY — never store plaintext invite codes)
CREATE TABLE IF NOT EXISTS public.room_invites (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id uuid NOT NULL REFERENCES public.reading_rooms(id) ON DELETE CASCADE,
  created_by uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE CHECK (char_length(token_hash) = 64),
  expires_at timestamptz NOT NULL,
  max_uses integer NOT NULL DEFAULT 10 CHECK (max_uses >= 1 AND max_uses <= 500),
  use_count integer NOT NULL DEFAULT 0 CHECK (use_count >= 0),
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (use_count <= max_uses)
);

-- 4. room_shared_items (explicit snapshots of shared notes & selected AI explanations)
CREATE TABLE IF NOT EXISTS public.room_shared_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id uuid NOT NULL REFERENCES public.reading_rooms(id) ON DELETE CASCADE,
  author_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  author_name text NOT NULL DEFAULT '',
  item_type text NOT NULL
    CHECK (item_type IN ('note', 'ai_explanation')),
  title text NOT NULL DEFAULT '',
  body text NOT NULL CHECK (char_length(trim(body)) > 0),
  book_title text,
  chapter_label text,
  locator_type text
    CHECK (locator_type IS NULL OR locator_type IN ('pdf_page', 'epub_cfi', 'physical_page')),
  locator_value text,
  source_metadata jsonb,
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 5. room_events (append-only activity timeline)
CREATE TABLE IF NOT EXISTS public.room_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id uuid NOT NULL REFERENCES public.reading_rooms(id) ON DELETE CASCADE,
  actor_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  event_type text NOT NULL
    CHECK (event_type IN (
      'room_created',
      'member_joined',
      'member_left',
      'member_revoked',
      'location_updated',
      'item_shared',
      'session_recap'
    )),
  summary text NOT NULL DEFAULT '',
  payload jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- 6. room_session_recaps
CREATE TABLE IF NOT EXISTS public.room_session_recaps (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id uuid NOT NULL REFERENCES public.reading_rooms(id) ON DELETE CASCADE,
  created_by uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  reading_range text NOT NULL DEFAULT '',
  summary text NOT NULL CHECK (char_length(trim(summary)) > 0),
  shared_questions text NOT NULL DEFAULT '',
  next_reading_point text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Updated-at triggers
DROP TRIGGER IF EXISTS reading_rooms_updated_at ON public.reading_rooms;
CREATE TRIGGER reading_rooms_updated_at BEFORE UPDATE ON public.reading_rooms
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS room_members_updated_at ON public.room_members;
CREATE TRIGGER room_members_updated_at BEFORE UPDATE ON public.room_members
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS room_shared_items_updated_at ON public.room_shared_items;
CREATE TRIGGER room_shared_items_updated_at BEFORE UPDATE ON public.room_shared_items
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Indexes
CREATE INDEX IF NOT EXISTS reading_rooms_owner_idx ON public.reading_rooms(owner_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS room_members_user_status_idx ON public.room_members(user_id, status);
CREATE INDEX IF NOT EXISTS room_members_room_status_idx ON public.room_members(room_id, status);
CREATE INDEX IF NOT EXISTS room_invites_room_idx ON public.room_invites(room_id, created_at DESC);
CREATE INDEX IF NOT EXISTS room_shared_items_room_idx ON public.room_shared_items(room_id, created_at DESC);
CREATE INDEX IF NOT EXISTS room_events_room_idx ON public.room_events(room_id, created_at DESC);
CREATE INDEX IF NOT EXISTS room_session_recaps_room_idx ON public.room_session_recaps(room_id, created_at DESC);

-- Helper functions (SECURITY DEFINER + locked search_path prevents recursive RLS deadlocks)
CREATE OR REPLACE FUNCTION public.is_active_room_member(p_room_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.room_members m
    WHERE m.room_id = p_room_id
      AND m.user_id = auth.uid()
      AND m.status = 'active'
      AND m.revoked_at IS NULL
  );
$$;

CREATE OR REPLACE FUNCTION public.is_room_owner(p_room_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.room_members m
    WHERE m.room_id = p_room_id
      AND m.user_id = auth.uid()
      AND m.role = 'owner'
      AND m.status = 'active'
      AND m.revoked_at IS NULL
  );
$$;

-- Auto-insert owner membership when creating a room
CREATE OR REPLACE FUNCTION public.handle_new_reading_room()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.room_members (room_id, user_id, display_name, role, status)
  VALUES (NEW.id, NEW.owner_id, 'Owner', 'owner', 'active')
  ON CONFLICT (room_id, user_id) DO NOTHING;

  INSERT INTO public.room_events (room_id, actor_id, event_type, summary)
  VALUES (NEW.id, NEW.owner_id, 'room_created', 'Created reading room');
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_reading_room_created ON public.reading_rooms;
CREATE TRIGGER on_reading_room_created
  AFTER INSERT ON public.reading_rooms
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_reading_room();

-- Secure atomic invite redemption RPC (validates hash, expiry, revocation, max_uses)
CREATE OR REPLACE FUNCTION public.join_room_by_invite(
  p_token_hash text,
  p_display_name text DEFAULT ''
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_invite public.room_invites%ROWTYPE;
  v_existing public.room_members%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required to join a reading room.'
      USING ERRCODE = '42501';
  END IF;

  IF p_token_hash IS NULL OR char_length(p_token_hash) <> 64 THEN
    RAISE EXCEPTION 'Invalid invite code format.'
      USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_invite
  FROM public.room_invites
  WHERE token_hash = p_token_hash
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invite code not found.'
      USING ERRCODE = 'P0002';
  END IF;

  IF v_invite.revoked_at IS NOT NULL THEN
    RAISE EXCEPTION 'This invite code has been revoked.'
      USING ERRCODE = '42501';
  END IF;

  IF v_invite.expires_at <= now() THEN
    RAISE EXCEPTION 'This invite code has expired.'
      USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_existing
  FROM public.room_members
  WHERE room_id = v_invite.room_id AND user_id = v_uid;

  IF FOUND AND v_existing.status = 'revoked' THEN
    RAISE EXCEPTION 'Your membership in this room was revoked.'
      USING ERRCODE = '42501';
  END IF;

  IF NOT FOUND OR v_existing.status = 'left' THEN
    IF v_invite.use_count >= v_invite.max_uses THEN
      RAISE EXCEPTION 'This invite code has reached its usage limit.'
        USING ERRCODE = '42501';
    END IF;

    INSERT INTO public.room_members (room_id, user_id, display_name, role, status, revoked_at)
    VALUES (
      v_invite.room_id,
      v_uid,
      COALESCE(NULLIF(trim(p_display_name), ''), 'Member'),
      'member',
      'active',
      NULL
    )
    ON CONFLICT (room_id, user_id) DO UPDATE SET
      status = 'active',
      revoked_at = NULL,
      display_name = COALESCE(NULLIF(trim(p_display_name), ''), public.room_members.display_name),
      updated_at = now();

    UPDATE public.room_invites
    SET use_count = use_count + 1
    WHERE id = v_invite.id;

    INSERT INTO public.room_events (room_id, actor_id, event_type, summary)
    VALUES (v_invite.room_id, v_uid, 'member_joined', 'Joined the reading room');
  END IF;

  RETURN v_invite.room_id;
END;
$$;

-- Enable Row Level Security on EVERY Phase 4 table
ALTER TABLE public.reading_rooms ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.room_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.room_invites ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.room_shared_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.room_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.room_session_recaps ENABLE ROW LEVEL SECURITY;

-- reading_rooms policies
CREATE POLICY reading_rooms_select_member ON public.reading_rooms
  FOR SELECT USING (public.is_active_room_member(id) OR owner_id = auth.uid());

CREATE POLICY reading_rooms_insert_owner ON public.reading_rooms
  FOR INSERT WITH CHECK (auth.uid() = owner_id);

CREATE POLICY reading_rooms_update_member ON public.reading_rooms
  FOR UPDATE USING (public.is_active_room_member(id))
  WITH CHECK (public.is_active_room_member(id));

CREATE POLICY reading_rooms_delete_owner ON public.reading_rooms
  FOR DELETE USING (public.is_room_owner(id));

-- room_members policies
CREATE POLICY room_members_select_member ON public.room_members
  FOR SELECT USING (public.is_active_room_member(room_id) OR user_id = auth.uid() AND status = 'active');

CREATE POLICY room_members_update_owner_or_self_leave ON public.room_members
  FOR UPDATE USING (public.is_room_owner(room_id) OR (auth.uid() = user_id AND status = 'active'))
  WITH CHECK (
    public.is_room_owner(room_id)
    OR (auth.uid() = user_id AND role = 'member' AND status = 'left')
  );

-- room_invites policies (strictly owner-only — members & non-members cannot read hashes)
CREATE POLICY room_invites_all_owner ON public.room_invites
  FOR ALL USING (public.is_room_owner(room_id))
  WITH CHECK (public.is_room_owner(room_id) AND created_by = auth.uid());

-- room_shared_items policies
CREATE POLICY room_shared_items_select_member ON public.room_shared_items
  FOR SELECT USING (public.is_active_room_member(room_id));

CREATE POLICY room_shared_items_insert_member ON public.room_shared_items
  FOR INSERT WITH CHECK (public.is_active_room_member(room_id) AND auth.uid() = author_id);

CREATE POLICY room_shared_items_update_author_or_owner ON public.room_shared_items
  FOR UPDATE USING (
    public.is_active_room_member(room_id)
    AND (auth.uid() = author_id OR public.is_room_owner(room_id))
  )
  WITH CHECK (
    public.is_active_room_member(room_id)
    AND (auth.uid() = author_id OR public.is_room_owner(room_id))
  );

CREATE POLICY room_shared_items_delete_author_or_owner ON public.room_shared_items
  FOR DELETE USING (
    public.is_active_room_member(room_id)
    AND (auth.uid() = author_id OR public.is_room_owner(room_id))
  );

-- room_events policies
CREATE POLICY room_events_select_member ON public.room_events
  FOR SELECT USING (public.is_active_room_member(room_id));

CREATE POLICY room_events_insert_member ON public.room_events
  FOR INSERT WITH CHECK (public.is_active_room_member(room_id) AND auth.uid() = actor_id);

-- room_session_recaps policies
CREATE POLICY room_session_recaps_select_member ON public.room_session_recaps
  FOR SELECT USING (public.is_active_room_member(room_id));

CREATE POLICY room_session_recaps_insert_member ON public.room_session_recaps
  FOR INSERT WITH CHECK (public.is_active_room_member(room_id) AND auth.uid() = created_by);

-- Realtime publication (best-effort idempotent registration)
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    BEGIN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.reading_rooms;
    EXCEPTION WHEN duplicate_object THEN NULL;
    END;
    BEGIN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.room_members;
    EXCEPTION WHEN duplicate_object THEN NULL;
    END;
    BEGIN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.room_shared_items;
    EXCEPTION WHEN duplicate_object THEN NULL;
    END;
    BEGIN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.room_events;
    EXCEPTION WHEN duplicate_object THEN NULL;
    END;
  END IF;
END;
$$;

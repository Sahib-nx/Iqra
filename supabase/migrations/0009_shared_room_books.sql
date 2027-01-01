-- Iqra Migration 0009: Explicit Shared Room Books (Private Supabase Storage + RLS)
-- Source: Iqra_Product_and_Engineering_Specification_v1.docx (§§3.5, 4.2, 9.3, 10)
-- SECURITY INVARIANTS:
--   1. Book files are uploaded ONLY on explicit owner action with permission confirmation.
--   2. Storage bucket `room-books` is strictly PRIVATE (public = false). Zero public URLs.
--   3. Only ACTIVE, non-revoked members (public.is_active_room_member(room_id)) can read metadata
--      or request short-lived signed URLs from Storage.
--   4. Only the room owner (public.is_room_owner(room_id)) can upload, replace, or unshare
--      the room's shared book file.
--   5. Revoked or departed members immediately lose SELECT access on both DB and Storage.
--   6. Personal reading progress, bookmarks, highlights, and notes stay strictly private on device.

-- 1. Private Storage bucket (idempotent)
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'room-books',
  'room-books',
  false,
  104857600, -- 100 MB Supabase Storage limit
  ARRAY['application/pdf', 'application/epub+zip']
)
ON CONFLICT (id) DO UPDATE SET
  public = false,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

-- 2. Metadata table for explicitly shared room book files (one active shared file per room)
CREATE TABLE IF NOT EXISTS public.room_shared_books (
  room_id uuid PRIMARY KEY REFERENCES public.reading_rooms(id) ON DELETE CASCADE,
  uploaded_by uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  storage_path text NOT NULL UNIQUE CHECK (char_length(trim(storage_path)) > 0),
  file_name text NOT NULL CHECK (char_length(trim(file_name)) > 0),
  mime_type text NOT NULL CHECK (mime_type IN ('application/pdf', 'application/epub+zip')),
  book_format text NOT NULL CHECK (book_format IN ('pdf', 'epub')),
  size_bytes bigint NOT NULL CHECK (size_bytes > 0 AND size_bytes <= 104857600),
  checksum text,
  book_title text NOT NULL CHECK (char_length(trim(book_title)) > 0),
  book_author text NOT NULL DEFAULT '',
  book_edition text,
  book_language text NOT NULL DEFAULT 'en'
    CHECK (book_language IN ('en', 'ur', 'ar', 'mixed')),
  book_total_pages integer CHECK (book_total_pages IS NULL OR book_total_pages > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS room_shared_books_uploaded_by_idx
  ON public.room_shared_books(uploaded_by);

DROP TRIGGER IF EXISTS room_shared_books_updated_at ON public.room_shared_books;
CREATE TRIGGER room_shared_books_updated_at BEFORE UPDATE ON public.room_shared_books
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.room_shared_books ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS room_shared_books_select_member ON public.room_shared_books;
CREATE POLICY room_shared_books_select_member ON public.room_shared_books
  FOR SELECT USING (public.is_active_room_member(room_id));

DROP POLICY IF EXISTS room_shared_books_insert_owner ON public.room_shared_books;
CREATE POLICY room_shared_books_insert_owner ON public.room_shared_books
  FOR INSERT WITH CHECK (
    public.is_room_owner(room_id)
    AND uploaded_by = auth.uid()
  );

DROP POLICY IF EXISTS room_shared_books_update_owner ON public.room_shared_books;
CREATE POLICY room_shared_books_update_owner ON public.room_shared_books
  FOR UPDATE USING (public.is_room_owner(room_id))
  WITH CHECK (public.is_room_owner(room_id) AND uploaded_by = auth.uid());

DROP POLICY IF EXISTS room_shared_books_delete_owner ON public.room_shared_books;
CREATE POLICY room_shared_books_delete_owner ON public.room_shared_books
  FOR DELETE USING (public.is_room_owner(room_id));

-- 3. Strict RLS on private `room-books` Storage objects.
-- Path convention: `<room_id>/<object_name>.<pdf|epub>`
CREATE OR REPLACE FUNCTION public.try_parse_room_id_from_storage_path(p_name text)
RETURNS uuid
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  v_first text;
BEGIN
  v_first := (storage.foldername(p_name))[1];
  IF v_first IS NULL OR v_first !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    RETURN NULL;
  END IF;
  RETURN v_first::uuid;
END;
$$;

DROP POLICY IF EXISTS room_books_storage_select_member ON storage.objects;
CREATE POLICY room_books_storage_select_member ON storage.objects
  FOR SELECT USING (
    bucket_id = 'room-books'
    AND public.try_parse_room_id_from_storage_path(name) IS NOT NULL
    AND public.is_active_room_member(public.try_parse_room_id_from_storage_path(name))
  );

DROP POLICY IF EXISTS room_books_storage_insert_owner ON storage.objects;
CREATE POLICY room_books_storage_insert_owner ON storage.objects
  FOR INSERT WITH CHECK (
    bucket_id = 'room-books'
    AND public.try_parse_room_id_from_storage_path(name) IS NOT NULL
    AND public.is_room_owner(public.try_parse_room_id_from_storage_path(name))
  );

DROP POLICY IF EXISTS room_books_storage_update_owner ON storage.objects;
CREATE POLICY room_books_storage_update_owner ON storage.objects
  FOR UPDATE USING (
    bucket_id = 'room-books'
    AND public.try_parse_room_id_from_storage_path(name) IS NOT NULL
    AND public.is_room_owner(public.try_parse_room_id_from_storage_path(name))
  )
  WITH CHECK (
    bucket_id = 'room-books'
    AND public.try_parse_room_id_from_storage_path(name) IS NOT NULL
    AND public.is_room_owner(public.try_parse_room_id_from_storage_path(name))
  );

DROP POLICY IF EXISTS room_books_storage_delete_owner ON storage.objects;
CREATE POLICY room_books_storage_delete_owner ON storage.objects
  FOR DELETE USING (
    bucket_id = 'room-books'
    AND public.try_parse_room_id_from_storage_path(name) IS NOT NULL
    AND public.is_room_owner(public.try_parse_room_id_from_storage_path(name))
  );

-- 4. Allow shared-book lifecycle events on room_events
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
      'session_recap',
      'book_shared',
      'book_unshared'
    ));
END;
$$;

-- 5. Enable Realtime updates for room_shared_books so members see Share/Unshare live
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    BEGIN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.room_shared_books;
    EXCEPTION WHEN duplicate_object THEN NULL;
    END;
  END IF;
END;
$$;

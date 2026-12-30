-- Iqra Phase 1 Foundation Schema & Row Level Security
-- Source: Iqra_Product_and_Engineering_Specification_v1.docx (§§9, 9.1, 9.2, 9.3, 14)
-- Scope: Phase 1 ONLY (profiles, books, book_files, book_locations, reading_progress,
--        bookmarks, highlights, annotations, notes, reading_sessions).
-- Forward-compatibility: nullable room_id columns prepared for Phase 4 reading_rooms.
-- NOTE: Prepared locally; NOT executed against a remote Supabase project in Phase 1.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- Shared updated_at trigger helper
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

-- 1. profiles (id = auth.users.id)
CREATE TABLE IF NOT EXISTS public.profiles (
  id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  display_name text NOT NULL DEFAULT '',
  avatar_asset_id text,
  preferred_language text NOT NULL DEFAULT 'en'
    CHECK (preferred_language IN ('en', 'ur', 'ar')),
  urdu_script_preference text NOT NULL DEFAULT 'nastaliq'
    CHECK (urdu_script_preference IN ('nastaliq', 'naskh')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 2. books
CREATE TABLE IF NOT EXISTS public.books (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  title text NOT NULL CHECK (char_length(trim(title)) > 0),
  author text NOT NULL DEFAULT '',
  description text,
  language text NOT NULL DEFAULT 'en'
    CHECK (language IN ('en', 'ur', 'ar', 'mixed')),
  format text NOT NULL
    CHECK (format IN ('pdf', 'epub', 'physical')),
  shelf text NOT NULL DEFAULT 'seerah'
    CHECK (shelf IN ('seerah', 'hadith', 'prophets', 'aqeedah', 'fiqh', 'history', 'akhlaq', 'custom')),
  edition text,
  total_pages integer CHECK (total_pages IS NULL OR total_pages > 0),
  cover_asset_id text,
  source_type text NOT NULL DEFAULT 'user_import'
    CHECK (source_type IN ('user_import', 'physical_entry', 'public_domain')),
  deleted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 3. book_files (local-first by default; no automatic cloud upload)
CREATE TABLE IF NOT EXISTS public.book_files (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  book_id uuid NOT NULL REFERENCES public.books(id) ON DELETE CASCADE,
  owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  storage_mode text NOT NULL DEFAULT 'local'
    CHECK (storage_mode IN ('local', 'private_cloud')),
  storage_path text,
  file_name text NOT NULL,
  mime_type text NOT NULL,
  size_bytes bigint NOT NULL CHECK (size_bytes >= 0),
  checksum text,
  encrypted boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'ready'
    CHECK (status IN ('ready', 'indexing', 'missing', 'error')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 4. book_locations
CREATE TABLE IF NOT EXISTS public.book_locations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  book_id uuid NOT NULL REFERENCES public.books(id) ON DELETE CASCADE,
  owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  locator_type text NOT NULL
    CHECK (locator_type IN ('pdf_page', 'epub_cfi', 'physical_page')),
  locator_value text NOT NULL,
  chapter_label text,
  normalized_text text,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- 5. reading_progress (unique per user & book)
CREATE TABLE IF NOT EXISTS public.reading_progress (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  book_id uuid NOT NULL REFERENCES public.books(id) ON DELETE CASCADE,
  locator_type text NOT NULL
    CHECK (locator_type IN ('pdf_page', 'epub_cfi', 'physical_page')),
  locator_value text NOT NULL,
  chapter_label text,
  progress_percent double precision NOT NULL DEFAULT 0
    CHECK (progress_percent >= 0 AND progress_percent <= 100),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, book_id)
);

-- 6. bookmarks (private in Phase 1; room_id reserved for Phase 4)
CREATE TABLE IF NOT EXISTS public.bookmarks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  book_id uuid NOT NULL REFERENCES public.books(id) ON DELETE CASCADE,
  locator_type text NOT NULL
    CHECK (locator_type IN ('pdf_page', 'epub_cfi', 'physical_page')),
  locator_value text NOT NULL,
  label text NOT NULL DEFAULT '',
  visibility text NOT NULL DEFAULT 'private'
    CHECK (visibility IN ('private', 'room')),
  room_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (visibility = 'private' OR room_id IS NOT NULL)
);

-- 7. highlights
CREATE TABLE IF NOT EXISTS public.highlights (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  book_id uuid NOT NULL REFERENCES public.books(id) ON DELETE CASCADE,
  selected_text text NOT NULL CHECK (char_length(trim(selected_text)) > 0),
  locator_type text NOT NULL
    CHECK (locator_type IN ('pdf_page', 'epub_cfi', 'physical_page')),
  locator_value text NOT NULL,
  chapter_label text,
  color text NOT NULL DEFAULT 'brass'
    CHECK (color IN ('brass', 'emerald', 'neutral')),
  visibility text NOT NULL DEFAULT 'private'
    CHECK (visibility IN ('private', 'room')),
  room_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (visibility = 'private' OR room_id IS NOT NULL)
);

-- 8. annotations
CREATE TABLE IF NOT EXISTS public.annotations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  book_id uuid NOT NULL REFERENCES public.books(id) ON DELETE CASCADE,
  highlight_id uuid REFERENCES public.highlights(id) ON DELETE SET NULL,
  body text NOT NULL CHECK (char_length(trim(body)) > 0),
  visibility text NOT NULL DEFAULT 'private'
    CHECK (visibility IN ('private', 'room')),
  room_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (visibility = 'private' OR room_id IS NOT NULL)
);

-- 9. notes
CREATE TABLE IF NOT EXISTS public.notes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  room_id uuid,
  book_id uuid REFERENCES public.books(id) ON DELETE CASCADE,
  title text NOT NULL DEFAULT '',
  body text NOT NULL CHECK (char_length(trim(body)) > 0),
  note_type text NOT NULL DEFAULT 'personal'
    CHECK (note_type IN ('personal', 'reflection', 'summary')),
  visibility text NOT NULL DEFAULT 'private'
    CHECK (visibility IN ('private', 'room')),
  source_locator jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (visibility = 'private' OR room_id IS NOT NULL)
);

-- 10. reading_sessions
CREATE TABLE IF NOT EXISTS public.reading_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id uuid,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  book_id uuid NOT NULL REFERENCES public.books(id) ON DELETE CASCADE,
  started_at timestamptz NOT NULL DEFAULT now(),
  ended_at timestamptz,
  start_locator jsonb,
  end_locator jsonb,
  CHECK (ended_at IS NULL OR ended_at >= started_at)
);

-- Updated-at triggers
DROP TRIGGER IF EXISTS profiles_updated_at ON public.profiles;
CREATE TRIGGER profiles_updated_at BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS books_updated_at ON public.books;
CREATE TRIGGER books_updated_at BEFORE UPDATE ON public.books
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS book_files_updated_at ON public.book_files;
CREATE TRIGGER book_files_updated_at BEFORE UPDATE ON public.book_files
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS reading_progress_updated_at ON public.reading_progress;
CREATE TRIGGER reading_progress_updated_at BEFORE UPDATE ON public.reading_progress
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS bookmarks_updated_at ON public.bookmarks;
CREATE TRIGGER bookmarks_updated_at BEFORE UPDATE ON public.bookmarks
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS highlights_updated_at ON public.highlights;
CREATE TRIGGER highlights_updated_at BEFORE UPDATE ON public.highlights
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS annotations_updated_at ON public.annotations;
CREATE TRIGGER annotations_updated_at BEFORE UPDATE ON public.annotations
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS notes_updated_at ON public.notes;
CREATE TRIGGER notes_updated_at BEFORE UPDATE ON public.notes
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Indexes (Spec §9.2 + FK support)
CREATE INDEX IF NOT EXISTS books_owner_updated_idx ON public.books(owner_id, created_at DESC);
CREATE INDEX IF NOT EXISTS book_files_book_idx ON public.book_files(book_id);
CREATE INDEX IF NOT EXISTS book_locations_book_idx ON public.book_locations(book_id, locator_type);
CREATE INDEX IF NOT EXISTS progress_user_updated_idx ON public.reading_progress(user_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS bookmarks_user_book_idx ON public.bookmarks(user_id, book_id, created_at DESC);
CREATE INDEX IF NOT EXISTS highlights_user_book_idx ON public.highlights(user_id, book_id, created_at DESC);
CREATE INDEX IF NOT EXISTS annotations_user_book_idx ON public.annotations(user_id, book_id, created_at DESC);
CREATE INDEX IF NOT EXISTS notes_owner_created_idx ON public.notes(owner_id, created_at DESC);
CREATE INDEX IF NOT EXISTS notes_room_created_idx ON public.notes(room_id, created_at DESC) WHERE room_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS reading_sessions_user_book_idx ON public.reading_sessions(user_id, book_id, started_at DESC);

-- Enable Row Level Security on EVERY table (Spec §9.3)
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.books ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.book_files ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.book_locations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reading_progress ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bookmarks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.highlights ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.annotations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reading_sessions ENABLE ROW LEVEL SECURITY;

-- Phase 1 RLS Policies (strict owner isolation; Phase 4 extends shared room policies)
CREATE POLICY profiles_select_own ON public.profiles
  FOR SELECT USING (auth.uid() = id);
CREATE POLICY profiles_insert_own ON public.profiles
  FOR INSERT WITH CHECK (auth.uid() = id);
CREATE POLICY profiles_update_own ON public.profiles
  FOR UPDATE USING (auth.uid() = id) WITH CHECK (auth.uid() = id);

CREATE POLICY books_all_own ON public.books
  FOR ALL USING (auth.uid() = owner_id) WITH CHECK (auth.uid() = owner_id);

CREATE POLICY book_files_all_own ON public.book_files
  FOR ALL USING (auth.uid() = owner_id) WITH CHECK (auth.uid() = owner_id);

CREATE POLICY book_locations_all_own ON public.book_locations
  FOR ALL USING (auth.uid() = owner_id) WITH CHECK (auth.uid() = owner_id);

CREATE POLICY reading_progress_all_own ON public.reading_progress
  FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

CREATE POLICY bookmarks_all_own ON public.bookmarks
  FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id AND visibility = 'private');

CREATE POLICY highlights_all_own ON public.highlights
  FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id AND visibility = 'private');

CREATE POLICY annotations_all_own ON public.annotations
  FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id AND visibility = 'private');

CREATE POLICY notes_all_own ON public.notes
  FOR ALL USING (auth.uid() = owner_id) WITH CHECK (auth.uid() = owner_id AND visibility = 'private');

CREATE POLICY reading_sessions_all_own ON public.reading_sessions
  FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

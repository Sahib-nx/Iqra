-- Iqra Phase 1 Two-Account RLS Isolation Test Suite (pgTAP / Supabase SQL)
-- NOTE: NOT EXECUTED against a remote Supabase database in Phase 1.
-- Run against a disposable local/staging Supabase instance with pgTAP enabled:
--   supabase test db

BEGIN;
SELECT plan(12);

-- Synthetic test users (must exist in auth.users in the test harness)
INSERT INTO auth.users (id, email)
VALUES
  ('00000000-0000-0000-0000-0000000000a1', 'user-a@example.test'),
  ('00000000-0000-0000-0000-0000000000b2', 'user-b@example.test')
ON CONFLICT (id) DO NOTHING;

-- Act as User A
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}';

INSERT INTO public.profiles (id, display_name, preferred_language)
VALUES ('00000000-0000-0000-0000-0000000000a1', 'Reader A', 'en');

INSERT INTO public.books (id, owner_id, title, author, format, shelf)
VALUES ('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000a1', 'Private Book A', 'Author A', 'pdf', 'seerah');

INSERT INTO public.notes (id, owner_id, book_id, title, body, visibility)
VALUES ('20000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000a1', '10000000-0000-0000-0000-000000000001', 'Secret Note', 'Only A should read this.', 'private');

INSERT INTO public.bookmarks (user_id, book_id, locator_type, locator_value, label, visibility)
VALUES ('00000000-0000-0000-0000-0000000000a1', '10000000-0000-0000-0000-000000000001', 'pdf_page', '12', 'Ch 1', 'private');

INSERT INTO public.highlights (user_id, book_id, selected_text, locator_type, locator_value, visibility)
VALUES ('00000000-0000-0000-0000-0000000000a1', '10000000-0000-0000-0000-000000000001', 'Sample quote', 'pdf_page', '12', 'private');

INSERT INTO public.reading_progress (user_id, book_id, locator_type, locator_value, progress_percent)
VALUES ('00000000-0000-0000-0000-0000000000a1', '10000000-0000-0000-0000-000000000001', 'pdf_page', '12', 25.0);

SELECT results_eq(
  'SELECT count(*)::int FROM public.books WHERE id = ''10000000-0000-0000-0000-000000000001''',
  ARRAY[1],
  'User A can read own book'
);

-- Switch to User B
SET LOCAL request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b2","role":"authenticated"}';

SELECT results_eq(
  'SELECT count(*)::int FROM public.profiles WHERE id = ''00000000-0000-0000-0000-0000000000a1''',
  ARRAY[0],
  'User B cannot read User A profile'
);

SELECT results_eq(
  'SELECT count(*)::int FROM public.books',
  ARRAY[0],
  'User B cannot read User A books'
);

SELECT results_eq(
  'SELECT count(*)::int FROM public.notes',
  ARRAY[0],
  'User B cannot read User A private notes'
);

SELECT results_eq(
  'SELECT count(*)::int FROM public.bookmarks',
  ARRAY[0],
  'User B cannot read User A bookmarks'
);

SELECT results_eq(
  'SELECT count(*)::int FROM public.highlights',
  ARRAY[0],
  'User B cannot read User A highlights'
);

SELECT results_eq(
  'SELECT count(*)::int FROM public.reading_progress',
  ARRAY[0],
  'User B cannot read User A reading progress'
);

SELECT throws_ok(
  $$INSERT INTO public.books (owner_id, title, format, shelf)
    VALUES ('00000000-0000-0000-0000-0000000000a1', 'Spoofed Book', 'pdf', 'seerah')$$,
  '42501',
  NULL,
  'User B cannot insert book owned by User A'
);

SELECT throws_ok(
  $$INSERT INTO public.notes (owner_id, body, visibility)
    VALUES ('00000000-0000-0000-0000-0000000000b2', 'Room leak attempt', 'room')$$,
  '42501',
  NULL,
  'Phase 1 blocks setting note visibility=room before Phase 4'
);

UPDATE public.books SET title = 'Tampered' WHERE id = '10000000-0000-0000-0000-000000000001';
SELECT results_eq(
  'SELECT count(*)::int FROM public.books WHERE title = ''Tampered''',
  ARRAY[0],
  'User B update affects zero rows of User A books'
);

-- Verify unauthenticated guest (anon role) cannot read or insert private records
RESET ROLE;
SET LOCAL ROLE anon;
SET LOCAL request.jwt.claims = '{"role":"anon"}';

SELECT results_eq(
  'SELECT count(*)::int FROM public.books',
  ARRAY[0],
  'Anonymous/guest role cannot read authenticated user books'
);

SELECT throws_ok(
  $$INSERT INTO public.books (owner_id, title, format, shelf)
    VALUES ('00000000-0000-0000-0000-0000000000a1', 'Anon Insert', 'pdf', 'seerah')$$,
  '42501',
  NULL,
  'Anonymous/guest role cannot insert into books table'
);

SELECT * FROM finish();
ROLLBACK;

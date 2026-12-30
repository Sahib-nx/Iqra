-- Iqra Phase 1 RLS Verification Script (Standalone — NO pgTAP required)
-- Safe to run directly in the Supabase Dashboard SQL Editor.
-- Runs all 12 isolation assertions (User A, User B, and anon/guest),
-- cleans up all synthetic test data, and returns a 12-row PASS/FAIL table.

DROP TABLE IF EXISTS pg_temp.iqra_rls_results;
CREATE TEMP TABLE iqra_rls_results (
  test_no integer PRIMARY KEY,
  status text NOT NULL,
  description text NOT NULL,
  detail text NOT NULL
);

DO $$
DECLARE
  v_user_a  uuid := '00000000-0000-0000-0000-0000000000a1';
  v_user_b  uuid := '00000000-0000-0000-0000-0000000000b2';
  v_book_a  uuid := '10000000-0000-0000-0000-000000000001';
  v_note_a  uuid := '20000000-0000-0000-0000-000000000001';
  v_c1 integer; v_c2 integer; v_c3 integer; v_c4 integer;
  v_c5 integer; v_c6 integer; v_c7 integer; v_c10 integer; v_c11 integer;
  v_b8 boolean := false; v_e8 text := '';
  v_b9 boolean := false; v_e9 text := '';
  v_b12 boolean := false; v_e12 text := '';
  v_anon_read_err text := '';
BEGIN
  -- Setup synthetic auth users as privileged SQL Editor role
  INSERT INTO auth.users (id, aud, role, email)
  VALUES
    (v_user_a, 'authenticated', 'authenticated', 'iqra-rls-test-a@example.invalid'),
    (v_user_b, 'authenticated', 'authenticated', 'iqra-rls-test-b@example.invalid')
  ON CONFLICT (id) DO NOTHING;

  -- === Act as User A ===
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_user_a::text, 'role', 'authenticated')::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';

  INSERT INTO public.profiles (id, display_name, preferred_language)
  VALUES (v_user_a, 'Reader A', 'en') ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.books (id, owner_id, title, author, format, shelf)
  VALUES (v_book_a, v_user_a, 'Private Book A', 'Author A', 'pdf', 'seerah') ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.notes (id, owner_id, book_id, title, body, visibility)
  VALUES (v_note_a, v_user_a, v_book_a, 'Secret Note', 'Only A should read this.', 'private') ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.bookmarks (user_id, book_id, locator_type, locator_value, label, visibility)
  VALUES (v_user_a, v_book_a, 'pdf_page', '12', 'Ch 1', 'private');

  INSERT INTO public.highlights (user_id, book_id, selected_text, locator_type, locator_value, visibility)
  VALUES (v_user_a, v_book_a, 'Sample quote', 'pdf_page', '12', 'private');

  INSERT INTO public.reading_progress (user_id, book_id, locator_type, locator_value, progress_percent)
  VALUES (v_user_a, v_book_a, 'pdf_page', '12', 25.0) ON CONFLICT (user_id, book_id) DO NOTHING;

  SELECT count(*)::int INTO v_c1 FROM public.books WHERE id = v_book_a;

  -- === Switch to User B ===
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_user_b::text, 'role', 'authenticated')::text, true);

  SELECT count(*)::int INTO v_c2 FROM public.profiles WHERE id = v_user_a;
  SELECT count(*)::int INTO v_c3 FROM public.books WHERE id = v_book_a;
  SELECT count(*)::int INTO v_c4 FROM public.notes WHERE id = v_note_a;
  SELECT count(*)::int INTO v_c5 FROM public.bookmarks WHERE book_id = v_book_a;
  SELECT count(*)::int INTO v_c6 FROM public.highlights WHERE book_id = v_book_a;
  SELECT count(*)::int INTO v_c7 FROM public.reading_progress WHERE book_id = v_book_a;

  BEGIN
    INSERT INTO public.books (owner_id, title, format, shelf)
    VALUES (v_user_a, 'Spoofed Book', 'pdf', 'seerah');
  EXCEPTION WHEN insufficient_privilege THEN
    v_b8 := true; v_e8 := SQLSTATE || ': ' || SQLERRM;
  END;

  BEGIN
    INSERT INTO public.notes (owner_id, body, visibility)
    VALUES (v_user_b, 'Room leak attempt', 'room');
  EXCEPTION WHEN insufficient_privilege OR check_violation THEN
    v_b9 := true; v_e9 := SQLSTATE || ': ' || SQLERRM;
  END;

  UPDATE public.books SET title = 'Tampered' WHERE id = v_book_a;
  GET DIAGNOSTICS v_c10 = ROW_COUNT;

  -- === Switch to unauthenticated guest (anon) ===
  EXECUTE 'RESET ROLE';
  PERFORM set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
  EXECUTE 'SET LOCAL ROLE anon';

  BEGIN
    SELECT count(*)::int INTO v_c11 FROM public.books WHERE id = v_book_a;
  EXCEPTION WHEN insufficient_privilege THEN
    v_c11 := 0; v_anon_read_err := SQLSTATE || ': ' || SQLERRM;
  END;

  BEGIN
    INSERT INTO public.books (owner_id, title, format, shelf)
    VALUES (v_user_a, 'Anon Insert', 'pdf', 'seerah');
  EXCEPTION WHEN insufficient_privilege THEN
    v_b12 := true; v_e12 := SQLSTATE || ': ' || SQLERRM;
  END;

  -- === Restore privileged role, record results & clean up all synthetic rows ===
  EXECUTE 'RESET ROLE';

  INSERT INTO pg_temp.iqra_rls_results VALUES
    (1,  CASE WHEN v_c1 = 1 THEN 'PASS' ELSE 'FAIL' END, 'User A can read own book', 'rows=' || v_c1),
    (2,  CASE WHEN v_c2 = 0 THEN 'PASS' ELSE 'FAIL' END, 'User B cannot read User A profile', 'rows=' || v_c2),
    (3,  CASE WHEN v_c3 = 0 THEN 'PASS' ELSE 'FAIL' END, 'User B cannot read User A books', 'rows=' || v_c3),
    (4,  CASE WHEN v_c4 = 0 THEN 'PASS' ELSE 'FAIL' END, 'User B cannot read User A private notes', 'rows=' || v_c4),
    (5,  CASE WHEN v_c5 = 0 THEN 'PASS' ELSE 'FAIL' END, 'User B cannot read User A bookmarks', 'rows=' || v_c5),
    (6,  CASE WHEN v_c6 = 0 THEN 'PASS' ELSE 'FAIL' END, 'User B cannot read User A highlights', 'rows=' || v_c6),
    (7,  CASE WHEN v_c7 = 0 THEN 'PASS' ELSE 'FAIL' END, 'User B cannot read User A reading progress', 'rows=' || v_c7),
    (8,  CASE WHEN v_b8 THEN 'PASS' ELSE 'FAIL' END, 'User B cannot insert book owned by User A', CASE WHEN v_b8 THEN v_e8 ELSE 'INSERT succeeded!' END),
    (9,  CASE WHEN v_b9 THEN 'PASS' ELSE 'FAIL' END, 'Phase 1 blocks note visibility=room before Phase 4', CASE WHEN v_b9 THEN v_e9 ELSE 'INSERT succeeded!' END),
    (10, CASE WHEN v_c10 = 0 THEN 'PASS' ELSE 'FAIL' END, 'User B update affects zero rows of User A books', 'rows_updated=' || v_c10),
    (11, CASE WHEN v_c11 = 0 THEN 'PASS' ELSE 'FAIL' END, 'Anon/guest cannot read authenticated user books', CASE WHEN v_anon_read_err <> '' THEN v_anon_read_err ELSE 'rows=' || v_c11 END),
    (12, CASE WHEN v_b12 THEN 'PASS' ELSE 'FAIL' END, 'Anon/guest cannot insert into books table', CASE WHEN v_b12 THEN v_e12 ELSE 'INSERT succeeded!' END);

  DELETE FROM public.books WHERE id = v_book_a;
  DELETE FROM public.profiles WHERE id IN (v_user_a, v_user_b);
  DELETE FROM auth.users WHERE id IN (v_user_a, v_user_b);
END;
$$;

SELECT test_no, status, description, detail
FROM pg_temp.iqra_rls_results
ORDER BY test_no;

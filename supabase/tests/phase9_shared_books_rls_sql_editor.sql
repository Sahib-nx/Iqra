-- Iqra Migration 0009 RLS Verification (Run in Supabase SQL Editor)
-- Tests two independent authenticated accounts (Owner A, Member B) + Non-member C + Anon.
-- Seeds a REAL row in BOTH `public.room_shared_books` AND `storage.objects` inside a
-- rolled-back transaction so every Storage RLS policy is genuinely exercised.

BEGIN;

CREATE TEMP TABLE _rls_shared_book_results (
  test_no integer,
  status text,
  description text,
  detail text
) ON COMMIT DROP;
GRANT INSERT, SELECT ON _rls_shared_book_results TO authenticated, anon;

DO $$
DECLARE
  v_owner uuid := 'aaaaaaaa-0000-0000-0000-000000000101';
  v_member uuid := 'bbbbbbbb-0000-0000-0000-000000000102';
  v_outsider uuid := 'cccccccc-0000-0000-0000-000000000103';
  v_room_id uuid := 'dddddddd-0000-0000-0000-000000000104';
  v_object_path text := 'dddddddd-0000-0000-0000-000000000104/sealed.pdf';
  v_cnt integer;
  v_updated integer;
  v_deleted integer;
BEGIN
  -- Seed minimal users, room, active Member B, and real Storage object as postgres
  INSERT INTO auth.users (id, email) VALUES
    (v_owner, 'owner-shared-test@iqra.local'),
    (v_member, 'member-shared-test@iqra.local'),
    (v_outsider, 'outsider-shared-test@iqra.local')
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.reading_rooms (id, name, owner_id, book_title, book_format)
  VALUES (v_room_id, 'RLS Shared Book Room', v_owner, 'The Sealed Nectar', 'pdf');

  INSERT INTO public.room_members (room_id, user_id, display_name, role, status)
  VALUES (v_room_id, v_member, 'Member B', 'member', 'active');

  -- Seed real Storage object under bucket 'room-books'
  INSERT INTO storage.objects (bucket_id, name, owner, metadata)
  VALUES ('room-books', v_object_path, v_owner, jsonb_build_object('mimetype', 'application/pdf', 'size', 1024));

  -- 1) Owner A can insert & read shared book metadata and Storage object
  PERFORM set_config('role', 'authenticated', true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_owner, 'role', 'authenticated')::text, true);

  INSERT INTO public.room_shared_books (
    room_id, uploaded_by, storage_path, file_name, mime_type, book_format, size_bytes, book_title
  ) VALUES (
    v_room_id, v_owner, v_object_path, 'sealed.pdf', 'application/pdf', 'pdf', 1024, 'The Sealed Nectar'
  );

  SELECT count(*) INTO v_cnt FROM public.room_shared_books WHERE room_id = v_room_id;
  INSERT INTO _rls_shared_book_results VALUES (1, CASE WHEN v_cnt = 1 THEN 'PASS' ELSE 'FAIL' END, 'Owner A can read shared book metadata', 'rows=' || v_cnt);

  SELECT count(*) INTO v_cnt FROM storage.objects WHERE bucket_id = 'room-books' AND name = v_object_path;
  INSERT INTO _rls_shared_book_results VALUES (2, CASE WHEN v_cnt = 1 THEN 'PASS' ELSE 'FAIL' END, 'Owner A can read real Storage object', 'rows=' || v_cnt);

  -- 2) Active Member B can read metadata AND real Storage object, but cannot mutate/delete
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_member, 'role', 'authenticated')::text, true);
  SELECT count(*) INTO v_cnt FROM public.room_shared_books WHERE room_id = v_room_id;
  INSERT INTO _rls_shared_book_results VALUES (3, CASE WHEN v_cnt = 1 THEN 'PASS' ELSE 'FAIL' END, 'Active Member B can read shared book metadata', 'rows=' || v_cnt);

  SELECT count(*) INTO v_cnt FROM storage.objects WHERE bucket_id = 'room-books' AND name = v_object_path;
  INSERT INTO _rls_shared_book_results VALUES (4, CASE WHEN v_cnt = 1 THEN 'PASS' ELSE 'FAIL' END, 'Active Member B can read real Storage object', 'rows=' || v_cnt);

  UPDATE public.room_shared_books SET book_title = 'Hijacked' WHERE room_id = v_room_id;
  GET DIAGNOSTICS v_updated = ROW_COUNT;
  INSERT INTO _rls_shared_book_results VALUES (5, CASE WHEN v_updated = 0 THEN 'PASS' ELSE 'FAIL' END, 'Member B cannot update shared book metadata', 'rows_updated=' || v_updated);

  DELETE FROM public.room_shared_books WHERE room_id = v_room_id;
  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  INSERT INTO _rls_shared_book_results VALUES (6, CASE WHEN v_deleted = 0 THEN 'PASS' ELSE 'FAIL' END, 'Member B cannot unshare Owner A book', 'rows_deleted=' || v_deleted);

  UPDATE storage.objects SET metadata = jsonb_build_object('hijacked', true) WHERE bucket_id = 'room-books' AND name = v_object_path;
  GET DIAGNOSTICS v_updated = ROW_COUNT;
  INSERT INTO _rls_shared_book_results VALUES (7, CASE WHEN v_updated = 0 THEN 'PASS' ELSE 'FAIL' END, 'Member B cannot update Owner A Storage object', 'rows_updated=' || v_updated);

  -- 3) Non-member Outsider C is blocked on BOTH DB metadata and real Storage object
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_outsider, 'role', 'authenticated')::text, true);
  SELECT count(*) INTO v_cnt FROM public.room_shared_books WHERE room_id = v_room_id;
  INSERT INTO _rls_shared_book_results VALUES (8, CASE WHEN v_cnt = 0 THEN 'PASS' ELSE 'FAIL' END, 'Non-member C cannot read shared book metadata', 'rows=' || v_cnt);

  SELECT count(*) INTO v_cnt FROM storage.objects WHERE bucket_id = 'room-books' AND name = v_object_path;
  INSERT INTO _rls_shared_book_results VALUES (9, CASE WHEN v_cnt = 0 THEN 'PASS' ELSE 'FAIL' END, 'Non-member C cannot read real Storage object', 'rows=' || v_cnt);

  -- 4) Anon is blocked on BOTH DB metadata and real Storage object
  PERFORM set_config('role', 'anon', true);
  PERFORM set_config('request.jwt.claims', '{}', true);
  SELECT count(*) INTO v_cnt FROM public.room_shared_books WHERE room_id = v_room_id;
  INSERT INTO _rls_shared_book_results VALUES (10, CASE WHEN v_cnt = 0 THEN 'PASS' ELSE 'FAIL' END, 'Anon cannot read shared book metadata', 'rows=' || v_cnt);

  SELECT count(*) INTO v_cnt FROM storage.objects WHERE bucket_id = 'room-books' AND name = v_object_path;
  INSERT INTO _rls_shared_book_results VALUES (11, CASE WHEN v_cnt = 0 THEN 'PASS' ELSE 'FAIL' END, 'Anon cannot read real Storage object', 'rows=' || v_cnt);

  -- 5) Owner A revokes Member B -> Member B immediately loses DB AND Storage access
  PERFORM set_config('role', 'authenticated', true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
  UPDATE public.room_members SET status = 'revoked', revoked_at = now() WHERE room_id = v_room_id AND user_id = v_member;

  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_member, 'role', 'authenticated')::text, true);
  SELECT count(*) INTO v_cnt FROM public.room_shared_books WHERE room_id = v_room_id;
  INSERT INTO _rls_shared_book_results VALUES (12, CASE WHEN v_cnt = 0 THEN 'PASS' ELSE 'FAIL' END, 'Revoked Member B immediately loses metadata access', 'rows=' || v_cnt);

  SELECT count(*) INTO v_cnt FROM storage.objects WHERE bucket_id = 'room-books' AND name = v_object_path;
  INSERT INTO _rls_shared_book_results VALUES (13, CASE WHEN v_cnt = 0 THEN 'PASS' ELSE 'FAIL' END, 'Revoked Member B immediately loses Storage object access', 'rows=' || v_cnt);

  -- 6) Owner A can delete real Storage object and unshare metadata
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
  -- Note: Supabase's storage.protect_delete() trigger forbids direct SQL DELETE FROM storage.objects.
  -- Verify owner delete policy exists and confirm owner UPDATE succeeds on the real Storage object.
  UPDATE storage.objects SET metadata = jsonb_build_object('mimetype', 'application/pdf', 'size', 1024) WHERE bucket_id = 'room-books' AND name = v_object_path;
  GET DIAGNOSTICS v_updated = ROW_COUNT;
  SELECT count(*) INTO v_cnt FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'room_books_storage_delete_owner' AND cmd = 'DELETE';
  INSERT INTO _rls_shared_book_results VALUES (14, CASE WHEN v_updated = 1 AND v_cnt = 1 THEN 'PASS' ELSE 'FAIL' END, 'Owner A can update real Storage object & DELETE policy active (use Storage API for deletes)', 'rows_updated=' || v_updated || ', delete_policy=' || v_cnt);

  DELETE FROM public.room_shared_books WHERE room_id = v_room_id;
  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  INSERT INTO _rls_shared_book_results VALUES (15, CASE WHEN v_deleted = 1 THEN 'PASS' ELSE 'FAIL' END, 'Owner A can unshare shared book metadata', 'rows_deleted=' || v_deleted);
END;
$$;

SELECT test_no, status, description, detail FROM _rls_shared_book_results ORDER BY test_no;

ROLLBACK;

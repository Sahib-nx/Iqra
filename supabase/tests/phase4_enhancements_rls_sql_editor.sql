-- Iqra Phase 4 Enhancements RLS & RPC Test (Supabase SQL Editor — no pgTAP required)
-- Prerequisites: 0001_phase1_foundation.sql .. 0005_phase4_enhancements.sql applied.
-- Runs inside a transaction and ROLLS BACK completely so zero test data persists.

BEGIN;

CREATE TEMP TABLE _rls_p4e (
  test_no integer,
  status text,
  description text,
  detail text
) ON COMMIT DROP;

GRANT SELECT, INSERT ON _rls_p4e TO authenticated, anon;

DO $$
DECLARE
  v_user_a uuid := 'aaaaaaaa-0000-0000-0000-000000000011';
  v_user_b uuid := 'bbbbbbbb-0000-0000-0000-000000000022';
  v_room_id uuid;
  v_room_del_id uuid;
  v_book_id uuid;
  v_note_id uuid;
  v_invite_hash text := repeat('d', 64);
  v_cnt integer;
  v_owner uuid;
BEGIN
  INSERT INTO auth.users (id, email, aud, role)
  VALUES
    (v_user_a, 'rls-p4e-a@iqra.local', 'authenticated', 'authenticated'),
    (v_user_b, 'rls-p4e-b@iqra.local', 'authenticated', 'authenticated')
  ON CONFLICT (id) DO NOTHING;

  -- === User A creates personal book, private note, and room with book_fingerprint ===
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_user_a::text, 'role', 'authenticated')::text, true);
  PERFORM set_config('role', 'authenticated', true);

  INSERT INTO public.books (owner_id, title, author, language, format, shelf)
  VALUES (v_user_a, 'Personal Book A', 'Author A', 'en', 'pdf', 'seerah')
  RETURNING id INTO v_book_id;

  INSERT INTO public.notes (owner_id, book_id, title, body, visibility)
  VALUES (v_user_a, v_book_id, 'Private Note A', 'Must survive room deletion', 'private')
  RETURNING id INTO v_note_id;

  INSERT INTO public.reading_rooms (
    name, owner_id, book_title, book_author, book_edition, book_format,
    book_fingerprint, book_language, book_total_pages
  ) VALUES (
    'Transfer Test Room', v_user_a, 'Personal Book A', 'Author A', '1st Ed', 'pdf',
    repeat('f', 64), 'en', 240
  ) RETURNING id INTO v_room_id;

  INSERT INTO public.room_invites (room_id, created_by, token_hash, expires_at, max_uses)
  VALUES (v_room_id, v_user_a, v_invite_hash, now() + interval '1 day', 5);

  -- Owner A cannot set own status to 'left' directly without transferring
  BEGIN
    UPDATE public.room_members SET status = 'left' WHERE room_id = v_room_id AND user_id = v_user_a;
    INSERT INTO _rls_p4e VALUES (1, 'FAIL', 'Owner cannot leave without transferring', 'update succeeded');
  EXCEPTION WHEN insufficient_privilege THEN
    INSERT INTO _rls_p4e VALUES (1, 'PASS', 'Owner cannot leave without transferring', SQLSTATE || ': ' || SQLERRM);
  END;

  -- === User B joins ===
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_user_b::text, 'role', 'authenticated')::text, true);
  PERFORM public.join_room_by_invite(v_invite_hash, 'Member B');

  -- Non-owner B cannot delete room
  BEGIN
    PERFORM public.delete_reading_room(v_room_id);
    INSERT INTO _rls_p4e VALUES (2, 'FAIL', 'Non-owner B cannot delete room', 'delete succeeded');
  EXCEPTION WHEN insufficient_privilege THEN
    INSERT INTO _rls_p4e VALUES (2, 'PASS', 'Non-owner B cannot delete room', SQLSTATE || ': ' || SQLERRM);
  END;

  -- Non-owner B cannot transfer ownership
  BEGIN
    PERFORM public.transfer_room_ownership(v_room_id, v_user_b);
    INSERT INTO _rls_p4e VALUES (3, 'FAIL', 'Non-owner B cannot transfer ownership', 'transfer succeeded');
  EXCEPTION WHEN insufficient_privilege THEN
    INSERT INTO _rls_p4e VALUES (3, 'PASS', 'Non-owner B cannot transfer ownership', SQLSTATE || ': ' || SQLERRM);
  END;

  -- Structured recap fields insert cleanly
  INSERT INTO public.room_session_recaps (
    room_id, created_by, reading_range, summary, key_takeaways,
    shared_questions, next_reading_point, approved_voice_transcript,
    ai_generated, ai_model, ai_warnings
  ) VALUES (
    v_room_id, v_user_b, 'Ch. 1 · p. 1-10', 'Summary text', '- Takeaway 1',
    '- Question 1', 'p. 11', 'Reviewed transcript',
    true, 'gemini-3.5-flash-lite', 'UNVERIFIED REF notice'
  );
  INSERT INTO _rls_p4e VALUES (4, 'PASS', 'Structured AI/voice recap fields saved', 'ok');

  -- === User A transfers ownership to User B ===
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_user_a::text, 'role', 'authenticated')::text, true);
  PERFORM public.transfer_room_ownership(v_room_id, v_user_b);

  SELECT owner_id INTO v_owner FROM public.reading_rooms WHERE id = v_room_id;
  INSERT INTO _rls_p4e VALUES (5, CASE WHEN v_owner = v_user_b THEN 'PASS' ELSE 'FAIL' END, 'Ownership transferred on reading_rooms', 'owner=' || COALESCE(v_owner::text, 'null'));

  -- Former owner A can no longer delete room
  BEGIN
    PERFORM public.delete_reading_room(v_room_id);
    INSERT INTO _rls_p4e VALUES (6, 'FAIL', 'Former owner A cannot delete room', 'delete succeeded');
  EXCEPTION WHEN insufficient_privilege THEN
    INSERT INTO _rls_p4e VALUES (6, 'PASS', 'Former owner A cannot delete room', SQLSTATE || ': ' || SQLERRM);
  END;

  -- Former owner A CAN now leave room
  UPDATE public.room_members SET status = 'left' WHERE room_id = v_room_id AND user_id = v_user_a;
  SELECT count(*) INTO v_cnt FROM public.reading_rooms WHERE id = v_room_id;
  INSERT INTO _rls_p4e VALUES (7, CASE WHEN v_cnt = 0 THEN 'PASS' ELSE 'FAIL' END, 'Former owner A loses room access after leaving', 'rows=' || v_cnt);

  -- === New owner B can revoke old owner A invite & delete room ===
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_user_b::text, 'role', 'authenticated')::text, true);
  UPDATE public.room_invites SET revoked_at = now() WHERE room_id = v_room_id AND token_hash = v_invite_hash;
  SELECT count(*) INTO v_cnt FROM public.room_invites WHERE room_id = v_room_id AND revoked_at IS NOT NULL;
  INSERT INTO _rls_p4e VALUES (8, CASE WHEN v_cnt = 1 THEN 'PASS' ELSE 'FAIL' END, 'New owner B can revoke previous owner invite', 'rows=' || v_cnt);

  PERFORM public.delete_reading_room(v_room_id);
  SELECT count(*) INTO v_cnt FROM public.reading_rooms WHERE id = v_room_id;
  INSERT INTO _rls_p4e VALUES (9, CASE WHEN v_cnt = 0 THEN 'PASS' ELSE 'FAIL' END, 'Owner B can delete room', 'rows=' || v_cnt);

  -- === Verify User A personal book & private note survived room deletion ===
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_user_a::text, 'role', 'authenticated')::text, true);
  SELECT count(*) INTO v_cnt FROM public.books WHERE id = v_book_id;
  INSERT INTO _rls_p4e VALUES (10, CASE WHEN v_cnt = 1 THEN 'PASS' ELSE 'FAIL' END, 'Personal book survives room deletion', 'rows=' || v_cnt);

  SELECT count(*) INTO v_cnt FROM public.notes WHERE id = v_note_id;
  INSERT INTO _rls_p4e VALUES (11, CASE WHEN v_cnt = 1 THEN 'PASS' ELSE 'FAIL' END, 'Private note survives room deletion', 'rows=' || v_cnt);

  PERFORM set_config('role', 'postgres', true);
END;
$$;

SELECT * FROM _rls_p4e ORDER BY test_no;

ROLLBACK;

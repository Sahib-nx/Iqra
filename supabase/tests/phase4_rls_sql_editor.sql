-- Iqra Phase 4 Two-Account RLS Isolation Test (Supabase SQL Editor — no pgTAP required)
-- Prerequisites: 0001_phase1_foundation.sql, 0002_phase2_ai.sql, 0003_phase3_voice.sql, 0004_phase4_rooms.sql applied.
-- Runs inside a transaction and ROLLS BACK completely so zero test data persists.

BEGIN;

CREATE TEMP TABLE _rls_results (
  test_no integer,
  status text,
  description text,
  detail text
) ON COMMIT DROP;

GRANT SELECT, INSERT ON _rls_results TO authenticated, anon;

DO $$
DECLARE
  v_user_a uuid := 'aaaaaaaa-0000-0000-0000-000000000001';
  v_user_b uuid := 'bbbbbbbb-0000-0000-0000-000000000002';
  v_room_id uuid;
  v_invite_hash text := repeat('a', 64);
  v_expired_hash text := repeat('b', 64);
  v_revoked_hash text := repeat('c', 64);
  v_cnt integer;
  v_joined uuid;
BEGIN
  -- Seed two independent synthetic auth users inside rolled-back tx
  INSERT INTO auth.users (id, email, aud, role)
  VALUES
    (v_user_a, 'rls-phase4-a@iqra.local', 'authenticated', 'authenticated'),
    (v_user_b, 'rls-phase4-b@iqra.local', 'authenticated', 'authenticated')
  ON CONFLICT (id) DO NOTHING;

  -- === As User A (Room Owner) ===
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_user_a::text, 'role', 'authenticated')::text, true);
  PERFORM set_config('role', 'authenticated', true);

  INSERT INTO public.notes (owner_id, title, body, visibility)
  VALUES (v_user_a, 'Secret Note A', 'Private reflection only for A', 'private');

  INSERT INTO public.reading_rooms (name, owner_id, book_title)
  VALUES ('Seerah Study Circle', v_user_a, 'The Sealed Nectar')
  RETURNING id INTO v_room_id;

  SELECT count(*) INTO v_cnt FROM public.room_members WHERE room_id = v_room_id AND user_id = v_user_a AND status = 'active';
  INSERT INTO _rls_results VALUES (1, CASE WHEN v_cnt = 1 THEN 'PASS' ELSE 'FAIL' END, 'Owner A auto-added as active room member', 'rows=' || v_cnt);

  INSERT INTO public.room_invites (room_id, created_by, token_hash, expires_at, max_uses)
  VALUES
    (v_room_id, v_user_a, v_invite_hash, now() + interval '1 day', 5),
    (v_room_id, v_user_a, v_expired_hash, now() - interval '1 hour', 5),
    (v_room_id, v_user_a, v_revoked_hash, now() + interval '1 day', 5);

  UPDATE public.room_invites SET revoked_at = now() WHERE token_hash = v_revoked_hash;

  INSERT INTO public.room_shared_items (room_id, author_id, author_name, item_type, title, body, book_title)
  VALUES (v_room_id, v_user_a, 'User A', 'note', 'Shared Reflection', 'Shared lesson from Chapter 1', 'The Sealed Nectar');

  -- === As Non-Member User B ===
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_user_b::text, 'role', 'authenticated')::text, true);

  SELECT count(*) INTO v_cnt FROM public.reading_rooms WHERE id = v_room_id;
  INSERT INTO _rls_results VALUES (2, CASE WHEN v_cnt = 0 THEN 'PASS' ELSE 'FAIL' END, 'Non-member B cannot read room A', 'rows=' || v_cnt);

  SELECT count(*) INTO v_cnt FROM public.room_shared_items WHERE room_id = v_room_id;
  INSERT INTO _rls_results VALUES (3, CASE WHEN v_cnt = 0 THEN 'PASS' ELSE 'FAIL' END, 'Non-member B cannot read shared items', 'rows=' || v_cnt);

  SELECT count(*) INTO v_cnt FROM public.room_invites WHERE room_id = v_room_id;
  INSERT INTO _rls_results VALUES (4, CASE WHEN v_cnt = 0 THEN 'PASS' ELSE 'FAIL' END, 'Non-member B cannot read invite hashes', 'rows=' || v_cnt);

  -- Expired invite rejected
  BEGIN
    PERFORM public.join_room_by_invite(v_expired_hash, 'User B');
    INSERT INTO _rls_results VALUES (5, 'FAIL', 'Expired invite rejected', 'unexpectedly succeeded');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO _rls_results VALUES (5, 'PASS', 'Expired invite rejected', SQLSTATE || ': ' || SQLERRM);
  END;

  -- Revoked invite rejected
  BEGIN
    PERFORM public.join_room_by_invite(v_revoked_hash, 'User B');
    INSERT INTO _rls_results VALUES (6, 'FAIL', 'Revoked invite rejected', 'unexpectedly succeeded');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO _rls_results VALUES (6, 'PASS', 'Revoked invite rejected', SQLSTATE || ': ' || SQLERRM);
  END;

  -- Valid hashed invite joins B
  v_joined := public.join_room_by_invite(v_invite_hash, 'User B');
  INSERT INTO _rls_results VALUES (7, CASE WHEN v_joined = v_room_id THEN 'PASS' ELSE 'FAIL' END, 'Valid hashed invite joins B', 'room=' || COALESCE(v_joined::text, 'null'));

  -- Active member B can read shared room & shared items
  SELECT count(*) INTO v_cnt FROM public.room_shared_items WHERE room_id = v_room_id;
  INSERT INTO _rls_results VALUES (8, CASE WHEN v_cnt = 1 THEN 'PASS' ELSE 'FAIL' END, 'Active member B can read shared items', 'rows=' || v_cnt);

  -- Active member B still CANNOT read User A private notes or room_invites
  SELECT count(*) INTO v_cnt FROM public.notes WHERE owner_id = v_user_a;
  INSERT INTO _rls_results VALUES (9, CASE WHEN v_cnt = 0 THEN 'PASS' ELSE 'FAIL' END, 'Active member B cannot read private notes of A', 'rows=' || v_cnt);

  SELECT count(*) INTO v_cnt FROM public.room_invites WHERE room_id = v_room_id;
  INSERT INTO _rls_results VALUES (10, CASE WHEN v_cnt = 0 THEN 'PASS' ELSE 'FAIL' END, 'Active member B cannot read room_invites', 'rows=' || v_cnt);

  -- Spoofed author_id insert blocked
  BEGIN
    INSERT INTO public.room_shared_items (room_id, author_id, item_type, body)
    VALUES (v_room_id, v_user_a, 'note', 'Spoofed message');
    INSERT INTO _rls_results VALUES (11, 'FAIL', 'Member B cannot spoof author_id A', 'unexpectedly inserted');
  EXCEPTION WHEN insufficient_privilege THEN
    INSERT INTO _rls_results VALUES (11, 'PASS', 'Member B cannot spoof author_id A', SQLSTATE || ': ' || SQLERRM);
  END;

  -- === User A revokes User B ===
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_user_a::text, 'role', 'authenticated')::text, true);
  UPDATE public.room_members
  SET status = 'revoked', revoked_at = now()
  WHERE room_id = v_room_id AND user_id = v_user_b;

  -- === Revoked User B immediately loses ALL access ===
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_user_b::text, 'role', 'authenticated')::text, true);

  SELECT count(*) INTO v_cnt FROM public.reading_rooms WHERE id = v_room_id;
  INSERT INTO _rls_results VALUES (12, CASE WHEN v_cnt = 0 THEN 'PASS' ELSE 'FAIL' END, 'Revoked B loses reading_rooms access immediately', 'rows=' || v_cnt);

  SELECT count(*) INTO v_cnt FROM public.room_shared_items WHERE room_id = v_room_id;
  INSERT INTO _rls_results VALUES (13, CASE WHEN v_cnt = 0 THEN 'PASS' ELSE 'FAIL' END, 'Revoked B loses room_shared_items access immediately', 'rows=' || v_cnt);

  BEGIN
    INSERT INTO public.room_shared_items (room_id, author_id, item_type, body)
    VALUES (v_room_id, v_user_b, 'note', 'Unauthorized post after revocation');
    INSERT INTO _rls_results VALUES (14, 'FAIL', 'Revoked B cannot post shared items', 'unexpectedly inserted');
  EXCEPTION WHEN insufficient_privilege THEN
    INSERT INTO _rls_results VALUES (14, 'PASS', 'Revoked B cannot post shared items', SQLSTATE || ': ' || SQLERRM);
  END;

  -- === Anon / guest cannot access any room ===
  PERFORM set_config('request.jwt.claims', '{}', true);
  PERFORM set_config('role', 'anon', true);

  SELECT count(*) INTO v_cnt FROM public.reading_rooms;
  INSERT INTO _rls_results VALUES (15, CASE WHEN v_cnt = 0 THEN 'PASS' ELSE 'FAIL' END, 'Anon/guest cannot read reading_rooms', 'rows=' || v_cnt);

  -- Reset role before returning result table
  PERFORM set_config('role', 'postgres', true);
END;
$$;

SELECT * FROM _rls_results ORDER BY test_no;

ROLLBACK;

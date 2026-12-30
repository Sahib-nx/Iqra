-- Iqra Phase 5.5 Two-Account Collaborative Room Knowledge RLS Test
-- (Supabase SQL Editor — no pgTAP required; wraps in transaction and ROLLS BACK)
-- Prerequisites: 0001..0007 applied.

BEGIN;

CREATE TEMP TABLE _rls_p55 (
  test_no integer,
  status text,
  description text,
  detail text
) ON COMMIT DROP;

GRANT SELECT, INSERT ON _rls_p55 TO authenticated, anon;

DO $$
DECLARE
  v_owner uuid := 'aaaaaaaa-0000-0000-0000-000000000551';
  v_member uuid := 'bbbbbbbb-0000-0000-0000-000000000552';
  v_outsider uuid := 'cccccccc-0000-0000-0000-000000000553';
  v_room_id uuid;
  v_coll_id uuid;
  v_owner_item_id uuid;
  v_member_item_id uuid;
  v_private_vault_id uuid;
  v_cnt integer;
  v_digest text := repeat('a', 64);
  v_invite_hash text := repeat('b', 64);
BEGIN
  INSERT INTO auth.users (id, email, aud, role)
  VALUES
    (v_owner, 'rls-p55-owner@iqra.local', 'authenticated', 'authenticated'),
    (v_member, 'rls-p55-member@iqra.local', 'authenticated', 'authenticated'),
    (v_outsider, 'rls-p55-outsider@iqra.local', 'authenticated', 'authenticated')
  ON CONFLICT (id) DO NOTHING;

  -- === Owner creates room, invite, private Vault reflection, collection & shared item ===
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_owner::text, 'role', 'authenticated')::text, true);
  PERFORM set_config('role', 'authenticated', true);

  INSERT INTO public.reading_rooms (owner_id, name, book_title, book_format)
  VALUES (v_owner, 'Phase 5.5 Test Room', 'Riyad as-Salihin', 'pdf')
  RETURNING id INTO v_room_id;

  -- Create a valid hashed invite as owner (direct room_members INSERT is intentionally blocked by RLS)
  INSERT INTO public.room_invites (room_id, created_by, token_hash, expires_at, max_uses)
  VALUES (v_room_id, v_owner, v_invite_hash, now() + interval '1 hour', 5);

  -- Member B joins via the real invite redemption RPC
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_member::text, 'role', 'authenticated')::text, true);
  PERFORM public.join_room_by_invite(v_invite_hash, 'Member B');

  -- Switch back to Owner A to create private Vault record, study collection & shared deck
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_owner::text, 'role', 'authenticated')::text, true);

  INSERT INTO public.knowledge_items (owner_id, source_type, title, body, visibility)
  VALUES (v_owner, 'reflection', 'Private Reflection', 'Must NEVER leak to room', 'private')
  RETURNING id INTO v_private_vault_id;

  INSERT INTO public.room_study_collections (room_id, created_by, title, collection_type)
  VALUES (v_room_id, v_owner, 'Chapter 1: Sincerity', 'chapter')
  RETURNING id INTO v_coll_id;

  INSERT INTO public.room_shared_items (
    room_id, author_id, author_name, item_type, collection_id,
    title, body, language, provenance_label, source_digest
  )
  VALUES (
    v_room_id, v_owner, 'Owner A', 'flashcard_deck', v_coll_id,
    'Sincerity Deck', '{"cards":[{"question":"Q1","answer":"A1","cardType":"flashcard"}]}',
    'en', 'AI DRAFT · USER APPROVED', v_digest
  )
  RETURNING id INTO v_owner_item_id;

  -- 1. Duplicate publish with identical source_digest is blocked
  BEGIN
    INSERT INTO public.room_shared_items (
      room_id, author_id, author_name, item_type, title, body, source_digest
    )
    VALUES (
      v_room_id, v_owner, 'Owner A', 'flashcard_deck', 'Sincerity Deck', 'dup', v_digest
    );
    INSERT INTO _rls_p55 VALUES (1, 'FAIL', 'Duplicate publish blocked by source_digest unique index', 'unexpectedly inserted');
  EXCEPTION WHEN unique_violation THEN
    INSERT INTO _rls_p55 VALUES (1, 'PASS', 'Duplicate publish blocked by source_digest unique index', SQLSTATE || ': duplicate blocked');
  END;

  -- === Active member B can read collections + shared items, NOT owner private Vault ===
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_member::text, 'role', 'authenticated')::text, true);

  SELECT count(*) INTO v_cnt FROM public.room_study_collections WHERE id = v_coll_id;
  INSERT INTO _rls_p55 VALUES (2, CASE WHEN v_cnt = 1 THEN 'PASS' ELSE 'FAIL' END, 'Active member can read study collection', 'rows=' || v_cnt);

  SELECT count(*) INTO v_cnt FROM public.room_shared_items WHERE id = v_owner_item_id;
  INSERT INTO _rls_p55 VALUES (3, CASE WHEN v_cnt = 1 THEN 'PASS' ELSE 'FAIL' END, 'Active member can read shared flashcard deck', 'rows=' || v_cnt);

  SELECT count(*) INTO v_cnt FROM public.knowledge_items WHERE id = v_private_vault_id;
  INSERT INTO _rls_p55 VALUES (4, CASE WHEN v_cnt = 0 THEN 'PASS' ELSE 'FAIL' END, 'Active member CANNOT read owner private Vault reflection', 'rows=' || v_cnt);

  -- 5. Member B cannot edit or delete Owner A published item
  UPDATE public.room_shared_items SET title = 'Tampered' WHERE id = v_owner_item_id;
  GET DIAGNOSTICS v_cnt = ROW_COUNT;
  INSERT INTO _rls_p55 VALUES (5, CASE WHEN v_cnt = 0 THEN 'PASS' ELSE 'FAIL' END, 'Member cannot edit another author shared item', 'rows_updated=' || v_cnt);

  DELETE FROM public.room_shared_items WHERE id = v_owner_item_id;
  GET DIAGNOSTICS v_cnt = ROW_COUNT;
  INSERT INTO _rls_p55 VALUES (6, CASE WHEN v_cnt = 0 THEN 'PASS' ELSE 'FAIL' END, 'Member cannot unshare another author item', 'rows_deleted=' || v_cnt);

  -- 7. Member B publishes own reflection and can unshare ONLY their own
  INSERT INTO public.room_shared_items (
    room_id, author_id, author_name, item_type, title, body, language, provenance_label
  )
  VALUES (
    v_room_id, v_member, 'Member B', 'reflection', 'My Shared Reflection', 'Explicitly shared copy', 'en', 'SHARED REFLECTION'
  )
  RETURNING id INTO v_member_item_id;

  -- === Owner CANNOT edit or unshare Member B's published item (author-only) ===
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_owner::text, 'role', 'authenticated')::text, true);

  DELETE FROM public.room_shared_items WHERE id = v_member_item_id;
  GET DIAGNOSTICS v_cnt = ROW_COUNT;
  INSERT INTO _rls_p55 VALUES (7, CASE WHEN v_cnt = 0 THEN 'PASS' ELSE 'FAIL' END, 'Room owner cannot unshare another author item', 'rows_deleted=' || v_cnt);

  -- Member B unshares own item successfully
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_member::text, 'role', 'authenticated')::text, true);
  DELETE FROM public.room_shared_items WHERE id = v_member_item_id;
  GET DIAGNOSTICS v_cnt = ROW_COUNT;
  INSERT INTO _rls_p55 VALUES (8, CASE WHEN v_cnt = 1 THEN 'PASS' ELSE 'FAIL' END, 'Author can unshare their own published item', 'rows_deleted=' || v_cnt);

  -- === Non-member outsider CANNOT read room collections or shared knowledge ===
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_outsider::text, 'role', 'authenticated')::text, true);

  SELECT count(*) INTO v_cnt FROM public.room_study_collections WHERE id = v_coll_id;
  INSERT INTO _rls_p55 VALUES (9, CASE WHEN v_cnt = 0 THEN 'PASS' ELSE 'FAIL' END, 'Non-member cannot read study collections', 'rows=' || v_cnt);

  SELECT count(*) INTO v_cnt FROM public.room_shared_items WHERE id = v_owner_item_id;
  INSERT INTO _rls_p55 VALUES (10, CASE WHEN v_cnt = 0 THEN 'PASS' ELSE 'FAIL' END, 'Non-member cannot read shared knowledge', 'rows=' || v_cnt);

  -- === Revoked member immediately loses access ===
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_owner::text, 'role', 'authenticated')::text, true);
  UPDATE public.room_members SET status = 'revoked', revoked_at = now()
  WHERE room_id = v_room_id AND user_id = v_member;

  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_member::text, 'role', 'authenticated')::text, true);

  SELECT count(*) INTO v_cnt FROM public.room_study_collections WHERE id = v_coll_id;
  INSERT INTO _rls_p55 VALUES (11, CASE WHEN v_cnt = 0 THEN 'PASS' ELSE 'FAIL' END, 'Revoked member immediately loses collection access', 'rows=' || v_cnt);

  SELECT count(*) INTO v_cnt FROM public.room_shared_items WHERE id = v_owner_item_id;
  INSERT INTO _rls_p55 VALUES (12, CASE WHEN v_cnt = 0 THEN 'PASS' ELSE 'FAIL' END, 'Revoked member immediately loses shared knowledge access', 'rows=' || v_cnt);

  -- === Anon blocked ===
  PERFORM set_config('request.jwt.claims', '{}', true);
  PERFORM set_config('role', 'anon', true);

  SELECT count(*) INTO v_cnt FROM public.room_study_collections;
  INSERT INTO _rls_p55 VALUES (13, CASE WHEN v_cnt = 0 THEN 'PASS' ELSE 'FAIL' END, 'Anon cannot read study collections', 'rows=' || v_cnt);

  PERFORM set_config('role', 'postgres', true);
END;
$$;

SELECT * FROM _rls_p55 ORDER BY test_no;

ROLLBACK;

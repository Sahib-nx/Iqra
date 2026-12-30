-- Iqra Phase 5 Two-Account RLS Isolation Test (Supabase SQL Editor — no pgTAP required)
-- Prerequisites: 0001..0006 applied. Runs in a transaction and ROLLS BACK automatically.

BEGIN;

CREATE TEMP TABLE _rls_p5 (
  test_no integer,
  status text,
  description text,
  detail text
) ON COMMIT DROP;

GRANT SELECT, INSERT ON _rls_p5 TO authenticated, anon;

DO $$
DECLARE
  v_user_a uuid := 'aaaaaaaa-0000-0000-0000-000000000051';
  v_user_b uuid := 'bbbbbbbb-0000-0000-0000-000000000052';
  v_item_id uuid;
  v_recap_id uuid;
  v_card_id uuid;
  v_cnt integer;
BEGIN
  INSERT INTO auth.users (id, email, aud, role)
  VALUES
    (v_user_a, 'rls-p5-a@iqra.local', 'authenticated', 'authenticated'),
    (v_user_b, 'rls-p5-b@iqra.local', 'authenticated', 'authenticated')
  ON CONFLICT (id) DO NOTHING;

  -- === User A creates private Vault item, What We Learned recap & flashcard ===
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_user_a::text, 'role', 'authenticated')::text, true);
  PERFORM set_config('role', 'authenticated', true);

  INSERT INTO public.knowledge_items (owner_id, source_type, title, body, topic_tags, language, visibility)
  VALUES (v_user_a, 'reflection', 'On Sabr', 'Private reflection A', ARRAY['sabr', 'akhlaq'], 'en', 'private')
  RETURNING id INTO v_item_id;

  INSERT INTO public.learning_recaps (owner_id, title, what_happened, what_we_learned, nasiha, our_reflections, visibility)
  VALUES (v_user_a, 'Chapter 1 Recap', 'Events', 'Lessons', 'Suggested takeaway', 'Personal thought', 'private')
  RETURNING id INTO v_recap_id;

  INSERT INTO public.flashcards (owner_id, question, answer, ease_factor)
  VALUES (v_user_a, 'What is sabr?', 'Steadfast perseverance.', 2.5)
  RETURNING id INTO v_card_id;

  SELECT count(*) INTO v_cnt FROM public.knowledge_items WHERE id = v_item_id;
  INSERT INTO _rls_p5 VALUES (1, CASE WHEN v_cnt = 1 THEN 'PASS' ELSE 'FAIL' END, 'User A can read own knowledge item', 'rows=' || v_cnt);

  -- === User B cannot read or spoof User A records ===
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_user_b::text, 'role', 'authenticated')::text, true);

  SELECT count(*) INTO v_cnt FROM public.knowledge_items WHERE id = v_item_id;
  INSERT INTO _rls_p5 VALUES (2, CASE WHEN v_cnt = 0 THEN 'PASS' ELSE 'FAIL' END, 'User B cannot read User A knowledge_items', 'rows=' || v_cnt);

  SELECT count(*) INTO v_cnt FROM public.learning_recaps WHERE id = v_recap_id;
  INSERT INTO _rls_p5 VALUES (3, CASE WHEN v_cnt = 0 THEN 'PASS' ELSE 'FAIL' END, 'User B cannot read User A learning_recaps', 'rows=' || v_cnt);

  SELECT count(*) INTO v_cnt FROM public.flashcards WHERE id = v_card_id;
  INSERT INTO _rls_p5 VALUES (4, CASE WHEN v_cnt = 0 THEN 'PASS' ELSE 'FAIL' END, 'User B cannot read User A flashcards', 'rows=' || v_cnt);

  BEGIN
    INSERT INTO public.knowledge_items (owner_id, source_type, title, body, visibility)
    VALUES (v_user_a, 'note', 'Spoofed', 'Unauthorized insert', 'private');
    INSERT INTO _rls_p5 VALUES (5, 'FAIL', 'User B cannot insert knowledge item owned by A', 'unexpectedly inserted');
  EXCEPTION WHEN insufficient_privilege THEN
    INSERT INTO _rls_p5 VALUES (5, 'PASS', 'User B cannot insert knowledge item owned by A', SQLSTATE || ': ' || SQLERRM);
  END;

  BEGIN
    INSERT INTO public.flashcards (owner_id, question, answer)
    VALUES (v_user_a, 'Spoofed?', 'Blocked');
    INSERT INTO _rls_p5 VALUES (6, 'FAIL', 'User B cannot insert flashcard owned by A', 'unexpectedly inserted');
  EXCEPTION WHEN insufficient_privilege THEN
    INSERT INTO _rls_p5 VALUES (6, 'PASS', 'User B cannot insert flashcard owned by A', SQLSTATE || ': ' || SQLERRM);
  END;

  UPDATE public.knowledge_items SET title = 'Hacked' WHERE id = v_item_id;
  GET DIAGNOSTICS v_cnt = ROW_COUNT;
  INSERT INTO _rls_p5 VALUES (7, CASE WHEN v_cnt = 0 THEN 'PASS' ELSE 'FAIL' END, 'User B update affects 0 rows of A knowledge_items', 'rows_updated=' || v_cnt);

  -- === Anon cannot read any Phase 5 table ===
  PERFORM set_config('request.jwt.claims', '{}', true);
  PERFORM set_config('role', 'anon', true);

  SELECT count(*) INTO v_cnt FROM public.knowledge_items;
  INSERT INTO _rls_p5 VALUES (8, CASE WHEN v_cnt = 0 THEN 'PASS' ELSE 'FAIL' END, 'Anon cannot read knowledge_items', 'rows=' || v_cnt);

  SELECT count(*) INTO v_cnt FROM public.learning_recaps;
  INSERT INTO _rls_p5 VALUES (9, CASE WHEN v_cnt = 0 THEN 'PASS' ELSE 'FAIL' END, 'Anon cannot read learning_recaps', 'rows=' || v_cnt);

  SELECT count(*) INTO v_cnt FROM public.flashcards;
  INSERT INTO _rls_p5 VALUES (10, CASE WHEN v_cnt = 0 THEN 'PASS' ELSE 'FAIL' END, 'Anon cannot read flashcards', 'rows=' || v_cnt);

  PERFORM set_config('role', 'postgres', true);
END;
$$;

SELECT * FROM _rls_p5 ORDER BY test_no;

ROLLBACK;

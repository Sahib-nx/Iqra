-- Iqra Phase 6 Two-Account RLS Test (Supabase SQL Editor — no pgTAP required)
-- Prerequisites: 0001..0008 applied. Runs in a transaction and ROLLS BACK automatically.

BEGIN;

CREATE TEMP TABLE _rls_p6 (
  test_no integer,
  status text,
  description text,
  detail text
) ON COMMIT DROP;

GRANT SELECT, INSERT ON _rls_p6 TO authenticated, anon;

DO $$
DECLARE
  v_user_a uuid := 'aaaaaaaa-0000-0000-0000-000000000061';
  v_user_b uuid := 'bbbbbbbb-0000-0000-0000-000000000062';
  v_entry_id uuid;
  v_cnt integer;
BEGIN
  INSERT INTO auth.users (id, email, aud, role)
  VALUES
    (v_user_a, 'rls-p6-a@iqra.local', 'authenticated', 'authenticated'),
    (v_user_b, 'rls-p6-b@iqra.local', 'authenticated', 'authenticated')
  ON CONFLICT (id) DO NOTHING;

  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_user_a::text, 'role', 'authenticated')::text, true);
  PERFORM set_config('role', 'authenticated', true);

  INSERT INTO public.history_entries (
    owner_id, entry_type, period_key, title, date_label, summary, confidence,
    sources, conflicting_reports, visibility
  )
  VALUES (
    v_user_a, 'event', 'makkan', 'First Revelation (Personal Study Note)', '~610 CE (approximate)',
    'Summary from personal reading', 'disputed_details',
    '[{"label":"Personal Seerah Study Note","verification":"unverified"}]'::jsonb,
    '[{"report":"Exact night/month differs across reports","source":"User study note"}]'::jsonb,
    'private'
  )
  RETURNING id INTO v_entry_id;

  SELECT count(*) INTO v_cnt FROM public.history_entries WHERE id = v_entry_id;
  INSERT INTO _rls_p6 VALUES (1, CASE WHEN v_cnt = 1 THEN 'PASS' ELSE 'FAIL' END, 'Owner A can read own history entry', 'rows=' || v_cnt);

  -- User B isolation checks
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_user_b::text, 'role', 'authenticated')::text, true);

  SELECT count(*) INTO v_cnt FROM public.history_entries WHERE id = v_entry_id;
  INSERT INTO _rls_p6 VALUES (2, CASE WHEN v_cnt = 0 THEN 'PASS' ELSE 'FAIL' END, 'User B cannot read User A history entry', 'rows=' || v_cnt);

  BEGIN
    INSERT INTO public.history_entries (owner_id, entry_type, period_key, title, visibility)
    VALUES (v_user_a, 'event', 'madinan', 'Spoofed', 'private');
    INSERT INTO _rls_p6 VALUES (3, 'FAIL', 'User B cannot spoof owner_id on history_entries', 'unexpectedly inserted');
  EXCEPTION WHEN insufficient_privilege THEN
    INSERT INTO _rls_p6 VALUES (3, 'PASS', 'User B cannot spoof owner_id on history_entries', SQLSTATE || ': ' || SQLERRM);
  END;

  UPDATE public.history_entries SET title = 'Tampered' WHERE id = v_entry_id;
  GET DIAGNOSTICS v_cnt = ROW_COUNT;
  INSERT INTO _rls_p6 VALUES (4, CASE WHEN v_cnt = 0 THEN 'PASS' ELSE 'FAIL' END, 'User B update affects 0 rows of A history entry', 'rows_updated=' || v_cnt);

  DELETE FROM public.history_entries WHERE id = v_entry_id;
  GET DIAGNOSTICS v_cnt = ROW_COUNT;
  INSERT INTO _rls_p6 VALUES (5, CASE WHEN v_cnt = 0 THEN 'PASS' ELSE 'FAIL' END, 'User B delete affects 0 rows of A history entry', 'rows_deleted=' || v_cnt);

  -- Anon blocked
  PERFORM set_config('request.jwt.claims', '{}', true);
  PERFORM set_config('role', 'anon', true);

  SELECT count(*) INTO v_cnt FROM public.history_entries;
  INSERT INTO _rls_p6 VALUES (6, CASE WHEN v_cnt = 0 THEN 'PASS' ELSE 'FAIL' END, 'Anon cannot read history_entries', 'rows=' || v_cnt);

  PERFORM set_config('role', 'postgres', true);
END;
$$;

SELECT * FROM _rls_p6 ORDER BY test_no;

ROLLBACK;

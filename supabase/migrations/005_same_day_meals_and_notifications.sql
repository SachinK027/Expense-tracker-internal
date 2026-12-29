-- 1) Allow more than one lunch/dinner per day
-- 2) Personal income/expense records for "Mark paid" and "Settle up" (both people)
-- 3) Notifications for new splits, meals and payments + phone push subscriptions
-- Run the whole file in Supabase SQL Editor. Does NOT delete or change existing records. Safe to run twice.

BEGIN;

-- ============================================================
-- 1) SAME-DAY MEALS
-- ============================================================
ALTER TABLE public.tiffin_meals
  DROP CONSTRAINT IF EXISTS tiffin_meals_tiffin_group_id_meal_date_meal_type_key;

-- ============================================================
-- 2) PERSONAL RECORDS FOR PAYMENTS
-- ============================================================
CREATE OR REPLACE FUNCTION public.link_personal_tx(
  p_user UUID, p_type TEXT, p_amount NUMERIC, p_date DATE, p_notes TEXT, p_source_type TEXT, p_source_id UUID
) RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_name TEXT := CASE WHEN p_type = 'expense' THEN 'Group / Shared' ELSE 'Group repayments' END;
  v_category UUID;
BEGIN
  INSERT INTO expense_categories (user_id, name, type, color, icon, is_default)
  VALUES (p_user, v_name, p_type, CASE WHEN p_type = 'expense' THEN '#0ea5e9' ELSE '#22c55e' END, 'users', FALSE)
  ON CONFLICT (user_id, name, type) DO NOTHING;

  SELECT id INTO v_category FROM expense_categories
  WHERE user_id = p_user AND name = v_name AND type = p_type;

  IF NOT EXISTS (
    SELECT 1 FROM personal_transactions
    WHERE user_id = p_user AND source_type = p_source_type AND source_id = p_source_id
  ) THEN
    INSERT INTO personal_transactions
      (user_id, type, amount, category_id, transaction_date, payment_method, notes, source_type, source_id)
    VALUES (p_user, p_type, p_amount, v_category, p_date, 'upi', p_notes, p_source_type, p_source_id);
  END IF;
END;
$$;

-- ============================================================
-- 3) NOTIFICATIONS
-- ============================================================
ALTER TABLE public.notifications ADD COLUMN IF NOT EXISTS pushed_at TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS public.push_subscriptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  endpoint TEXT NOT NULL UNIQUE CHECK (endpoint LIKE 'https://%'),
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_push_subscriptions_user ON public.push_subscriptions(user_id);
ALTER TABLE public.push_subscriptions ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Own push subscriptions" ON public.push_subscriptions;
CREATE POLICY "Own push subscriptions" ON public.push_subscriptions
  FOR ALL TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
REVOKE ALL ON public.push_subscriptions FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.push_subscriptions TO authenticated, service_role;

-- A phone belongs to whoever is logged in on it now
CREATE OR REPLACE FUNCTION public.save_push_subscription(p_endpoint TEXT, p_p256dh TEXT, p_auth TEXT)
RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Not signed in'; END IF;
  INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth)
  VALUES (auth.uid(), p_endpoint, p_p256dh, p_auth)
  ON CONFLICT (endpoint) DO UPDATE
    SET user_id = EXCLUDED.user_id, p256dh = EXCLUDED.p256dh, auth = EXCLUDED.auth;
END;
$$;

CREATE OR REPLACE FUNCTION public.person_name(p_user UUID)
RETURNS TEXT
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT COALESCE((SELECT COALESCE(NULLIF(full_name, ''), split_part(email, '@', 1)) FROM profiles WHERE id = p_user), 'Someone');
$$;

CREATE OR REPLACE FUNCTION public.rupees(p_amount NUMERIC)
RETURNS TEXT LANGUAGE sql IMMUTABLE
AS $$ SELECT '₹' || to_char(p_amount, 'FM999999999990.00'); $$;

-- Split added or edited: tell each person in it (never people outside the split)
CREATE OR REPLACE FUNCTION public.notify_split()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  e RECORD;
  v_actor UUID;
BEGIN
  SELECT ge.id, ge.title, ge.group_id, ge.created_by, ge.created_at, g.name AS group_name
  INTO e
  FROM group_expenses ge JOIN expense_groups g ON g.id = ge.group_id
  WHERE ge.id = NEW.expense_id;

  v_actor := COALESCE(auth.uid(), e.created_by);
  IF e.id IS NOT NULL AND NEW.user_id <> v_actor THEN
    INSERT INTO notifications (user_id, title, message, type, link)
    VALUES (
      NEW.user_id,
      e.group_name,
      format('%s %s "%s". Your share is %s', person_name(v_actor),
        CASE WHEN e.created_at < NOW() - INTERVAL '1 minute' THEN 'updated' ELSE 'added' END,
        e.title, rupees(NEW.share_amount)),
      'info', '/groups/' || e.group_id
    );
  END IF;
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  -- A notification problem must never stop a split from saving
  RAISE WARNING 'notify_split failed: %', SQLERRM;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS notify_split_trigger ON public.expense_participants;
CREATE TRIGGER notify_split_trigger AFTER INSERT ON public.expense_participants
  FOR EACH ROW EXECUTE FUNCTION public.notify_split();

-- Tiffin added or edited: tell each person who ate
CREATE OR REPLACE FUNCTION public.notify_meal()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  INSERT INTO notifications (user_id, title, message, type, link)
  SELECT
    r.user_id,
    g.name,
    format('%s %s %s (%s). Your share is %s', person_name(a.actor),
      CASE WHEN m.created_at < NOW() - INTERVAL '1 minute' THEN 'updated' ELSE 'added' END,
      m.meal_type, to_char(m.meal_date, 'DD Mon'),
      rupees(ROUND(m.total_cost * (1 + r.guest_count) / h.heads, 2))),
    'info', '/tiffin/' || m.tiffin_group_id
  FROM new_rows r
  JOIN tiffin_meals m ON m.id = r.meal_id
  JOIN tiffin_groups g ON g.id = m.tiffin_group_id
  JOIN (SELECT meal_id, SUM(1 + guest_count) AS heads FROM new_rows WHERE consumed GROUP BY meal_id) h ON h.meal_id = r.meal_id
  CROSS JOIN LATERAL (SELECT COALESCE(auth.uid(), m.created_by) AS actor) a
  WHERE r.consumed AND m.total_cost > 0 AND r.user_id <> a.actor;
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'notify_meal failed: %', SQLERRM;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS notify_meal_trigger ON public.tiffin_attendance;
CREATE TRIGGER notify_meal_trigger AFTER INSERT ON public.tiffin_attendance
  REFERENCING NEW TABLE AS new_rows
  FOR EACH STATEMENT EXECUTE FUNCTION public.notify_meal();

-- Mark paid / settle up: personal records for both people + tell the other person
CREATE OR REPLACE FUNCTION public.on_payment_recorded()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  r JSONB := to_jsonb(NEW);
  v_from UUID := (r->>'from_user_id')::UUID;
  v_to UUID := (r->>'to_user_id')::UUID;
  v_amount NUMERIC := (r->>'amount')::NUMERIC;
  v_actor UUID := COALESCE(auth.uid(), (r->>'created_by')::UUID);
  v_group TEXT;
  v_link TEXT;
  v_for TEXT := '';
  v_note TEXT;
BEGIN
  IF TG_TABLE_NAME = 'tiffin_settlements' THEN
    SELECT name INTO v_group FROM tiffin_groups WHERE id = (r->>'tiffin_group_id')::UUID;
    v_link := '/tiffin/' || (r->>'tiffin_group_id');
  ELSE
    SELECT name INTO v_group FROM expense_groups WHERE id = (r->>'group_id')::UUID;
    v_link := '/groups/' || (r->>'group_id');
  END IF;

  IF TG_TABLE_NAME = 'expense_repayments' THEN
    SELECT format(' for "%s"', title) INTO v_for FROM group_expenses WHERE id = (r->>'expense_id')::UUID;
    v_note := v_group || ': paid' || v_for;
    PERFORM link_personal_tx(v_from, 'expense', v_amount, (r->>'payment_date')::DATE, v_note, 'group_repayment', (r->>'id')::UUID);
    PERFORM link_personal_tx(v_to, 'income', v_amount, (r->>'payment_date')::DATE, v_note, 'group_repayment', (r->>'id')::UUID);
  ELSIF TG_TABLE_NAME = 'settlements' THEN
    v_note := v_group || ': settle up';
    PERFORM link_personal_tx(v_from, 'expense', v_amount, (r->>'settlement_date')::DATE, v_note, 'group_settlement', (r->>'id')::UUID);
    PERFORM link_personal_tx(v_to, 'income', v_amount, (r->>'settlement_date')::DATE, v_note, 'group_settlement', (r->>'id')::UUID);
  END IF;

  IF v_to <> v_actor THEN
    INSERT INTO notifications (user_id, title, message, type, link)
    VALUES (v_to, v_group, format('%s paid you %s%s', person_name(v_from), rupees(v_amount), v_for), 'success', v_link);
  END IF;
  IF v_from <> v_actor THEN
    INSERT INTO notifications (user_id, title, message, type, link)
    VALUES (v_from, v_group, format('%s recorded your payment of %s to %s%s', person_name(v_actor), rupees(v_amount),
      CASE WHEN v_to = v_actor THEN 'them' ELSE person_name(v_to) END, v_for), 'success', v_link);
  END IF;
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'on_payment_recorded failed: %', SQLERRM;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS payment_recorded_trigger ON public.expense_repayments;
CREATE TRIGGER payment_recorded_trigger AFTER INSERT ON public.expense_repayments
  FOR EACH ROW EXECUTE FUNCTION public.on_payment_recorded();
DROP TRIGGER IF EXISTS payment_recorded_trigger ON public.settlements;
CREATE TRIGGER payment_recorded_trigger AFTER INSERT ON public.settlements
  FOR EACH ROW EXECUTE FUNCTION public.on_payment_recorded();
DROP TRIGGER IF EXISTS payment_recorded_trigger ON public.tiffin_settlements;
CREATE TRIGGER payment_recorded_trigger AFTER INSERT ON public.tiffin_settlements
  FOR EACH ROW EXECUTE FUNCTION public.on_payment_recorded();

-- Internal helpers must not be callable from the app's public API
REVOKE ALL ON FUNCTION public.link_personal_tx(UUID, TEXT, NUMERIC, DATE, TEXT, TEXT, UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.person_name(UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.save_push_subscription(TEXT, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_push_subscription(TEXT, TEXT, TEXT) TO authenticated;

COMMIT;

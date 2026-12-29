-- ============================================================
-- 070_properties.sql — Real-estate property records
--
-- `properties` holds one row per listing. `property_contacts` links a
-- listing to the people around it (interested lead, buyer, owner), and
-- `deals.property_id` says which listing a deal is about.
--
-- RLS mirrors `contacts` / `deals`: any member reads, agent+ writes.
-- RLS alone cannot stop a caller linking their own row to another
-- account's property or contact id, so two triggers check that, the
-- same way 068 does for deals and pipelines.
--
-- Photos live in the private `property-media` bucket under
-- `account-<account_id>/…` and are served by /api/media (see 069).
-- `properties.photos` keeps those URLs in display order, cover first.
--
-- Idempotent — safe to run multiple times.
-- ============================================================

CREATE TABLE IF NOT EXISTS properties (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id     UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  -- Who added it. SET NULL so removing a teammate keeps the listing.
  user_id        UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  reference_code TEXT,
  title          TEXT NOT NULL CHECK (btrim(title) <> ''),
  area           TEXT,
  property_type  TEXT NOT NULL DEFAULT 'apartment'
    CHECK (property_type IN ('apartment', 'maisonette', 'house', 'villa', 'land', 'commercial', 'other')),
  status         TEXT NOT NULL DEFAULT 'available'
    CHECK (status IN ('available', 'reserved', 'sold', 'withdrawn')),
  condition      TEXT
    CHECK (condition IN ('new', 'under_construction', 'renovated', 'good', 'needs_renovation', 'unfinished')),
  -- NULL means "price on request".
  price          NUMERIC(12,2) CHECK (price >= 0),
  currency       TEXT NOT NULL DEFAULT 'USD',
  size_sqm       NUMERIC(10,2) CHECK (size_sqm > 0),
  plot_sqm       NUMERIC(12,2) CHECK (plot_sqm > 0),
  bedrooms       SMALLINT CHECK (bedrooms >= 0),
  bathrooms      SMALLINT CHECK (bathrooms >= 0),
  -- Free text: listings say "1st & 2nd" or "4th, penthouse".
  floor          TEXT,
  year_built     SMALLINT CHECK (year_built BETWEEN 1500 AND 2200),
  energy_class   TEXT,
  description    TEXT,
  photos         TEXT[] NOT NULL DEFAULT '{}',
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_properties_account_created
  ON properties(account_id, created_at DESC);

DROP TRIGGER IF EXISTS set_updated_at ON properties;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON properties
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

ALTER TABLE properties ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS properties_select ON properties;
CREATE POLICY properties_select ON properties FOR SELECT USING (is_account_member(account_id));
DROP POLICY IF EXISTS properties_insert ON properties;
CREATE POLICY properties_insert ON properties FOR INSERT WITH CHECK (is_account_member(account_id, 'agent'));
DROP POLICY IF EXISTS properties_update ON properties;
CREATE POLICY properties_update ON properties FOR UPDATE USING (is_account_member(account_id, 'agent'));
DROP POLICY IF EXISTS properties_delete ON properties;
CREATE POLICY properties_delete ON properties FOR DELETE USING (is_account_member(account_id, 'agent'));

-- ============================================================
-- property_contacts
-- ============================================================
CREATE TABLE IF NOT EXISTS property_contacts (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id  UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  property_id UUID NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  contact_id  UUID NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  role        TEXT NOT NULL DEFAULT 'interested'
    CHECK (role IN ('interested', 'buyer', 'owner')),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (property_id, contact_id)
);

CREATE INDEX IF NOT EXISTS idx_property_contacts_contact ON property_contacts(contact_id);
CREATE INDEX IF NOT EXISTS idx_property_contacts_account ON property_contacts(account_id);

ALTER TABLE property_contacts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS property_contacts_select ON property_contacts;
CREATE POLICY property_contacts_select ON property_contacts FOR SELECT USING (is_account_member(account_id));
DROP POLICY IF EXISTS property_contacts_insert ON property_contacts;
CREATE POLICY property_contacts_insert ON property_contacts FOR INSERT WITH CHECK (is_account_member(account_id, 'agent'));
DROP POLICY IF EXISTS property_contacts_update ON property_contacts;
CREATE POLICY property_contacts_update ON property_contacts FOR UPDATE USING (is_account_member(account_id, 'agent'));
DROP POLICY IF EXISTS property_contacts_delete ON property_contacts;
CREATE POLICY property_contacts_delete ON property_contacts FOR DELETE USING (is_account_member(account_id, 'agent'));

CREATE OR REPLACE FUNCTION public.enforce_property_contact_account()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM properties p WHERE p.id = NEW.property_id AND p.account_id = NEW.account_id
  ) OR NOT EXISTS (
    SELECT 1 FROM contacts c WHERE c.id = NEW.contact_id AND c.account_id = NEW.account_id
  ) THEN
    RAISE EXCEPTION 'property % and contact % do not both belong to account %',
      NEW.property_id, NEW.contact_id, NEW.account_id
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

ALTER FUNCTION public.enforce_property_contact_account() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.enforce_property_contact_account() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS property_contacts_enforce_account ON property_contacts;
CREATE TRIGGER property_contacts_enforce_account
  BEFORE INSERT OR UPDATE ON property_contacts
  FOR EACH ROW EXECUTE FUNCTION public.enforce_property_contact_account();

-- ============================================================
-- deals.property_id
-- ============================================================
ALTER TABLE deals
  ADD COLUMN IF NOT EXISTS property_id UUID REFERENCES properties(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_deals_property ON deals(property_id);

CREATE OR REPLACE FUNCTION public.enforce_deal_property_account()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.property_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM properties p WHERE p.id = NEW.property_id AND p.account_id = NEW.account_id
  ) THEN
    RAISE EXCEPTION 'deal property % does not belong to account %',
      NEW.property_id, NEW.account_id
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

ALTER FUNCTION public.enforce_deal_property_account() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.enforce_deal_property_account() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS deals_enforce_property_account ON deals;
CREATE TRIGGER deals_enforce_property_account
  BEFORE INSERT OR UPDATE OF account_id, property_id ON deals
  FOR EACH ROW EXECUTE FUNCTION public.enforce_deal_property_account();

-- ============================================================
-- property-media bucket — private, images only, 5 MB each (Meta's
-- image cap, so any listing photo can also be sent on WhatsApp).
-- ============================================================
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'property-media',
  'property-media',
  FALSE,
  5242880,
  ARRAY['image/png', 'image/jpeg', 'image/webp']
)
ON CONFLICT (id) DO UPDATE SET
  public = EXCLUDED.public,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

DROP POLICY IF EXISTS "Members can read property media" ON storage.objects;
CREATE POLICY "Members can read property media"
  ON storage.objects FOR SELECT
  TO authenticated
  USING (
    bucket_id = 'property-media'
    AND EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.user_id = auth.uid()
        AND ('account-' || p.account_id::text) = (storage.foldername(name))[1]
    )
  );

DROP POLICY IF EXISTS "Members can upload property media" ON storage.objects;
CREATE POLICY "Members can upload property media"
  ON storage.objects FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id = 'property-media'
    AND EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.user_id = auth.uid()
        AND p.account_role IN ('owner', 'admin', 'agent')
        AND ('account-' || p.account_id::text) = (storage.foldername(name))[1]
    )
  );

DROP POLICY IF EXISTS "Members can delete property media" ON storage.objects;
CREATE POLICY "Members can delete property media"
  ON storage.objects FOR DELETE
  TO authenticated
  USING (
    bucket_id = 'property-media'
    AND EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.user_id = auth.uid()
        AND p.account_role IN ('owner', 'admin', 'agent')
        AND ('account-' || p.account_id::text) = (storage.foldername(name))[1]
    )
  );

-- ============================================================
-- redeem_invitation — same body as 047, plus `properties` in the
-- "does the old account hold data?" check. Without it, a user whose
-- account holds only listings could join another account and have the
-- old account, listings included, deleted by the cascade.
-- ============================================================
CREATE OR REPLACE FUNCTION public.redeem_invitation(
  p_token_hash TEXT
) RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_id UUID := auth.uid();
  v_inv account_invitations%ROWTYPE;
  v_old_account_id UUID;
  v_old_account_owner UUID;
  v_has_other_members BOOLEAN;
  v_has_data BOOLEAN;
BEGIN
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_inv
  FROM account_invitations
  WHERE token_hash = p_token_hash
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invitation not found' USING ERRCODE = '22023';
  END IF;
  IF v_inv.accepted_at IS NOT NULL THEN
    RAISE EXCEPTION 'Invitation has already been redeemed'
      USING ERRCODE = '22023';
  END IF;
  IF v_inv.expires_at <= NOW() THEN
    RAISE EXCEPTION 'Invitation has expired' USING ERRCODE = '22023';
  END IF;

  SELECT p.account_id, a.owner_user_id
  INTO v_old_account_id, v_old_account_owner
  FROM profiles p
  JOIN accounts a ON a.id = p.account_id
  WHERE p.user_id = v_caller_id
  FOR UPDATE OF p, a;

  IF v_old_account_id IS NULL THEN
    RAISE EXCEPTION 'Caller has no profile' USING ERRCODE = '42501';
  END IF;

  IF v_old_account_id = v_inv.account_id THEN
    RAISE EXCEPTION 'You are already a member of this account'
      USING ERRCODE = '23505';
  END IF;

  IF v_old_account_owner <> v_caller_id THEN
    RAISE EXCEPTION 'You are already in a shared account; sign up with a different email to join this one'
      USING ERRCODE = '23505';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM profiles
    WHERE account_id = v_old_account_id
      AND user_id <> v_caller_id
  ) INTO v_has_other_members;

  IF v_has_other_members THEN
    RAISE EXCEPTION 'Your account has other members; remove them or transfer ownership before joining another account'
      USING ERRCODE = '23505';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM contacts WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM conversations WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM broadcasts WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM automations WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM automation_logs WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM automation_pending_executions WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM flows WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM flow_runs WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM pipelines WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM deals WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM properties WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM property_contacts WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM message_templates WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM tags WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM custom_fields WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM contact_notes WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM whatsapp_config WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM api_keys WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM webhook_endpoints WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM quick_replies WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM notifications WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_configs WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_knowledge_documents WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_knowledge_chunks WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_usage_log WHERE account_id = v_old_account_id
    LIMIT 1
  ) INTO v_has_data;

  IF v_has_data THEN
    RAISE EXCEPTION 'Your account already contains data; sign up with a different email to join this one'
      USING ERRCODE = '23505';
  END IF;

  UPDATE profiles
  SET account_id = v_inv.account_id,
      account_role = v_inv.role
  WHERE user_id = v_caller_id;

  UPDATE account_invitations
  SET accepted_at = NOW(),
      accepted_by_user_id = v_caller_id
  WHERE id = v_inv.id;

  DELETE FROM accounts WHERE id = v_old_account_id;

  RETURN v_inv.account_id;
END;
$$;

ALTER FUNCTION public.redeem_invitation(TEXT) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.redeem_invitation(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.redeem_invitation(TEXT) TO authenticated;

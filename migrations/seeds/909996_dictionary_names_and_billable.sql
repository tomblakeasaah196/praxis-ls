-- ============================================================================
-- SEED (per tenant schema): 909996 the seeded dictionary names without dashes,
-- and the own-cost lines that were seeded billable with no Sale rule.
-- Services audit 15/12/2026: X-04 (decision D3) and FD-01 (decision D4).
--
--   1. The 37 seeded lines whose name carries an em or en dash are renamed:
--      "Bank Caution — Deposit" becomes "Bank Caution (Deposit)", the French
--      "Caution bancaire (dépôt)"; "Haulage Douala – Abéché" becomes "Haulage
--      Douala to Abéché" ("Transport Douala à Abéché"). The French of these 37
--      is written in sentence case, as French is (CLAUDE.md rule six). The
--      other French labels keep 90995's capitals: sentence-casing them is not
--      mechanical (acronyms, place names) and is left to a person.
--   2. The seven seeded descriptions with a dash lose it.
--   3. The rate provider "MSC — Mediterranean Shipping Company" (0634) becomes
--      "MSC (Mediterranean Shipping Company)".
--   4. The 22 own-cost EXPENSE lines seeded billable with no Sale rule are no
--      longer billable: an invoice posts every line through its Sale rule and
--      refuses one without, so a billable flag on them only offered a line no
--      invoice could carry (determination.js NO_POSTING_RULE).
--   5. dictionary_sibling_pair() learns the parenthesised suffix, so a line
--      added later in the new form still pairs with its service.
--
-- A COMPANY'S OWN CHANGE IS LEFT ALONE. Every rename matches the value exactly
-- as seeded (after 90995's Title Case), language by language, so a name or a
-- description a company has rewritten is not touched; step 4 matches the code,
-- the seeded name, the direction, the flag AND the absence of a Sale rule, so
-- a line a company made billable by giving it a Sale rule stays billable.
--
-- WHY A NEW SEED, NOT AN EDIT TO 9080 / 9082. Those have run on every tenant
-- and check-migration-idempotency forbids changing them. A new tenant runs
-- every seed in order, so it runs this after 9080, 9082 and 90995 (909996
-- sorts after 90995 and before 90999) and is given the new names too. Sibling
-- groups are stored ids (14342), so renaming a line does not unpair it.
--
-- IDEMPOTENT: every statement is guarded on the old value; a second run finds
-- nothing to change. Run on both schemas (live and sandbox) like every seed.
-- ============================================================================

-- ── 1. The 37 seeded names, each language on its own ─────────────────────
-- Inline VALUES rather than a temp table: a seed may run inside a caller's
-- transaction with other files (migrator wipeSandbox), so it keeps no state.
UPDATE dictionary_item di
   SET label_en = n.new_en
  FROM (VALUES
  ('#A001', 'Bank Caution — Deposit', 'Bank Caution (Deposit)'),
  ('#A002', 'Permanent Deposit Fees (PDF) — Deposit', 'Permanent Deposit Fees (PDF) (Deposit)'),
  ('#A003', 'Embassy Caution — Deposit', 'Embassy Caution (Deposit)'),
  ('#D066', 'Haulage Abéché – Al Geneina', 'Haulage Abéché to Al Geneina'),
  ('#D067', 'Haulage Douala – Abéché', 'Haulage Douala to Abéché'),
  ('#D115', 'Transportation — Client Account', 'Transportation (Client Account)'),
  ('#D127', 'Bank Caution — Client Account', 'Bank Caution (Client Account)'),
  ('#D128', 'Permanent Deposit Fees (PDF) — Client Account', 'Permanent Deposit Fees (PDF) (Client Account)'),
  ('#D129', 'Embassy Caution — Client Account', 'Embassy Caution (Client Account)'),
  ('#D139', 'Inventory Management — Client Account', 'Inventory Management (Client Account)'),
  ('#D140', 'Lashing — Client Account', 'Lashing (Client Account)'),
  ('#D141', 'Order Picking — Client Account', 'Order Picking (Client Account)'),
  ('#D142', 'Repackaging — Client Account', 'Repackaging (Client Account)'),
  ('#D143', 'Warehouse Storage per Day — Client Account', 'Warehouse Storage per Day (Client Account)'),
  ('#D144', 'Warehouse Handling in — Client Account', 'Warehouse Handling in (Client Account)'),
  ('#D145', 'Warehouse Handling Out — Client Account', 'Warehouse Handling Out (Client Account)'),
  ('#D148', 'Convoy Security — Client Account', 'Convoy Security (Client Account)'),
  ('#D149', 'Crane and Lifting — Client Account', 'Crane and Lifting (Client Account)'),
  ('#D150', 'Driver Allowance — Client Account', 'Driver Allowance (Client Account)'),
  ('#D151', 'Facility Payment (Customs Negotiation) — Client Account', 'Facility Payment (Customs Negotiation) (Client Account)'),
  ('#D152', 'GPS and Tracking — Client Account', 'GPS and Tracking (Client Account)'),
  ('#D153', 'Gate-Pass Fee — Client Account', 'Gate-Pass Fee (Client Account)'),
  ('#D154', 'Heavy-Lift Escort — Client Account', 'Heavy-Lift Escort (Client Account)'),
  ('#D155', 'Out-of-Gauge (OOG) Surcharge — Client Account', 'Out-of-Gauge (OOG) Surcharge (Client Account)'),
  ('#D156', 'Per-Km Haulage — Client Account', 'Per-Km Haulage (Client Account)'),
  ('#D157', 'Stock Insurance — Client Account', 'Stock Insurance (Client Account)'),
  ('#D158', 'Telephony — Client Account', 'Telephony (Client Account)'),
  ('#D159', 'Tolls and Road Fees — Client Account', 'Tolls and Road Fees (Client Account)'),
  ('#D160', 'Truck Rental — Client Account', 'Truck Rental (Client Account)'),
  ('#E037', 'Inventory Management — Own Cost', 'Inventory Management (Own Cost)'),
  ('#E038', 'Lashing — Own Cost', 'Lashing (Own Cost)'),
  ('#E039', 'Order Picking — Own Cost', 'Order Picking (Own Cost)'),
  ('#E040', 'Repackaging — Own Cost', 'Repackaging (Own Cost)'),
  ('#E041', 'Warehouse Storage per Day — Own Cost', 'Warehouse Storage per Day (Own Cost)'),
  ('#E042', 'Warehouse Handling in — Own Cost', 'Warehouse Handling in (Own Cost)'),
  ('#E043', 'Warehouse Handling Out — Own Cost', 'Warehouse Handling Out (Own Cost)'),
  ('#E044', 'Transportation — Own Cost', 'Transportation (Own Cost)')
  ) AS n(code, old_en, new_en)
 WHERE di.code::text = n.code AND di.label_en = n.old_en;

UPDATE dictionary_item di
   SET label_fr = n.new_fr
  FROM (VALUES
  ('#A001', 'Caution Bancaire — Dépôt', 'Caution bancaire (dépôt)'),
  ('#A002', 'Frais sur Caution Permanente (PDF) — Dépôt', 'Frais sur caution permanente (PDF) (dépôt)'),
  ('#A003', 'Caution Ambassade — Dépôt', 'Caution ambassade (dépôt)'),
  ('#D066', 'Transport Abéché – Al Geneina', 'Transport Abéché à Al Geneina'),
  ('#D067', 'Transport Douala – Abéché', 'Transport Douala à Abéché'),
  ('#D115', 'Transport — Pour Compte Client', 'Transport (pour compte client)'),
  ('#D127', 'Caution Bancaire — Pour Compte Client', 'Caution bancaire (pour compte client)'),
  ('#D128', 'Frais sur Caution Permanente (PDF) — Pour Compte Client', 'Frais sur caution permanente (PDF) (pour compte client)'),
  ('#D129', 'Caution Ambassade — Pour Compte Client', 'Caution ambassade (pour compte client)'),
  ('#D139', 'Gestion des Stocks — Pour Compte Client', 'Gestion des stocks (pour compte client)'),
  ('#D140', 'Arrimage et Saisissage — Pour Compte Client', 'Arrimage et saisissage (pour compte client)'),
  ('#D141', 'Préparation de Commandes — Pour Compte Client', 'Préparation de commandes (pour compte client)'),
  ('#D142', 'Reconditionnement — Pour Compte Client', 'Reconditionnement (pour compte client)'),
  ('#D143', 'Magasinage Entrepôt — Pour Compte Client', 'Magasinage entrepôt (pour compte client)'),
  ('#D144', 'Manutention Entrée Entrepôt — Pour Compte Client', 'Manutention entrée entrepôt (pour compte client)'),
  ('#D145', 'Manutention Sortie Entrepôt — Pour Compte Client', 'Manutention sortie entrepôt (pour compte client)'),
  ('#D148', 'Sécurité du Convoi — Pour Compte Client', 'Sécurité du convoi (pour compte client)'),
  ('#D149', 'Grutage et Levage — Pour Compte Client', 'Grutage et levage (pour compte client)'),
  ('#D150', 'Indemnité de Route Chauffeur — Pour Compte Client', 'Indemnité de route chauffeur (pour compte client)'),
  ('#D151', 'Négociation Douane (Facilitation) — Pour Compte Client', 'Négociation douane (facilitation) (pour compte client)'),
  ('#D152', 'Suivi GPS et Télématique — Pour Compte Client', 'Suivi GPS et télématique (pour compte client)'),
  ('#D153', 'Saisie du Ticket de Livraison — Pour Compte Client', 'Saisie du ticket de livraison (pour compte client)'),
  ('#D154', 'Escorte de Colis Lourds — Pour Compte Client', 'Escorte de colis lourds (pour compte client)'),
  ('#D155', 'Surcharge Hors Gabarit (OOG) — Pour Compte Client', 'Surcharge hors gabarit (OOG) (pour compte client)'),
  ('#D156', 'Transport Routier au Kilomètre — Pour Compte Client', 'Transport routier au kilomètre (pour compte client)'),
  ('#D157', 'Assurance des Stocks — Pour Compte Client', 'Assurance des stocks (pour compte client)'),
  ('#D158', 'Téléphonie — Pour Compte Client', 'Téléphonie (pour compte client)'),
  ('#D159', 'Péages et Taxes Routières — Pour Compte Client', 'Péages et taxes routières (pour compte client)'),
  ('#D160', 'Location de Camion — Pour Compte Client', 'Location de camion (pour compte client)'),
  ('#E037', 'Gestion des Stocks — Charge Propre', 'Gestion des stocks (charge propre)'),
  ('#E038', 'Arrimage et Saisissage — Charge Propre', 'Arrimage et saisissage (charge propre)'),
  ('#E039', 'Préparation de Commandes — Charge Propre', 'Préparation de commandes (charge propre)'),
  ('#E040', 'Reconditionnement — Charge Propre', 'Reconditionnement (charge propre)'),
  ('#E041', 'Magasinage Entrepôt — Charge Propre', 'Magasinage entrepôt (charge propre)'),
  ('#E042', 'Manutention Entrée Entrepôt — Charge Propre', 'Manutention entrée entrepôt (charge propre)'),
  ('#E043', 'Manutention Sortie Entrepôt — Charge Propre', 'Manutention sortie entrepôt (charge propre)'),
  ('#E044', 'Transport — Charge Propre', 'Transport (charge propre)')
  ) AS n(code, old_fr, new_fr)
 WHERE di.code::text = n.code AND di.label_fr = n.old_fr;

-- ── 2. The seven seeded descriptions with a dash ─────────────────────────
UPDATE dictionary_item di
   SET description = x.new_desc
  FROM (VALUES
  ('#A001', 'Caution que NOUS déposons auprès de la banque sur nos propres fonds : actif remboursable (275), pas une charge. Bank guarantee WE fund ourselves — a refundable class-2 deposit, not a cost. Use the "Client Account" sibling when the client is merely paying to use a caution already lodged by a third party.', 'Caution que NOUS déposons auprès de la banque sur nos propres fonds : actif remboursable (275), pas une charge. Bank guarantee WE fund ourselves: a refundable class-2 deposit, not a cost. Use the "Client Account" sibling when the client is merely paying to use a caution already lodged by a third party.'),
  ('#D123', 'Doublon de la pénalité de pont-bascule — utiliser la ligne Pénalité de pont-bascule. Superseded duplicate, use the Overweight / Weighbridge Penalty line.', 'Doublon de la pénalité de pont-bascule : utiliser la ligne Pénalité de pont-bascule. Superseded duplicate, use the Overweight / Weighbridge Penalty line.'),
  ('#D143', 'Magasinage dans l''entrepôt d''un tiers, avancé et refacturé à l''identique — le cas courant lorsque notre entrepôt est plein. Storage in a third party''s warehouse, advanced and re-billed at cost — the everyday case when our own warehouse is full.', 'Magasinage dans l''entrepôt d''un tiers, avancé et refacturé à l''identique : le cas courant lorsque notre entrepôt est plein. Storage in a third party''s warehouse, advanced and re-billed at cost: the everyday case when our own warehouse is full.'),
  ('#D151', 'Somme réglée à la douane pour le compte du client et refacturée à l''identique. Amount settled with customs on the client''s behalf and re-billed at cost. Justification obligatoire — receipt always required.', 'Somme réglée à la douane pour le compte du client et refacturée à l''identique. Amount settled with customs on the client''s behalf and re-billed at cost. Justification obligatoire. Receipt always required.'),
  ('#E009', 'Paiement de facilitation lors d''une négociation douanière — charge interne, jamais refacturée. Facilitation payment during a customs negotiation, never re-billed.', 'Paiement de facilitation lors d''une négociation douanière : charge interne, jamais refacturée. Facilitation payment during a customs negotiation, never re-billed.'),
  ('#E037', 'Gestion des stocks achetée sur notre propre bon de commande, refacturée avec marge via la ligne de revenu. Inventory management bought in on our own PO — the client is billed on the revenue sibling with our margin.', 'Gestion des stocks achetée sur notre propre bon de commande, refacturée avec marge via la ligne de revenu. Inventory management bought in on our own PO: the client is billed on the revenue sibling with our margin.'),
  ('#R021', 'Transport routier exécuté par NOTRE flotte : prestation vendue, revenu à part entière. Road movement performed by OUR OWN fleet — a service sold, and revenue in full. Also the line to invoice the client on when the movement was bought in on the "Own Cost" sibling, so the margin lands here.', 'Transport routier exécuté par NOTRE flotte : prestation vendue, revenu à part entière. Road movement performed by OUR OWN fleet: a service sold, and revenue in full. Also the line to invoice the client on when the movement was bought in on the "Own Cost" sibling, so the margin lands here.')
  ) AS x(code, old_desc, new_desc)
 WHERE di.code::text = x.code AND di.description = x.old_desc;

-- ── 3. The seeded MSC rate provider ──────────────────────────────────────
UPDATE rate_provider
   SET name = 'MSC (Mediterranean Shipping Company)'
 WHERE code = 'MSC' AND name = 'MSC — Mediterranean Shipping Company';

-- ── 4. The 22 own-cost lines seeded billable with no Sale rule (D4) ──────
-- The name as seeded, or as step 1 just renamed it.
UPDATE dictionary_item di
   SET is_billable = false
  FROM (VALUES
  ('#E002', 'Bank Charges', 'Bank Charges'),
  ('#E005', 'Convoy Security', 'Convoy Security'),
  ('#E006', 'Crane and Lifting', 'Crane and Lifting'),
  ('#E014', 'Heavy-Lift Escort', 'Heavy-Lift Escort'),
  ('#E018', 'Miscellaneous Expenses', 'Miscellaneous Expenses'),
  ('#E022', 'Office Supplies & Furniture', 'Office Supplies & Furniture'),
  ('#E023', 'Out-of-Gauge (OOG) Surcharge', 'Out-of-Gauge (OOG) Surcharge'),
  ('#E025', 'Per-Km Haulage', 'Per-Km Haulage'),
  ('#E030', 'Staff Transportation', 'Staff Transportation'),
  ('#E031', 'Stock Insurance', 'Stock Insurance'),
  ('#E033', 'Tolls and Road Fees', 'Tolls and Road Fees'),
  ('#E034', 'Truck Rental', 'Truck Rental'),
  ('#E037', 'Inventory Management — Own Cost', 'Inventory Management (Own Cost)'),
  ('#E038', 'Lashing — Own Cost', 'Lashing (Own Cost)'),
  ('#E039', 'Order Picking — Own Cost', 'Order Picking (Own Cost)'),
  ('#E040', 'Repackaging — Own Cost', 'Repackaging (Own Cost)'),
  ('#E041', 'Warehouse Storage per Day — Own Cost', 'Warehouse Storage per Day (Own Cost)'),
  ('#E042', 'Warehouse Handling in — Own Cost', 'Warehouse Handling in (Own Cost)'),
  ('#E043', 'Warehouse Handling Out — Own Cost', 'Warehouse Handling Out (Own Cost)'),
  ('#E044', 'Transportation — Own Cost', 'Transportation (Own Cost)'),
  ('#E045', 'Wagon Demurrage', 'Wagon Demurrage'),
  ('#E046', 'Rail Escort & Security Fee', 'Rail Escort & Security Fee')
  ) AS b(code, seeded_en, renamed_en)
 WHERE di.code::text = b.code
   AND di.direction = 'EXPENSE'
   AND di.is_billable = true
   AND di.label_en IN (b.seeded_en, b.renamed_en)
   AND NOT EXISTS (SELECT 1 FROM posting_rule pr
                    WHERE pr.dictionary_item_id = di.dictionary_item_id AND pr.applies_context = 'sale');

-- #A002 is a refundable deposit lodged with a carrier or port: an asset that
-- comes back, never a charge re-billed to a client. Seeded billable with only
-- a Purchase rule, so the same refusal waited for any invoice carrying it.
UPDATE dictionary_item di
   SET is_billable = false
 WHERE di.code::text = '#A002'
   AND di.direction = 'ASSET'
   AND di.is_billable = true
   AND di.label_en IN ('Permanent Deposit Fees (PDF) — Deposit', 'Permanent Deposit Fees (PDF) (Deposit)')
   AND NOT EXISTS (SELECT 1 FROM posting_rule pr
                    WHERE pr.dictionary_item_id = di.dictionary_item_id AND pr.applies_context = 'sale');

-- ── 5. Pairing reads the new form too ─────────────────────────────────────
-- dictionary_sibling_pair() (14342) pairs a NEW line with the service it
-- belongs to by its name's suffix. After step 1 the seeded lines read
-- "(Client Account)", so a line added later as "Gate-Pass Fee (Client
-- Account)" must pair the same way. Identical to 14342's body but for `sfx`.
CREATE OR REPLACE FUNCTION dictionary_sibling_pair() RETURNS integer
LANGUAGE plpgsql AS $fn$
DECLARE
  -- The suffixes 9082 wrote, either dash, either language, any case, and the
  -- form 909996 renamed them to: "(Client Account)", "(pour compte client)".
  -- No leading \s*: the space before the suffix is removed by trim() below.
  sfx constant text := '(?:[—–-]\s*(?:client account|own cost|deposit|pour compte client|charge propre|d[ée]p[ôo]t)|\(\s*(?:client account|own cost|deposit|pour compte client|charge propre|d[ée]p[ôo]t)\s*\))\s*$';
  g   record;
  v_grp uuid;
  n_grouped int := 0;
BEGIN
  -- Called more than once in one transaction (one trigger firing per INSERT
  -- statement of a seed), so the work table is rebuilt each time.
  -- DESTRUCTIVE: drops only this function's own session-temporary work table (pg_temp._sib) — no tenant data.
  DROP TABLE IF EXISTS pg_temp._sib;
  CREATE TEMP TABLE _sib ON COMMIT DROP AS
  SELECT dictionary_item_id,
         direction,
         lower(trim(regexp_replace(coalesce(label_en, ''), sfx, '', 'i'))) AS base_en,
         lower(trim(regexp_replace(coalesce(label_fr, ''), sfx, '', 'i'))) AS base_fr,
         (coalesce(label_en, '') ~* sfx OR coalesce(label_fr, '') ~* sfx)    AS has_suffix,
         sibling_group AS grp,
         (sibling_group IS NULL) AS free
    FROM dictionary_item
   -- A person confirmed this row stands alone: it is never grouped by name.
   WHERE NOT (sibling_group IS NULL AND sibling_confirmed_at IS NOT NULL);

  -- Pass 1 — English base, then pass 2 — French base. Only bases that still
  -- have an ungrouped row are visited; a row joins the group its base already
  -- has (an existing, stored group first), else a new one.
  FOR g IN
    SELECT base_en AS base, 'en' AS lang FROM _sib WHERE base_en <> ''
     GROUP BY base_en HAVING count(*) > 1 AND bool_or(has_suffix) AND bool_or(free)
    UNION ALL
    SELECT base_fr, 'fr' FROM _sib WHERE base_fr <> ''
     GROUP BY base_fr HAVING count(*) > 1 AND bool_or(has_suffix) AND bool_or(free)
  LOOP
    SELECT s.grp INTO v_grp
      FROM _sib s
     WHERE (CASE g.lang WHEN 'en' THEN s.base_en ELSE s.base_fr END) = g.base
       AND s.grp IS NOT NULL
     ORDER BY s.free  -- false (a stored group) before true (one formed this run)
     LIMIT 1;
    IF v_grp IS NULL THEN v_grp := gen_random_uuid(); END IF;

    -- One row per direction: the first free row of each mode joins, a
    -- duplicate of a mode the group already has does not.
    UPDATE _sib s
       SET grp = v_grp
     WHERE s.free AND s.grp IS NULL
       AND (CASE g.lang WHEN 'en' THEN s.base_en ELSE s.base_fr END) = g.base
       AND NOT EXISTS (SELECT 1 FROM _sib o WHERE o.grp = v_grp AND o.direction = s.direction)
       AND s.dictionary_item_id = (
             SELECT min(x.dictionary_item_id::text)::uuid FROM _sib x
              WHERE (CASE g.lang WHEN 'en' THEN x.base_en ELSE x.base_fr END) = g.base
                AND x.direction = s.direction AND x.free AND x.grp IS NULL);
  END LOOP;

  -- A "group" of one is no group (only rows this run grouped are undone).
  UPDATE _sib SET grp = NULL
   WHERE free
     AND grp IN (SELECT grp FROM _sib WHERE grp IS NOT NULL GROUP BY grp HAVING count(*) < 2);

  UPDATE dictionary_item di
     SET sibling_group = s.grp
    FROM _sib s
   WHERE s.dictionary_item_id = di.dictionary_item_id
     AND s.free AND s.grp IS NOT NULL
     AND di.sibling_group IS NULL;
  GET DIAGNOSTICS n_grouped = ROW_COUNT;
  RETURN n_grouped;
END
$fn$;


-- ============================================================================
-- VERIFY
--   SELECT code, label_en, label_fr FROM dictionary_item
--    WHERE label_en ~ '[—–]' OR label_fr ~ '[—–]' OR description ~ '[—–]';   -- none seeded
--   SELECT code, label_en FROM dictionary_item di
--    WHERE is_billable AND NOT EXISTS (SELECT 1 FROM posting_rule pr
--          WHERE pr.dictionary_item_id = di.dictionary_item_id AND pr.applies_context = 'sale');
--
-- DOWN
--   Reverse each step where the value is still the one written here (the
--   VALUES lists above hold the old and new values):
--   -- UPDATE dictionary_item di SET label_en = n.old_en FROM (VALUES ...) n(code, old_en, new_en)
--   --  WHERE di.code::text = n.code AND di.label_en = n.new_en;
--   -- UPDATE dictionary_item di SET label_fr = n.old_fr FROM (VALUES ...) n(code, old_fr, new_fr)
--   --  WHERE di.code::text = n.code AND di.label_fr = n.new_fr;
--   -- UPDATE dictionary_item di SET description = x.old_desc FROM (VALUES ...) x(code, old_desc, new_desc)
--   --  WHERE di.code::text = x.code AND di.description = x.new_desc;
--   -- UPDATE rate_provider SET name = 'MSC — Mediterranean Shipping Company'
--   --  WHERE code = 'MSC' AND name = 'MSC (Mediterranean Shipping Company)';
--   -- UPDATE dictionary_item SET is_billable = true
--   --  WHERE code::text IN ('#E002', ... the 22 codes of step 4) AND direction = 'EXPENSE'
--   --    AND is_billable = false;
--   -- UPDATE dictionary_item SET is_billable = true
--   --  WHERE code::text = '#A002' AND direction = 'ASSET' AND is_billable = false;
--   -- Re-run 14342's CREATE OR REPLACE FUNCTION dictionary_sibling_pair() for the old `sfx`.
-- ============================================================================

-- ============================================================================
-- SANDBOX TEST-DATA SEED  (Praxis LS / SmartLS)
-- ----------------------------------------------------------------------------
-- Populates a tenant's *sandbox* schema with a realistic Cameroon freight-
-- forwarder dataset so every built screen has something to show and the flows
-- can be clicked end-to-end.
--
-- SAFETY
--   * Targets the `sandbox` schema ONLY (SET search_path below). It never
--     touches `live`. Re-runnable: it no-ops if the marker entity already
--     exists (delete it, or run `npm run db:sandbox:wipe -- --slug=<slug>`,
--     to reseed).
--   * Config seeds (COA 9000, tax 9010, RBAC, settings) are assumed already
--     applied by provisioning — this file references them, doesn't recreate them.
--
-- WHAT IT DOES NOT DO (by design — direct SQL bypasses the service layer)
--   * It does NOT write journal_entry / journal_line rows, so it never trips
--     the ledger invariant triggers (balanced / gap-free entry_no / source_doc).
--   * Finance documents (invoices, receipts, advances, depreciation) are seeded
--     in PRE-POSTING states with entry_id = NULL. Trial balance, statements and
--     true receivables ageing come from POSTED entries, so exercise the money
--     path through the app/API after seeding (see doc/SANDBOX_TESTING.md).
--   * User FKs (owner_user_id, organiser_id, …) are left NULL: sandbox has no
--     app_user rows (auth runs off the live/identity schema). Employee FKs are
--     real (employees are seeded here).
--
-- RUN
--   psql "<tenant-db-conn>" -v ON_ERROR_STOP=1 -f scripts/tenant/seed-sandbox.sql
--   or:  node scripts/tenant/seed-sandbox.js --slug=smartls
-- ============================================================================

SET search_path = sandbox, public;

-- Mirror identity users into the sandbox schema. Business tables carry per-schema
-- FKs to app_user (invoice.issued_by, receipt.created_by, the audit ledger's
-- actor, …), but users live in the LIVE/identity schema and sandbox.app_user is
-- otherwise empty — so any TEST-mode write that stamps the acting user would hit a
-- foreign-key violation. Copy the same rows (same user_ids) so those FKs resolve.
-- Runs every time (outside the idempotency guard) and is safe to repeat.
--
-- Stale-identity handling (bit us on a machine switch, 2026-07-22): app_user has
-- UNIQUE email + username. If a user was re-created in live with a NEW user_id
-- (new PC, wiped live, re-provisioned admin), the sandbox may still hold the OLD
-- row for the same email — the bare ON CONFLICT DO NOTHING then silently drops
-- the new row, and every TEST-mode write 23503s ("Referenced record not found").
-- We can't delete the stale row (old seeded documents may reference its user_id),
-- so tombstone its unique keys first, then mirror. Tombstoned rows keep their
-- user_id (old FKs stay valid) but can never collide or log in here again.
UPDATE app_user u SET
  email = (u.user_id || '.stale@sandbox.invalid')::citext,
  username = NULL,
  status = 'SUSPENDED'
WHERE EXISTS (
  SELECT 1 FROM live.app_user l
  WHERE (l.email = u.email OR (u.username IS NOT NULL AND l.username = u.username))
    AND l.user_id <> u.user_id
);
INSERT INTO app_user SELECT * FROM live.app_user ON CONFLICT (user_id) DO NOTHING;

DO $seed$
DECLARE
  -- entities
  v_ent1 uuid; v_ent2 uuid;
  -- clients
  v_cl1 uuid; v_cl2 uuid; v_cl3 uuid; v_cl4 uuid; v_cl5 uuid; v_cl6 uuid;
  -- suppliers
  v_sup1 uuid; v_sup2 uuid; v_sup3 uuid; v_sup4 uuid; v_sup5 uuid;
  -- employees
  v_emp1 uuid; v_emp2 uuid; v_emp3 uuid; v_emp4 uuid; v_emp5 uuid;
  v_emp6 uuid; v_emp7 uuid; v_emp8 uuid;
  -- dictionary items
  v_di_freight uuid; v_di_transit uuid; v_di_doc uuid; v_di_handling uuid;
  v_di_customs uuid; v_di_thc uuid; v_di_fuel uuid; v_di_ins uuid; v_di_comm uuid;
  -- freight is our own sale (15815), or still paid on behalf in a company not changed yet
  v_sold boolean;
  -- tax codes (looked up from the 9010 seed)
  v_tc_std uuid; v_tc_zero uuid;
  -- treasury
  v_tr_bank uuid; v_tr_cash uuid; v_tr_momo uuid;
  -- service types + milestone template
  v_st_sea uuid; v_st_air uuid; v_st_transit uuid;
  v_mt uuid; v_mt_air uuid; v_mt_transit uuid;
  -- dossiers
  v_do1 uuid; v_do2 uuid; v_do3 uuid; v_do4 uuid; v_do5 uuid;
  -- leads
  v_ld1 uuid; v_ld2 uuid; v_ld3 uuid; v_ld4 uuid;
  -- requests (each one is also the deal: its stage and value)
  v_rq1 uuid; v_rq2 uuid;
  -- meetings
  v_mtg1 uuid;
  -- quotations / costings
  v_q1 uuid; v_q2 uuid; v_co1 uuid; v_co2 uuid;
  -- invoices
  v_inv1 uuid; v_inv2 uuid; v_inv3 uuid; v_inv4 uuid;
  -- procurement
  v_pr1 uuid; v_po1 uuid;
  -- assets / fleet
  v_as_truck uuid; v_as_truck2 uuid; v_as_soft uuid;
  v_veh1 uuid; v_veh2 uuid; v_veh3 uuid;
  -- wms
  v_loc1 uuid; v_loc2 uuid; v_loc3 uuid;
  v_it1 uuid; v_it2 uuid; v_eq1 uuid; v_ob1 uuid;
  v_wo1 uuid;
  -- hr
  v_run1 uuid; v_vac1 uuid; v_app1 uuid; v_kpi1 uuid; v_onb1 uuid; v_trn1 uuid;
BEGIN
  -- Idempotency guard --------------------------------------------------------
  IF EXISTS (SELECT 1 FROM corporate_entity WHERE code = 'SBX') THEN
    RAISE NOTICE 'sandbox already seeded (entity SBX exists) — skipping';
    RETURN;
  END IF;

  -- Lookups into the config seeds -------------------------------------------
  SELECT tax_code_id INTO v_tc_std  FROM tax_code WHERE code='TVA_STD'    ORDER BY effective_from DESC LIMIT 1;
  SELECT tax_code_id INTO v_tc_zero FROM tax_code WHERE code='TVA_EXPORT' ORDER BY effective_from DESC LIMIT 1;

  -- ==========================================================================
  -- 1. MASTER DATA
  -- ==========================================================================
  -- --------------------------------------------------------------------------
  -- The corporate entities, COMPLETE.
  --
  -- These used to carry seven columns — code, legal_name, niu, rccm, address,
  -- doc_prefix, default_language — and nothing else: no legal form, no
  -- incorporation date, no share capital, no contact, and none of the child
  -- rows (registrations, addresses, officers) the entity actually needs.
  --
  -- That was not a cosmetic gap. `corporate_entity.rules.readiness()` requires
  -- legal form, incorporation date, share capital, a public email or phone, at
  -- least one registration, a REGISTERED address and a director or legal
  -- representative before an entity "can print a compliant letterhead" — so on
  -- the sandbox the Entity 360's amber "not yet complete for statutory
  -- documents" callout was PERMANENTLY UNSATISFIABLE, the letterhead's
  -- share-capital block could be switched on but never filled, and
  -- `reconcileCapTable`'s CAPITAL_MISMATCH / PERCENT_MISMATCH checks could
  -- never fire because there was no cap table to reconcile.
  --
  -- A demo tenant whose flagship master record is half-empty teaches everyone
  -- who opens it that the field does not matter. So both entities below are
  -- filled to `readiness().ready === true`, and their cap tables are arithmetic
  -- that BALANCES: shares × nominal equals the stated capital, and the
  -- percentages sum to exactly 100, so the reconciliation renders green rather
  -- than warning about numbers we made up.
  -- --------------------------------------------------------------------------
  INSERT INTO corporate_entity (
      code, legal_name, trading_name, doc_prefix, default_language,
      legal_form, incorporation_date, incorporation_country, incorporation_place,
      share_capital, share_capital_currency, share_capital_paid_up,
      country_code, default_currency, accounting_framework, fiscal_year_start_month,
      email, phone, website, industry, description, headcount, timezone,
      vat_registered, registration_status)
    VALUES ('SBX','Smart Logistics Sandbox SARL','Smart Logistics','SBX','fr',
            'SARL','2019-03-14','CM','Douala',
            10000000, 'XAF', 10000000,
            'CM','XAF','OHADA',1,
            'contact@smartlogistics.example','+237 233 42 10 10','https://smartlogistics.example',
            'Transit & logistique','Commissionnaire agréé en douane, transit maritime et aérien, entreposage.',
            48,'Africa/Douala', true, 'ACTIVE')
    RETURNING entity_id INTO v_ent1;
  INSERT INTO corporate_entity (
      code, legal_name, trading_name, doc_prefix, default_language,
      legal_form, incorporation_date, incorporation_country, incorporation_place,
      share_capital, share_capital_currency, share_capital_paid_up,
      country_code, default_currency, accounting_framework, fiscal_year_start_month,
      email, phone, website, industry, description, headcount, timezone,
      vat_registered, registration_status)
    VALUES ('SBX2','Smart Freight Yaoundé SARL','Smart Freight','SBY','fr',
            'SARL','2021-07-02','CM','Yaoundé',
            5000000, 'XAF', 5000000,
            'CM','XAF','OHADA',1,
            'contact@smartfreight.example','+237 222 31 55 20','https://smartfreight.example',
            'Transit & logistique','Transit hinterland et transport terrestre vers le Tchad et la RCA.',
            17,'Africa/Douala', true, 'ACTIVE')
    RETURNING entity_id INTO v_ent2;

  -- Registrations. The same NIU/RCCM already on the entity, as the CHILD rows
  -- readiness() and the compliance screens actually read — the columns on
  -- `corporate_entity` are the letterhead's copy, not the register.
  INSERT INTO entity_registration (entity_id, country_code, kind, number, issuing_authority, issued_on, is_primary, verified)
  VALUES
    (v_ent1,'CM','NIU','M0209SBX0001','Direction Générale des Impôts','2019-03-20',true,true),
    (v_ent1,'CM','RCCM','RC/DLA/2019/B/1234','Greffe du Tribunal de Première Instance de Douala','2019-03-14',false,true),
    (v_ent2,'CM','NIU','M0209SBX0002','Direction Générale des Impôts','2021-07-08',true,true),
    (v_ent2,'CM','RCCM','RC/YAO/2021/B/5678','Greffe du Tribunal de Première Instance de Yaoundé','2021-07-02',false,true);

  -- A REGISTERED office each (what readiness() checks for), plus the trading
  -- address that differs from it — which is the case the letterhead and the
  -- statutory documents have to tell apart.
  INSERT INTO entity_address (entity_id, type, line1, line2, city, region, country_code, po_box, is_primary)
  VALUES
    (v_ent1,'REGISTERED','Zone Industrielle de Bonabéri','Rue de la Douane','Douala','Littoral','CM','BP 4521',true),
    (v_ent1,'TRADING','Port Autonome de Douala','Bâtiment C, Bureau 214','Douala','Littoral','CM',NULL,false),
    (v_ent2,'REGISTERED','Avenue Kennedy','Immeuble Tsinga, 3e étage','Yaoundé','Centre','CM','BP 1180',true);

  -- Officers and shareholders.
  --
  -- THE CAP TABLE BALANCES ON PURPOSE. 1 000 shares at 10 000 XAF nominal is
  -- exactly the 10 000 000 XAF of stated capital, and 60 + 40 is exactly 100 —
  -- so `reconcileCapTable` returns balanced:true with no findings. Seeding
  -- numbers that did NOT reconcile would have every sandbox user meet a warning
  -- banner on day one and learn to ignore it.
  INSERT INTO entity_person (
      entity_id, role, holder_type, full_name, title, nationality, country_of_residence,
      email, phone, share_class, share_count, share_nominal_value, ownership_percent, voting_percent,
      is_primary_contact, effective_from, is_active)
  --
  -- ONE ROW PER ROLE, even for the same human. `reconcileCapTable` counts only
  -- rows whose role is SHAREHOLDER, so a gérant who also owns 60% needs a
  -- LEGAL_REPRESENTATIVE row AND a SHAREHOLDER row — putting the shares on the
  -- officer row instead leaves them invisible to the cap table, and the
  -- reconciliation then reports UNDER_ALLOCATED and CAPITAL_MISMATCH against
  -- capital that is in fact fully subscribed. (Found by running the real
  -- reconciler over this seed rather than by reading it.)
  VALUES
    (v_ent1,'LEGAL_REPRESENTATIVE','PERSON','Marc-Aurèle Ngassa','Gérant','CM','CM',
     'm.ngassa@smartlogistics.example','+237 699 10 20 30',NULL,NULL,NULL,NULL,NULL,true,'2019-03-14',true),
    (v_ent1,'SHAREHOLDER','PERSON','Marc-Aurèle Ngassa',NULL,'CM','CM',
     'm.ngassa@smartlogistics.example',NULL,'ORD',600,10000,60,60,false,'2019-03-14',true),
    (v_ent1,'SHAREHOLDER','PERSON','Sylvie Ondoa Mballa',NULL,'CM','CM',
     's.ondoa@smartlogistics.example',NULL,'ORD',400,10000,40,40,false,'2019-03-14',true),
    (v_ent1,'DIRECTOR','PERSON','Jean-Pierre Fotso','Directeur des Opérations','CM','CM',
     'jp.fotso@smartlogistics.example','+237 677 45 66 77',NULL,NULL,NULL,NULL,NULL,false,'2020-01-06',true),
    (v_ent2,'LEGAL_REPRESENTATIVE','PERSON','Marc-Aurèle Ngassa','Gérant','CM','CM',
     'm.ngassa@smartlogistics.example','+237 699 10 20 30',NULL,NULL,NULL,NULL,NULL,true,'2021-07-02',true),
    (v_ent2,'SHAREHOLDER','COMPANY','Smart Logistics Sandbox SARL',NULL,NULL,'CM',
     'contact@smartlogistics.example',NULL,'ORD',350,10000,70,70,false,'2021-07-02',true),
    (v_ent2,'SHAREHOLDER','PERSON','Marc-Aurèle Ngassa',NULL,'CM','CM',
     'm.ngassa@smartlogistics.example',NULL,'ORD',150,10000,30,30,false,'2021-07-02',true);

  -- A named contact that is not an officer — the person a client actually
  -- emails, which is a different question from who signs.
  INSERT INTO entity_contact (entity_id, name, title, email, phone, is_primary, language)
  VALUES
    (v_ent1,'Aïcha Bouba','Responsable Clientèle','a.bouba@smartlogistics.example','+237 233 42 10 12',true,'fr'),
    (v_ent2,'Rodrigue Etoa','Chef d''Agence','r.etoa@smartfreight.example','+237 222 31 55 21',true,'fr');

  INSERT INTO client_master (ref,entity_id,name,niu,payment_terms_days,credit_limit,cached_receivables,cached_overdue,is_withholding_agent)
    VALUES ('SBX-CL-0001',v_ent1,'Brasseries du Cameroun SA','M0100CL0001',30,50000000,7200000,1200000,true)  RETURNING client_id INTO v_cl1;
  INSERT INTO client_master (ref,entity_id,name,niu,payment_terms_days,credit_limit,cached_receivables,cached_overdue)
    VALUES ('SBX-CL-0002',v_ent1,'Dangote Cement Cameroon','M0100CL0002',45,80000000,15400000,0)              RETURNING client_id INTO v_cl2;
  INSERT INTO client_master (ref,entity_id,name,niu,payment_terms_days,credit_limit,cached_receivables,cached_overdue)
    VALUES ('SBX-CL-0003',v_ent1,'Total Energies Marketing CM','M0100CL0003',30,60000000,3100000,3100000)     RETURNING client_id INTO v_cl3;
  INSERT INTO client_master (ref,entity_id,name,niu,payment_terms_days,credit_limit)
    VALUES ('SBX-CL-0004',v_ent1,'CIMENCAM','M0100CL0004',60,40000000)                                        RETURNING client_id INTO v_cl4;
  INSERT INTO client_master (ref,entity_id,name,niu,payment_terms_days,credit_limit)
    VALUES ('SBX-CL-0005',v_ent2,'Guinness Cameroun SA','M0100CL0005',30,25000000)                            RETURNING client_id INTO v_cl5;
  INSERT INTO client_master (ref,entity_id,name,niu,payment_terms_days,credit_limit)
    VALUES ('SBX-CL-0006',v_ent2,'SODECOTON','M0100CL0006',90,30000000)                                       RETURNING client_id INTO v_cl6;

  INSERT INTO supplier_master (ref,entity_id,name,supplier_type,payment_method,momo_network,momo_number,rating)
    VALUES ('SBX-SS-0001',v_ent1,'Maersk Cameroun','SHIPPING_LINE','BANK',NULL,NULL,5)              RETURNING supplier_id INTO v_sup1;
  INSERT INTO supplier_master (ref,entity_id,name,supplier_type,payment_method,rating)
    VALUES ('SBX-SS-0002',v_ent1,'MSC Cameroun','SHIPPING_LINE','BANK',4)                           RETURNING supplier_id INTO v_sup2;
  INSERT INTO supplier_master (ref,entity_id,name,supplier_type,payment_method,momo_network,momo_number,rating)
    VALUES ('SBX-SS-0003',v_ent1,'Transit Express Douala','SUBCONTRACTOR','MOBILE_MONEY','MTN','677889900',4) RETURNING supplier_id INTO v_sup3;
  INSERT INTO supplier_master (ref,entity_id,name,supplier_type,payment_method,is_non_resident,rating)
    VALUES ('SBX-SS-0004',v_ent1,'Bolloré Logistics France','FREIGHT_AGENT','BANK',true,5)          RETURNING supplier_id INTO v_sup4;
  INSERT INTO supplier_master (ref,entity_id,name,supplier_type,payment_method,rating)
    VALUES ('SBX-SS-0005',v_ent2,'Total Carburants CM','FUEL','BANK',3)                             RETURNING supplier_id INTO v_sup5;

  INSERT INTO employee (entity_id,full_name,department,job_title,employment_type,cnps_number,base_salary,risk_class_rate,signatory_name,is_driver)
    VALUES (v_ent1,'Amara Nkeng','Management','Directeur Général','PERMANENT','CN-000001',2500000,0.0175,'Amara Nkeng',false) RETURNING employee_id INTO v_emp1;
  INSERT INTO employee (entity_id,full_name,department,job_title,employment_type,cnps_number,base_salary,risk_class_rate)
    VALUES (v_ent1,'Brigitte Fotso','Finance','Chef Comptable','PERMANENT','CN-000002',1200000,0.0175)         RETURNING employee_id INTO v_emp2;
  INSERT INTO employee (entity_id,full_name,department,job_title,employment_type,cnps_number,base_salary,risk_class_rate)
    VALUES (v_ent1,'Cédric Mballa','Operations','Responsable Opérations','PERMANENT','CN-000003',950000,0.025)  RETURNING employee_id INTO v_emp3;
  INSERT INTO employee (entity_id,full_name,department,job_title,employment_type,cnps_number,base_salary,risk_class_rate)
    VALUES (v_ent1,'Diane Ngo','Sales','Commerciale Senior','PERMANENT','CN-000004',780000,0.0175)             RETURNING employee_id INTO v_emp4;
  INSERT INTO employee (entity_id,full_name,department,job_title,employment_type,cnps_number,base_salary,risk_class_rate,is_driver)
    VALUES (v_ent1,'Emmanuel Tchoua','Fleet','Chauffeur Poids Lourd','PERMANENT','CN-000005',420000,0.05,true) RETURNING employee_id INTO v_emp5;
  INSERT INTO employee (entity_id,full_name,department,job_title,employment_type,cnps_number,base_salary,risk_class_rate,is_driver)
    VALUES (v_ent1,'Francis Ekwalla','Fleet','Chauffeur','PERMANENT','CN-000006',400000,0.05,true)            RETURNING employee_id INTO v_emp6;
  INSERT INTO employee (entity_id,full_name,department,job_title,employment_type,cnps_number,base_salary,risk_class_rate)
    VALUES (v_ent1,'Grace Abena','Warehouse','Magasinière','PERMANENT','CN-000007',450000,0.025)               RETURNING employee_id INTO v_emp7;
  INSERT INTO employee (entity_id,full_name,department,job_title,employment_type,cnps_number,base_salary,risk_class_rate)
    VALUES (v_ent2,'Henri Sadi','HR','Responsable RH','PERMANENT','CN-000008',900000,0.0175)                   RETURNING employee_id INTO v_emp8;

  -- Dictionary items — RESOLVED FROM THE REAL CATALOGUE, NOT INVENTED HERE ---
  --
  -- This block used to mint eight of its own rows (FRET-MER, COM-TRANSIT,
  -- FRAIS-DOC, MANUT, DROITS-DOUANE, THC, CARBURANT, ASSURANCE) with hand-
  -- written codes and the pre-0630 lean schema. They were the ONLY free-form
  -- codes anywhere in the product, and because they were written before
  -- `direction` existed, 0630's category→direction backfill swept six of them
  -- into REVENUE in one go. That is why TEST mode showed "Sea freight" and
  -- "Cargo insurance" as revenue while LIVE had them, correctly, as
  -- disbursements — and why an audit run against TEST reached wrong
  -- conclusions about the catalogue.
  --
  -- The catalogue seeds (9080/9081/9082) run against EVERY schema, this one
  -- included, so the real 210-row catalogue is already sitting here. The demo
  -- data now points at it instead of shadowing it with duplicates.
  --
  -- DIRECTION OF TRAVEL IS ONE-WAY. LIVE is the source: a catalogue change
  -- reaches sandbox on the next seed run. Nothing here can travel back —
  -- `SET search_path = sandbox` at the top of this file means every write
  -- below lands in the sandbox schema, and live.dictionary_item is not
  -- reachable from it. The prices and shipping-line data set here are
  -- deliberately sandbox-local for that reason.
  SELECT dictionary_item_id, direction = 'REVENUE' INTO v_di_freight, v_sold FROM dictionary_item
   WHERE lower(label_en) = 'ocean freight' AND is_active ORDER BY (direction = 'REVENUE') DESC, code LIMIT 1;
  SELECT dictionary_item_id INTO v_di_transit  FROM dictionary_item WHERE code = '#R010';  -- Service Charges
  SELECT dictionary_item_id INTO v_di_doc      FROM dictionary_item WHERE code = '#D028';  -- Documentation Fee
  SELECT dictionary_item_id INTO v_di_handling FROM dictionary_item WHERE code = '#D049';  -- Equipment & Cargo Handling
  SELECT dictionary_item_id INTO v_di_customs  FROM dictionary_item WHERE code = '#D030';  -- Customs Duties & Taxes
  SELECT dictionary_item_id INTO v_di_thc      FROM dictionary_item WHERE code = '#D114';  -- Terminal Handling Charges
  SELECT dictionary_item_id INTO v_di_fuel     FROM dictionary_item WHERE code = '#E011';  -- Fuel
  SELECT dictionary_item_id INTO v_di_ins      FROM dictionary_item WHERE code = '#D078';  -- Local Insurance
  SELECT dictionary_item_id INTO v_di_comm     FROM dictionary_item WHERE code = '#R001';  -- Commission on Disbursements

  -- Fail loudly rather than seeding a half-wired sandbox: a NULL here would
  -- surface much later as a dossier with no lines and no explanation.
  IF v_di_freight IS NULL OR v_di_transit IS NULL OR v_di_doc IS NULL
     OR v_di_handling IS NULL OR v_di_customs IS NULL OR v_di_thc IS NULL
     OR v_di_fuel IS NULL OR v_di_ins IS NULL OR v_di_comm IS NULL THEN
    RAISE EXCEPTION 'sandbox seed: financial dictionary not present in this schema — run the 90xx seeds first';
  END IF;

  -- Sandbox-local demo pricing on the shared catalogue rows.
  UPDATE dictionary_item SET default_price = v.price, service_type_key = v.svc
    FROM (VALUES ((SELECT code::text FROM dictionary_item WHERE dictionary_item_id = v_di_freight),1800000::numeric,'SEA_FREIGHT_IMPORT'),
                 ('#R010', 350000,NULL), ('#D028',  75000,NULL),
                 ('#D049', 220000,NULL), ('#D078', 120000,NULL))
         AS v(code, price, svc)
   WHERE dictionary_item.code = v.code;

  -- Expense rates (feeds costing simulators).
  --
  -- 0634 replaced this table's free-text `shipping_line` / `variant` pair with
  -- real relations — rate_provider and the CONTAINER_TYPE dictionary_ref — and
  -- DROPPED both columns, which left this seed inserting into a shape that no
  -- longer exists. The rows are the same three rates; they now resolve their
  -- provider and container type by code, which is the point of the change: a
  -- rate is scoped by picking a real row, not by typing a string that happens
  -- to match another string.
  INSERT INTO expense_rate (dictionary_item_id, rate_provider_id, container_type_ref_id, rate)
  SELECT v_di_freight, rp.rate_provider_id, ct.ref_id, v.rate
    FROM (VALUES
      ('MAERSK', 'FT20', 1650000::numeric),
      ('MAERSK', 'FT40', 2400000::numeric),
      ('MSC',    'FT40', 2300000::numeric)
    ) AS v(provider_code, container_code, rate)
    JOIN rate_provider  rp ON rp.kind = 'SHIPPING_LINE'  AND rp.code = v.provider_code
    JOIN dictionary_ref ct ON ct.kind = 'CONTAINER_TYPE' AND ct.code = v.container_code;

  -- Treasury accounts, each in its category and on a ledger account entries can post to. 571 and 5381 are
  -- headings (not postable), so the cash box and the wallet get a leaf of their own, minted as the product
  -- mints one (6 digits under the category's parent). Without a category every chip read (0) and the 360
  -- asked for a category nobody could set (audit 15/12/2026, G-01).
  INSERT INTO chart_of_accounts (code,parent_code,label_fr,label_en,class,normal_balance,is_postable,requires_analytic,entity_id,is_system,is_active)
    VALUES ('571101','571','Caisse siège Douala','Caisse siège Douala',5,'D',true,false,v_ent1,false,true),
           ('538110','5381','MTN Mobile Money','MTN Mobile Money',5,'D',true,false,v_ent1,false,true)
    ON CONFLICT (code) DO NOTHING;
  INSERT INTO treasury_account (entity_id,kind,category_id,label,coa_code,currency)
    VALUES (v_ent1,'BANK',(SELECT treasury_category_id FROM treasury_category WHERE code='BANK'),'Afriland First Bank 521-1','5211','XAF')
    RETURNING treasury_account_id INTO v_tr_bank;
  INSERT INTO treasury_account (entity_id,kind,category_id,label,coa_code,currency)
    VALUES (v_ent1,'CASH',(SELECT treasury_category_id FROM treasury_category WHERE code='CASH'),'Caisse siège Douala','571101','XAF')
    RETURNING treasury_account_id INTO v_tr_cash;
  INSERT INTO treasury_account (entity_id,kind,category_id,label,coa_code,momo_network,momo_fee_account,currency)
    VALUES (v_ent1,'MOMO',(SELECT treasury_category_id FROM treasury_category WHERE code='MTN_MOMO'),'MTN Mobile Money','538110','MTN','631','XAF')
    RETURNING treasury_account_id INTO v_tr_momo;

  -- Accounting journals (VT/AC/BQ/PAIE/OD) + an OPEN period per entity — required
  -- before anything can post to the ledger (journal_entry.buildAndInsert looks both
  -- up by entity). Without these the money-path seeder 422s "No journal for BQ".
  INSERT INTO journal (code,name,entity_id) VALUES
    ('VT','Ventes',v_ent1),('AC','Achats',v_ent1),('BQ','Banque',v_ent1),('PAIE','Paie',v_ent1),('OD','Opérations diverses',v_ent1),
    ('VT','Ventes',v_ent2),('AC','Achats',v_ent2),('BQ','Banque',v_ent2),('PAIE','Paie',v_ent2),('OD','Opérations diverses',v_ent2)
    ON CONFLICT (entity_id,code) DO NOTHING;
  -- 15260 already opened each company's monthly periods (its trigger fires on
  -- the INSERTs above). The demo's money path posts on TODAY's date, so the
  -- current year is added only where no month of it exists yet: never a
  -- yearly period on top of the monthly ones.
  INSERT INTO accounting_period (entity_id,code,starts_on,ends_on,status)
    SELECT e, to_char(CURRENT_DATE,'YYYY'), date_trunc('year',CURRENT_DATE)::date, (date_trunc('year',CURRENT_DATE)+interval '1 year - 1 day')::date, 'OPEN'
      FROM unnest(ARRAY[v_ent1, v_ent2]) AS e
     WHERE NOT EXISTS (SELECT 1 FROM accounting_period p WHERE p.entity_id = e
                         AND p.starts_on <= (date_trunc('year',CURRENT_DATE)+interval '1 year - 1 day')::date
                         AND p.ends_on >= date_trunc('year',CURRENT_DATE)::date)
    ON CONFLICT (entity_id,code) DO NOTHING;

  -- ==========================================================================
  -- 2. OPERATIONS — service taxonomy, dossiers, milestones
  -- ==========================================================================
  -- The service taxonomy is no longer this seed's to create: 9080 seeds all
  -- twelve service types as `is_system`, so these three INSERTs collided on
  -- service_type_key_key and took the whole transaction with them. Claim the
  -- seeded row instead — DO NOTHING rather than DO UPDATE, because 9080's
  -- names and territories are the canonical ones and this seed's older
  -- lower-case variants should not overwrite them.
  INSERT INTO service_type (key,name_fr,name_en,territory,is_system)
    VALUES ('SEA_FREIGHT_IMPORT','Fret maritime import','Sea freight import','INTERNATIONAL_IMPORT',true)
    ON CONFLICT (key) DO NOTHING;
  SELECT service_type_id INTO v_st_sea FROM service_type WHERE key = 'SEA_FREIGHT_IMPORT';

  INSERT INTO service_type (key,name_fr,name_en,territory)
    VALUES ('AIR_FREIGHT_IMPORT','Fret aérien import','Air freight import','INTERNATIONAL_IMPORT')
    ON CONFLICT (key) DO NOTHING;
  SELECT service_type_id INTO v_st_air FROM service_type WHERE key = 'AIR_FREIGHT_IMPORT';

  INSERT INTO service_type (key,name_fr,name_en,territory)
    VALUES ('HINTERLAND_TRANSIT','Transit hinterland','Hinterland transit','DOMESTIC_INLAND')
    ON CONFLICT (key) DO NOTHING;
  SELECT service_type_id INTO v_st_transit FROM service_type WHERE key = 'HINTERLAND_TRANSIT';

  -- Milestone chains are NOT this seed's to author either. 9091 seeds a real
  -- fourteen-stage chain for every service type, and 0680 exists precisely to
  -- repair the tenants that got the five-stage demo chain below first — so
  -- creating it again would re-open the defect that migration closes. The demo
  -- chain is kept only as a fallback for a service type that somehow has no
  -- template at all; on a migrated tenant these three blocks are no-ops and the
  -- dossiers below instantiate against the shipped chain.
  SELECT milestone_template_id INTO v_mt
    FROM milestone_template WHERE service_type_id = v_st_sea AND is_active
    ORDER BY version DESC LIMIT 1;
  IF v_mt IS NULL THEN
    INSERT INTO milestone_template (service_type_id,version) VALUES (v_st_sea,1) RETURNING milestone_template_id INTO v_mt;
    INSERT INTO milestone_template_stage (milestone_template_id,stage_seq,code,label_fr,label_en,default_offset_days) VALUES
      (v_mt,1,'BOOKING','Réservation','Booking',0),
      (v_mt,2,'DEPARTURE','Départ navire','Vessel departure',5),
      (v_mt,3,'ARRIVAL','Arrivée port','Port arrival',30),
      (v_mt,4,'CUSTOMS','Dédouanement','Customs clearance',33),
      (v_mt,5,'DELIVERY','Livraison finale','Final delivery',37);
  END IF;

  -- Air + hinterland templates. Only SEA had one, so an air or transit dossier
  -- could not be instantiated at all (milestone.service throws 422 NO_TEMPLATE)
  -- and its 360 tab read "no milestone chain seeded for this file yet" with no
  -- way to fix it from the UI. Offsets are shorter than sea for air, longer for
  -- the N'Djamena corridor, so due-date behaviour differs visibly between modes.
  SELECT milestone_template_id INTO v_mt_air
    FROM milestone_template WHERE service_type_id = v_st_air AND is_active
    ORDER BY version DESC LIMIT 1;
  IF v_mt_air IS NULL THEN
    INSERT INTO milestone_template (service_type_id,version) VALUES (v_st_air,1) RETURNING milestone_template_id INTO v_mt_air;
    INSERT INTO milestone_template_stage (milestone_template_id,stage_seq,code,label_fr,label_en,default_offset_days) VALUES
      (v_mt_air,1,'BOOKING','Réservation','Booking',0),
      (v_mt_air,2,'DEPARTURE','Départ vol','Flight departure',2),
      (v_mt_air,3,'ARRIVAL','Arrivée aéroport','Airport arrival',4),
      (v_mt_air,4,'CUSTOMS','Dédouanement','Customs clearance',6),
      (v_mt_air,5,'DELIVERY','Livraison finale','Final delivery',8);
  END IF;

  SELECT milestone_template_id INTO v_mt_transit
    FROM milestone_template WHERE service_type_id = v_st_transit AND is_active
    ORDER BY version DESC LIMIT 1;
  IF v_mt_transit IS NULL THEN
    INSERT INTO milestone_template (service_type_id,version) VALUES (v_st_transit,1) RETURNING milestone_template_id INTO v_mt_transit;
    INSERT INTO milestone_template_stage (milestone_template_id,stage_seq,code,label_fr,label_en,default_offset_days) VALUES
      (v_mt_transit,1,'T1_LODGED','Déclaration T1 déposée','T1 declaration lodged',0),
      (v_mt_transit,2,'ESCORT','Escorte douanière','Customs escort',2),
      (v_mt_transit,3,'BORDER','Passage frontière','Border crossing',5),
      (v_mt_transit,4,'ARRIVAL','Arrivée destination','Destination arrival',8),
      (v_mt_transit,5,'DISCHARGE','Déchargement','Discharge',9);
  END IF;

  INSERT INTO dossier (ref,entity_id,client_id,service_type_id,status,incoterm,bl_mawb,vessel_flight,pol,pod,customs_regime,eta,ata)
    VALUES ('SBX-2026-0001',v_ent1,v_cl1,v_st_sea,'IN_PROGRESS','CIF','MAEU12345678','MSC LUCIA','Antwerp','Douala','IM4',CURRENT_DATE-5,NULL) RETURNING dossier_id INTO v_do1;
  INSERT INTO dossier (ref,entity_id,client_id,service_type_id,status,incoterm,bl_mawb,vessel_flight,pol,pod,customs_regime,eta,ata)
    VALUES ('SBX-2026-0002',v_ent1,v_cl2,v_st_sea,'COMPLETED','FOB','MSCU87654321','MAERSK SELAH','Shanghai','Douala','IM4',CURRENT_DATE-20,CURRENT_DATE-18) RETURNING dossier_id INTO v_do2;
  INSERT INTO dossier (ref,entity_id,client_id,service_type_id,status,incoterm,pol,pod,customs_regime,eta)
    VALUES ('SBX-2026-0003',v_ent1,v_cl3,v_st_transit,'IN_PROGRESS','DAP','Douala','Ndjamena','IM8',CURRENT_DATE+3) RETURNING dossier_id INTO v_do3;
  INSERT INTO dossier (ref,entity_id,client_id,service_type_id,status,incoterm,bl_mawb,vessel_flight,pol,pod,eta)
    VALUES ('SBX-2026-0004',v_ent1,v_cl4,v_st_air,'IN_PROGRESS','CIP','ET-0982341','ET901','Paris CDG','Douala',CURRENT_DATE-2) RETURNING dossier_id INTO v_do4;
  INSERT INTO dossier (ref,entity_id,client_id,service_type_id,status,incoterm,pol,pod)
    VALUES ('SBX-2026-0005',v_ent2,v_cl5,v_st_sea,'OPEN','CFR','Tema','Douala') RETURNING dossier_id INTO v_do5;

  -- Milestone chains. Previously ONLY v_do1 got one, so four of five dossiers
  -- showed an empty 360 Milestones tab and no Control Tower progress bar (the bar
  -- hides on a null progress — "not tracked" is not "not started"). Each chain
  -- below sits at a deliberately different completion so the bars, the SLA card
  -- and the milestone list all have something distinguishable to render:
  --   v_do1  2/5 DONE = 40%   (sea, in progress)
  --   v_do2  5/5 DONE = 100%  (sea, completed — has an ATA, feeds on-time SLA)
  --   v_do3  1/5 DONE = 20%   (transit corridor, just lodged)
  --   v_do4  3/5 DONE = 60%   (air, cleared customs)
  --   v_do5  0/5 DONE = 0%    (sea, open — proves 0% renders a bar, unlike null)
  -- They follow the rule every file follows (15758): opening starts the first
  -- milestone, a file is under way once one is done, and the closed one is done.
  INSERT INTO milestone_instance (dossier_id,stage_seq,code,label,label_en,due_date,status,completed_at) VALUES
    (v_do1,1,'BOOKING','Réservation','Booking',CURRENT_DATE-10,'DONE',now()-interval '10 days'),
    (v_do1,2,'DEPARTURE','Départ navire','Vessel departure',CURRENT_DATE-5,'DONE',now()-interval '5 days'),
    (v_do1,3,'ARRIVAL','Arrivée port','Port arrival',CURRENT_DATE+2,'IN_PROGRESS',NULL),
    (v_do1,4,'CUSTOMS','Dédouanement','Customs clearance',CURRENT_DATE+5,'PENDING',NULL),
    (v_do1,5,'DELIVERY','Livraison finale','Final delivery',CURRENT_DATE+9,'PENDING',NULL),

    (v_do2,1,'BOOKING','Réservation','Booking',CURRENT_DATE-50,'DONE',now()-interval '50 days'),
    (v_do2,2,'DEPARTURE','Départ navire','Vessel departure',CURRENT_DATE-45,'DONE',now()-interval '45 days'),
    (v_do2,3,'ARRIVAL','Arrivée port','Port arrival',CURRENT_DATE-20,'DONE',now()-interval '20 days'),
    (v_do2,4,'CUSTOMS','Dédouanement','Customs clearance',CURRENT_DATE-19,'DONE',now()-interval '19 days'),
    (v_do2,5,'DELIVERY','Livraison finale','Final delivery',CURRENT_DATE-18,'DONE',now()-interval '18 days'),

    (v_do3,1,'T1_LODGED','Déclaration T1 déposée','T1 declaration lodged',CURRENT_DATE-1,'DONE',now()-interval '1 day'),
    (v_do3,2,'ESCORT','Escorte douanière','Customs escort',CURRENT_DATE+1,'IN_PROGRESS',NULL),
    (v_do3,3,'BORDER','Passage frontière','Border crossing',CURRENT_DATE+4,'PENDING',NULL),
    (v_do3,4,'ARRIVAL','Arrivée destination','Destination arrival',CURRENT_DATE+7,'PENDING',NULL),
    (v_do3,5,'DISCHARGE','Déchargement','Discharge',CURRENT_DATE+8,'PENDING',NULL),

    (v_do4,1,'BOOKING','Réservation','Booking',CURRENT_DATE-6,'DONE',now()-interval '6 days'),
    (v_do4,2,'DEPARTURE','Départ vol','Flight departure',CURRENT_DATE-4,'DONE',now()-interval '4 days'),
    (v_do4,3,'ARRIVAL','Arrivée aéroport','Airport arrival',CURRENT_DATE-2,'DONE',now()-interval '2 days'),
    (v_do4,4,'CUSTOMS','Dédouanement','Customs clearance',CURRENT_DATE+1,'IN_PROGRESS',NULL),
    (v_do4,5,'DELIVERY','Livraison finale','Final delivery',CURRENT_DATE+3,'PENDING',NULL),

    (v_do5,1,'BOOKING','Réservation','Booking',CURRENT_DATE+2,'IN_PROGRESS',NULL),
    (v_do5,2,'DEPARTURE','Départ navire','Vessel departure',CURRENT_DATE+7,'PENDING',NULL),
    (v_do5,3,'ARRIVAL','Arrivée port','Port arrival',CURRENT_DATE+32,'PENDING',NULL),
    (v_do5,4,'CUSTOMS','Dédouanement','Customs clearance',CURRENT_DATE+35,'PENDING',NULL),
    (v_do5,5,'DELIVERY','Livraison finale','Final delivery',CURRENT_DATE+39,'PENDING',NULL);
  UPDATE milestone_instance SET actual_start = now() WHERE status = 'IN_PROGRESS' AND dossier_id IN (v_do1,v_do3,v_do4,v_do5);
  UPDATE dossier SET closed_at = now()-interval '18 days', closed_by_name = 'Praxis' WHERE dossier_id = v_do2;
  INSERT INTO q_ticket (dossier_id,raised_by,subject,body,status)
    VALUES (v_do1,'Brasseries, M. Eyoum','ETA update?','Please confirm the revised arrival date.','OPEN');

  INSERT INTO transit_order (dossier_id,ot_number,customs_regime,service_direction,declared_value,submitted_docs)
    VALUES (v_do3,'OT-2026-0031','IM8','IMPORT',45000000,'["BL","Facture","Packing list"]');
  INSERT INTO delivery_note (dossier_id,doc_number,consignee,city_zone,contact_person)
    VALUES (v_do2,'BL-2026-0009','Dangote Cement','Douala — Bonabéri','M. Njoya');

  -- ==========================================================================
  -- 3. SALES & CRM
  -- ==========================================================================
  INSERT INTO lead (company_name,contact_name,email,phone,source,service_interest,status,client_id)
    VALUES ('SABC Boissons','Paul Etoa','p.etoa@sabc.example','+237677001122','WEBSITE','Sea freight import','OPEN',v_cl1) RETURNING lead_id INTO v_ld1;
  INSERT INTO lead (company_name,contact_name,email,phone,source,service_interest,status)
    VALUES ('Chococam SA','Marie Bilong','m.bilong@chococam.example','+237699223344','REFERRAL','Customs clearance','OPEN') RETURNING lead_id INTO v_ld2;
  INSERT INTO lead (company_name,contact_name,email,source,service_interest,status)
    VALUES ('Nestlé Cameroun','Jean Kamga','j.kamga@nestle.example','CAMPAIGN','Hinterland transit','OPEN') RETURNING lead_id INTO v_ld3;
  INSERT INTO lead (company_name,contact_name,email,source,service_interest,status,archived_reason,archived_at)
    VALUES ('Prometal','Alice Fon','a.fon@prometal.example','MANUAL','Air freight','ARCHIVED','Chose a competitor on price',now()) RETURNING lead_id INTO v_ld4;

  INSERT INTO meeting (subject,lead_id,scheduled_at) VALUES ('Découverte besoins fret — SABC',v_ld1,now()+interval '2 days') RETURNING meeting_id INTO v_mtg1;
  INSERT INTO meeting_note (meeting_id,body,is_minutes) VALUES (v_mtg1,'Client importe ~40 conteneurs/an depuis Anvers. Sensible aux délais de dédouanement.',true);

  -- The deal lives on the request since the Sales lean revamp (D3): its stage
  -- and value, on the company row it belongs to. Opportunities, proposals and
  -- pipeline stages were retired in PR 7.
  INSERT INTO quote_request (lead_id,client_id,entity_id,intake_channel,title,stage,estimated_value,currency,service_category,incoterm,service_type_id)
    VALUES (v_ld1,v_cl1,v_ent1,'MANUAL','SABC, contrat cadre fret maritime','QUOTED',72000000,'XAF','Sea freight import','FOB',
            (SELECT service_type_id FROM service_type WHERE key = 'SEA_FREIGHT_IMPORT')) RETURNING quote_request_id INTO v_rq1;
  INSERT INTO quote_request (lead_id,entity_id,intake_channel,title,stage,estimated_value,currency,service_category,service_type_id)
    VALUES (v_ld2,v_ent1,'MANUAL','Chococam, dédouanement récurrent','CONTACTED',18000000,'XAF','Customs clearance',
            (SELECT service_type_id FROM service_type WHERE key = 'SEA_FREIGHT_IMPORT')) RETURNING quote_request_id INTO v_rq2;

  INSERT INTO success_story (title,dossier_id,summary,is_published,ai_generated)
    VALUES ('Dédouanement express pour Dangote',v_do2,'Réduction du délai de dédouanement de 30%.',true,true);
  INSERT INTO contact_enquiry (name,email,subject,message,status)
    VALUES ('Visiteur Web','prospect@visiteur.example','Demande de devis','Nous cherchons un transitaire pour import Chine.','NEW');

  -- ==========================================================================
  -- 4. COMMERCIAL — costing, quotations, simulators
  -- ==========================================================================
  INSERT INTO costing (dossier_id,doc_number,margin_percent,status)
    VALUES (v_do1,'SBX-CST-0001',18.5,'APPROVED_LOCKED') RETURNING costing_id INTO v_co1;
  -- Ocean freight is ours: bought from the carrier, resold with our margin
  -- (15815). The flag follows the charge's own nature, v_sold: a costing line
  -- that disagrees with its dictionary item teaches the operator the wrong thing.
  INSERT INTO costing_line (costing_id,dictionary_item_id,label,qty,unit_cost,is_disbursement) VALUES
    (v_co1,v_di_freight,'Fret maritime 40ft',40,2000000,NOT v_sold),
    (v_co1,v_di_customs,'Droits de douane',1,8500000,true),
    (v_co1,v_di_thc,'THC',40,180000,true);
  INSERT INTO costing (dossier_id,doc_number,margin_percent,status)
    VALUES (v_do3,'SBX-CST-0002',22.0,'SUBMITTED_FOR_VALIDATION') RETURNING costing_id INTO v_co2;
  INSERT INTO cost_entry (dossier_id,dictionary_item_id,category,amount) VALUES
    (v_do1,v_di_customs,'Débours douane',8500000),
    (v_do1,v_di_freight,'Fret',80000000);

  INSERT INTO quotation (doc_number,entity_id,client_id,dossier_id,costing_id,quote_request_id,margin_percent,total_ht,total_ttc,status,valid_until)
    VALUES ('SBX-QUO-0001',v_ent1,v_cl1,v_do1,v_co1,v_rq1,18.5,0,0,'SENT',CURRENT_DATE+20) RETURNING quotation_id INTO v_q1;
  INSERT INTO quotation_line (quotation_id,dictionary_item_id,label,qty,unit_cost,unit_price,is_disbursement,tax_code_id,line_no) VALUES
    (v_q1,v_di_freight,'Fret maritime 40ft',40,2000000,CASE WHEN v_sold THEN 2400000 ELSE 2000000 END,NOT v_sold,CASE WHEN v_sold THEN v_tc_std END,1),
    (v_q1,v_di_transit,'Commission de transit',40,250000,350000,false,v_tc_std,2),
    (v_q1,v_di_customs,'Droits de douane (débours)',1,8500000,8500000,true,NULL,3);
  INSERT INTO quotation (doc_number,entity_id,client_id,dossier_id,margin_percent,total_ht,total_ttc,status,valid_until)
    VALUES ('SBX-QUO-0002',v_ent1,v_cl3,v_do3,22.0,0,0,'DRAFT',CURRENT_DATE+30) RETURNING quotation_id INTO v_q2;
  -- A draft priced on its worksheet (owner, 17/12/2026): each line with its
  -- cost, so the Help picture shows the margin as Sales see it. Each charge
  -- keeps its catalogue nature (E2E-09): the disbursements at cost, the
  -- margin on the freight and our fees, 5% on what we advance (#R001).
  INSERT INTO quotation_line (quotation_id,dictionary_item_id,label,qty,unit_cost,unit_price,is_disbursement,tax_code_id,line_no) VALUES
    (v_q2,v_di_freight,'Fret maritime 20ft',10,1600000,CASE WHEN v_sold THEN 1850000 ELSE 1600000 END,NOT v_sold,CASE WHEN v_sold THEN v_tc_std END,1),
    (v_q2,v_di_handling,'Manutention',10,150000,150000,true,NULL,2),
    (v_q2,v_di_customs,'Droits de douane',1,3500000,3500000,true,NULL,3),
    (v_q2,v_di_transit,'Commission de transit',1,900000,1500000,false,v_tc_std,4),
    (v_q2,v_di_comm,'Commission sur débours',1,0,CASE WHEN v_sold THEN 250000 ELSE 1050000 END,false,v_tc_std,5);
  -- Their totals are what their lines come to, as the product works them out.
  UPDATE quotation q SET total_ht = s.ht, total_ttc = s.ht + s.vat
    FROM (SELECT l.quotation_id, SUM(l.qty * l.unit_price) AS ht,
                 SUM(ROUND(l.qty * l.unit_price * COALESCE(tc.rate_percent, 0) / 100)) AS vat
            FROM quotation_line l LEFT JOIN tax_code tc ON tc.tax_code_id = l.tax_code_id
           WHERE l.quotation_id IN (v_q1, v_q2) GROUP BY l.quotation_id) s
   WHERE q.quotation_id = s.quotation_id;

  INSERT INTO extra_charge_simulation (dossier_id,shipping_line,container_variant,free_days,out_of_port_on,total_amount)
    VALUES (v_do1,'Maersk','40ft',7,CURRENT_DATE-2,450000);

  -- ==========================================================================
  -- 5. FINANCE (documents in pre-posting states; entry_id NULL — see header)
  -- ==========================================================================
  -- Customs duties advanced for the client (#D030, disbursement, no VAT of ours)
  -- plus our commission on them (#R001, revenue, VAT at 19.25%): what we pay for
  -- the client is billed at cost, and what we earn on it is a line of its own.
  --   service_ht 3 500 000 · VAT 673 750 · disbursements 35 000 000
  INSERT INTO invoice (entity_id,client_id,dossier_id,type,doc_number,service_ht,disbursement_total,vat_total,total_ttc,status,payment_due_on,issued_by)
    VALUES (v_ent1,v_cl1,v_do1,'PROFORMA','SBX-PRO-0001',3500000,35000000,673750,39173750,'ISSUED_LOCKED',CURRENT_DATE+15,NULL) RETURNING invoice_id INTO v_inv1;
  INSERT INTO invoice_line (invoice_id,dictionary_item_id,label,qty,unit_price,is_disbursement,tax_code_id,line_ht,line_no) VALUES
    (v_inv1,v_di_customs,'Droits de douane (provision)',1,35000000,true,NULL,35000000,1),
    (v_inv1,v_di_comm,'Commission sur débours',1,3500000,false,v_tc_std,3500000,2);

  --   service_ht 7 000 000 · VAT 1 347 500 · disbursements 13 500 000
  -- Handling moved with its catalogue row (#D049): the terminal invoices it, so
  -- it re-bills at cost and carries no VAT of ours.
  INSERT INTO invoice (entity_id,client_id,dossier_id,type,doc_number,service_ht,disbursement_total,vat_total,total_ttc,status,payment_due_on)
    VALUES (v_ent1,v_cl2,v_do2,'FINAL','SBX-INV-0001',7000000,13500000,1347500,21847500,'APPROVED_LOCKED',CURRENT_DATE-5) RETURNING invoice_id INTO v_inv2;
  INSERT INTO invoice_line (invoice_id,dictionary_item_id,label,qty,unit_price,is_disbursement,tax_code_id,line_ht,line_no) VALUES
    (v_inv2,v_di_transit,'Commission de transit',1,7000000,false,v_tc_std,7000000,1),
    (v_inv2,v_di_handling,'Manutention',1,5000000,true,NULL,5000000,2),
    (v_inv2,v_di_customs,'Droits de douane (débours)',1,8500000,true,NULL,8500000,3);

  INSERT INTO invoice (entity_id,client_id,dossier_id,type,doc_number,service_ht,vat_total,total_ttc,status,payment_due_on)
    VALUES (v_ent1,v_cl3,v_do3,'FINAL','SBX-INV-0002',26000000,5005000,31005000,'DRAFT',CURRENT_DATE+30) RETURNING invoice_id INTO v_inv3;
  INSERT INTO invoice (entity_id,client_id,dossier_id,type,doc_number,service_ht,vat_total,total_ttc,status,payment_due_on)
    VALUES (v_ent1,v_cl1,v_do1,'FINAL','SBX-INV-0003',3000000,577500,3577500,'DRAFT',CURRENT_DATE-20) RETURNING invoice_id INTO v_inv4;

  INSERT INTO advance (client_id,dossier_id,amount,received_on,applied_amount)
    VALUES (v_cl1,v_do1,20000000,CURRENT_DATE-10,0);
  INSERT INTO payment_receipt (client_id,method,treasury_account_id,amount,received_on,status)
    VALUES (v_cl2,'BANK',v_tr_bank,15000000,CURRENT_DATE-3,'DRAFT') RETURNING receipt_id INTO v_inv1; -- reuse var slot
  INSERT INTO payment_allocation (receipt_id,invoice_id,amount) VALUES (v_inv1,v_inv2,15000000);

  INSERT INTO regie_advance (holder_user_id,amount,justified_amount,issued_on,policy_window_days,state)
    VALUES (NULL,2000000,500000,CURRENT_DATE-10,7,'PARTIALLY_JUSTIFIED');

  -- Fixed assets (feed fleet + depreciation)
  INSERT INTO asset (entity_id,tag,label,coa_asset_code,coa_depr_code,acquisition_cost,useful_life_months,acquired_on)
    VALUES (v_ent1,'SBX-AST-0001','Camion Renault Kerax (LT-4471)','245','2845',65000000,120,CURRENT_DATE-400) RETURNING asset_id INTO v_as_truck;
  INSERT INTO asset (entity_id,tag,label,coa_asset_code,coa_depr_code,acquisition_cost,useful_life_months,acquired_on)
    VALUES (v_ent1,'SBX-AST-0002','Camion Sinotruk (LT-5588)','245','2845',48000000,120,CURRENT_DATE-200) RETURNING asset_id INTO v_as_truck2;
  INSERT INTO asset (entity_id,tag,label,coa_asset_code,coa_depr_code,acquisition_cost,useful_life_months,acquired_on)
    VALUES (v_ent1,'SBX-AST-0003','Licence logiciel ERP','213',NULL,9000000,36,CURRENT_DATE-90) RETURNING asset_id INTO v_as_soft;
  INSERT INTO depreciation_schedule (asset_id,period_code,amount,posted) VALUES
    (v_as_truck,'2026-01',541666,false),
    (v_as_truck,'2026-02',541666,false);

  -- ==========================================================================
  -- 6. FLEET
  -- ==========================================================================
  INSERT INTO vehicle (entity_id,asset_id,registration,category,status)
    VALUES (v_ent1,v_as_truck,'LT-4471','truck','ACTIVE') RETURNING vehicle_id INTO v_veh1;
  INSERT INTO vehicle (entity_id,asset_id,registration,category,status)
    VALUES (v_ent1,v_as_truck2,'LT-5588','truck','ACTIVE') RETURNING vehicle_id INTO v_veh2;
  INSERT INTO vehicle (entity_id,registration,category,status)
    VALUES (v_ent1,'CE-2290','company_car','ACTIVE') RETURNING vehicle_id INTO v_veh3;
  INSERT INTO vehicle_compliance (vehicle_id,kind,expires_on) VALUES
    (v_veh1,'insurance',CURRENT_DATE+40),
    (v_veh1,'visite_technique',CURRENT_DATE+12),
    (v_veh2,'insurance',CURRENT_DATE-5);
  INSERT INTO fuel_log (vehicle_id,odometer,litres,cost,dossier_id) VALUES
    (v_veh1,124500,320,224000,v_do3),
    (v_veh1,125100,300,210000,v_do3),
    (v_veh2,88000,280,196000,NULL);
  INSERT INTO driver_license (employee_id,license_class,license_number,issued_on,expires_on)
    VALUES (v_emp5,'Poids lourd C/E','CM-DL-778812',CURRENT_DATE-800,CURRENT_DATE+25);
  INSERT INTO driver_license (employee_id,license_class,license_number,issued_on,expires_on)
    VALUES (v_emp6,'Poids lourd C','CM-DL-993410',CURRENT_DATE-500,CURRENT_DATE-10);
  INSERT INTO fleet_dispatch (vehicle_id,driver_employee_id,dossier_id,check_out_at,odometer_out,status)
    VALUES (v_veh1,v_emp5,v_do3,now()-interval '6 hours',124500,'OUT');
  INSERT INTO work_order (vehicle_id,kind,description,status,cost,opened_on)
    VALUES (v_veh2,'CORRECTIVE','Remplacement plaquettes de frein','IN_PROGRESS',350000,CURRENT_DATE-1) RETURNING work_order_id INTO v_wo1;
  INSERT INTO work_order_part (work_order_id,label,qty,unit_cost) VALUES (v_wo1,'Plaquettes de frein',4,45000);
  INSERT INTO fleet_incident (vehicle_id,driver_employee_id,occurred_at,description,severity,status)
    VALUES (v_veh1,v_emp5,now()-interval '20 days','Éraflure latérale au port','MINOR','UNDER_REVIEW');

  -- ==========================================================================
  -- 7. WAREHOUSE (WMS)
  -- ==========================================================================
  INSERT INTO warehouse_location (zone,aisle,rack,bin,capacity_units) VALUES ('A','01','R1','B1',100) RETURNING location_id INTO v_loc1;
  INSERT INTO warehouse_location (zone,aisle,rack,bin,capacity_units) VALUES ('A','01','R1','B2',100) RETURNING location_id INTO v_loc2;
  INSERT INTO warehouse_location (zone,yard,capacity_units) VALUES ('YARD','Y1',500) RETURNING location_id INTO v_loc3;
  INSERT INTO grn_inbound (dossier_id,qa_status,putaway_location) VALUES (v_do2,'PASSED',v_loc1);
  INSERT INTO inventory_item (sku,description,owner_client_id,dossier_id,location_id,qty_on_hand,uom,state)
    VALUES ('CLI-BRAS-001','Palettes malt (client)',v_cl1,v_do1,v_loc1,120,'pallet','AVAILABLE') RETURNING inventory_item_id INTO v_it1;
  INSERT INTO inventory_item (sku,description,owner_client_id,dossier_id,location_id,qty_on_hand,uom,state)
    VALUES ('CLI-DANG-001','Sacs ciment (client)',v_cl2,v_do2,v_loc3,4000,'bag','DISPATCHED') RETURNING inventory_item_id INTO v_it2;
  INSERT INTO stock_movement (inventory_item_id,movement_kind,qty,to_location) VALUES
    (v_it1,'INBOUND',120,v_loc1),
    (v_it2,'DISPATCH',4000,NULL);
  INSERT INTO outbound_order (dossier_id,client_id,status,dispatched_at)
    VALUES (v_do2,v_cl2,'DISPATCHED',now()-interval '2 days') RETURNING outbound_order_id INTO v_ob1;
  INSERT INTO outbound_line (outbound_order_id,inventory_item_id,qty,picked,packed) VALUES (v_ob1,v_it2,4000,true,true);
  INSERT INTO wms_equipment (label,status,location_id) VALUES ('Chariot élévateur 3T','IN_USE',v_loc1) RETURNING wms_equipment_id INTO v_eq1;
  INSERT INTO cycle_count (location_id,counted_by,discrepancy) VALUES (v_loc1,NULL,'{"expected":120,"counted":118}');

  -- ==========================================================================
  -- 8. PROCUREMENT
  -- ==========================================================================
  INSERT INTO purchase_request (doc_number,department,justification,status)
    VALUES ('SBX-PR-0001','Fleet','Achat pneus poids lourd','APPROVED') RETURNING pr_id INTO v_pr1;
  INSERT INTO purchase_order (pr_id,supplier_id,dossier_id,doc_number,expense_category,total_ttc,status)
    VALUES (v_pr1,v_sup3,NULL,'SBX-PO-0001','OVERHEAD',2400000,'ISSUED_LOCKED') RETURNING po_id INTO v_po1;
  INSERT INTO purchase_order_item (po_id,label,qty,unit_price) VALUES
    (v_po1,'Pneus 315/80 R22.5',6,400000);
  INSERT INTO goods_received_note (po_id,supplier_invoice_ref,three_way_matched)
    VALUES (v_po1,'FAC-TED-2026-114',true);

  -- ==========================================================================
  -- 9. HR
  -- ==========================================================================
  INSERT INTO payroll_component (code,name,kind,is_taxable,coa_code,is_system) VALUES
    ('BASE','Salaire de base','EARNING',true,'661',true),
    ('TRANSPORT_ALLOW','Prime de transport','EARNING',false,'661',false),
    ('CNPS_EE','CNPS retraite (salarié)','DEDUCTION',false,'4313',true),
    ('IRPP','IRPP + CAC','DEDUCTION',false,'4471',true)
    ON CONFLICT DO NOTHING;
  INSERT INTO payroll_run (entity_id,period_code,status)
    VALUES (v_ent1,'2026-06','COMPUTED') RETURNING payroll_run_id INTO v_run1;
  INSERT INTO payroll_run_item (payroll_run_id,employee_id,gross,net_pay,breakdown) VALUES
    (v_run1,v_emp1,2500000,1875000,'{"base":2500000,"cnps_ee":105000,"irpp":420000}'),
    (v_run1,v_emp2,1200000,948000,'{"base":1200000,"cnps_ee":50400,"irpp":150000}'),
    (v_run1,v_emp5,420000,378000,'{"base":420000,"cnps_ee":17640,"irpp":12000}');
  INSERT INTO leave_request (employee_id,kind,starts_on,ends_on,amount,status) VALUES
    (v_emp4,'leave',CURRENT_DATE+7,CURRENT_DATE+14,NULL,'REQUESTED'),
    (v_emp3,'salary_advance',CURRENT_DATE,CURRENT_DATE,300000,'APPROVED');
  INSERT INTO attendance_log (employee_id,clock_in_at,clock_out_at) VALUES
    (v_emp3,now()-interval '9 hours',now()-interval '1 hour'),
    (v_emp7,now()-interval '8 hours',now()-interval '30 minutes');
  INSERT INTO vacancy (title,department,description,status,posted_to_website)
    VALUES ('Déclarant en douane','Operations','Poste basé à Douala, 3+ ans d''expérience.','OPEN',true) RETURNING vacancy_id INTO v_vac1;
  INSERT INTO job_applicant (vacancy_id,full_name,email,status)
    VALUES (v_vac1,'Sandrine Manga','s.manga@candidat.example','SHORTLISTED') RETURNING applicant_id INTO v_app1;
  INSERT INTO hr_contract (employee_id,kind,effective_on,status)
    VALUES (v_emp4,'EMPLOYMENT',CURRENT_DATE-365,'SIGNED');
  INSERT INTO kpi_target (employee_id,set_by,period_code,metric,target_value,weight)
    VALUES (v_emp4,NULL,'2026-06','Chiffre d''affaires signé',50000000,40) RETURNING kpi_target_id INTO v_kpi1;
  INSERT INTO appraisal (kpi_target_id,employee_id,period_code,actual_value,rating,comments)
    VALUES (v_kpi1,v_emp4,'2026-06',42000000,3.8,'Bon trimestre, pipeline solide.');
  INSERT INTO sop_document (title,category,version_no) VALUES ('Procédure dédouanement IM4','Operations',2);
  INSERT INTO onboarding_checklist (employee_id,status) VALUES (v_emp8,'OPEN') RETURNING onboarding_checklist_id INTO v_onb1;
  INSERT INTO onboarding_item (onboarding_checklist_id,label,is_done) VALUES
    (v_onb1,'Signature du contrat',true),
    (v_onb1,'Compte email créé',true),
    (v_onb1,'Formation SIRH',false);
  INSERT INTO training (title,scheduled_on,facilitator,status)
    VALUES ('Sécurité en entrepôt',CURRENT_DATE+10,'HSE Cameroun','SCHEDULED') RETURNING training_id INTO v_trn1;
  INSERT INTO training_attendance (training_id,employee_id,attended) VALUES (v_trn1,v_emp7,false);
  INSERT INTO talent_pool (applicant_id,full_name,skills,notes)
    VALUES (v_app1,'Sandrine Manga','Douane, SYDONIA, anglais','Bon profil, à recontacter.');
  INSERT INTO succession_plan (role_title,incumbent_id,successor_id,readiness)
    VALUES ('Responsable Opérations',v_emp3,v_emp4,'1_2_years');

  RAISE NOTICE 'Sandbox seed complete: entity SBX + full business dataset.';
END
$seed$;

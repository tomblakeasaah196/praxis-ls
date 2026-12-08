-- ============================================================================
-- SEED (PLATFORM DB): 9170 one permission per Smart Comms tab (owner, 08/12/2026).
--
-- "If I open Joel Efala and take off his permissions to the Smart Comms, he
-- should not even see the module at all." Smart Comms has five tabs and hung on
-- three keys, one of which (MOD-64) also opened the Vault's documents and
-- signatures. So a person could not be given Mail without Chat, nor lose Chat
-- without losing the Vault. The owner decided one switch per tab:
--
--   Chat           MOD-64T   new
--   Mail           MOD-72    unchanged
--   Client Inbox   MOD-64C   unchanged
--   Calls          MOD-64V   new
--   Email Setup    MOD-64S   new
--
-- MOD-64 stays the Vault's documents and signatures, so it moves to the family
-- the Vault sits in. The tenant half, which copies existing grants so nobody
-- gains or loses anything on the day, is 909990.
--
-- The `name` written here is only the fallback: the permissions list reads the
-- screen names in packages/shared/data/modules.js (catalogue.repo.js `named`).
-- A seed rather than a platform migration because 9100, which inserts the
-- catalogue, is itself a seed: a migration would run before it on a fresh
-- platform database and find no MOD-64 to move.
-- ============================================================================

INSERT INTO platform.module_catalogue (module_key, group_key, name, sort_order, is_core) VALUES
 ('MOD-64T','monitor','Smart Comms: Chat',110,true),
 ('MOD-64V','monitor','Smart Comms: Calls',112,true),
 ('MOD-64S','monitor','Smart Comms: Email Setup',113,true)
ON CONFLICT (module_key) DO NOTHING;

UPDATE platform.module_catalogue
   SET name = 'Vault & Compliance: Documents & Signatures', group_key = 'configure'
 WHERE module_key = 'MOD-64';

UPDATE platform.module_catalogue SET name = 'Smart Comms: Mail' WHERE module_key = 'MOD-72';
UPDATE platform.module_catalogue SET name = 'Smart Comms: Client Inbox' WHERE module_key = 'MOD-64C';

-- The features follow the tab they switch on, so the console files them there.
UPDATE platform.feature_catalogue SET module_key = 'MOD-64T'
 WHERE feature_key IN ('comms', 'whatsapp', 'instagram');
UPDATE platform.feature_catalogue SET module_key = 'MOD-64V'
 WHERE feature_key IN ('calls', 'call_recording');
UPDATE platform.feature_catalogue SET module_key = 'MOD-72'
 WHERE feature_key LIKE 'mail.%' AND module_key = 'MOD-64';

-- DOWN
-- UPDATE platform.feature_catalogue SET module_key = 'MOD-64'
--  WHERE module_key IN ('MOD-64T', 'MOD-64V') OR (feature_key LIKE 'mail.%' AND module_key = 'MOD-72');
-- UPDATE platform.module_catalogue SET name = 'Smart Comms & Signatures', group_key = 'monitor'
--  WHERE module_key = 'MOD-64';
-- UPDATE platform.module_catalogue SET name = 'Mail & Correspondence' WHERE module_key = 'MOD-72';
-- UPDATE platform.module_catalogue SET name = 'Smart Comms — Client inbox' WHERE module_key = 'MOD-64C';
-- DELETE FROM platform.module_catalogue WHERE module_key IN ('MOD-64T', 'MOD-64V', 'MOD-64S');

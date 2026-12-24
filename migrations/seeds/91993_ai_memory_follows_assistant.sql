-- ============================================================================
-- SEED (PLATFORM DB) — 91993 Praxis AI's memory comes on with the assistant.
--
-- Owner decision, 23/12/2026. `ai.vectorization` is the company memory of
-- Praxis AI: the cards it recalls by meaning, and the mail threads the mailbox
-- searches by meaning. It was seeded 'off' (9100, 9110), so a company whose
-- assistant had been switched on still answered from an empty memory until
-- somebody found a third switch.
--
-- From here the memory follows the assistant:
--
--   default_state 'on'                      a plan that includes it has it on,
--   depends_on    {ai.assistant.backend}    while the assistant can answer.
--
-- `ai.assistant.backend` itself depends on `ai.assistant`, and both stay 'off'
-- by default: switching the assistant on for a company is still a deliberate
-- act in the platform console, and it is the ONE act now. With the assistant
-- off the dependency keeps the memory off, exactly as before
-- (provisioning.service `enforceDependencies`).
--
-- What does not change: a company's own override wins. A company with the
-- assistant on can still have its memory switched off in the console, and
-- off means nothing is embedded and nothing stored is read
-- (services/ai/memory-access.js).
--
-- THE EXCEPTION TO 9110 IS RECORDED HERE, as 9150 records its own: 9110 is
-- applied fleet-wide and frozen (the migrator's sha256 ledger, WS-S4), so its
-- header cannot be edited to say so.
--
-- `migrateTenant` re-projects features after migrating, so every company whose
-- assistant is already on gets its memory on at the next deploy, in LIVE and
-- TEST, with no console action. Its cards are then filled by the worker's
-- fifteen-minute refresh, and its mail threads are embedded as they sync.
--
-- WHY 91993. A platform seed runs only when its name starts with 91
-- (services/platform/migrator.js), and it must sort after 9100 and 9110, which
-- write this row on a fresh database.
--
-- Idempotent: safe to re-run.
-- ============================================================================

UPDATE platform.feature_catalogue
   SET default_state = 'on',
       depends_on    = '{ai.assistant.backend}'
 WHERE feature_key = 'ai.vectorization'
   AND (default_state IS DISTINCT FROM 'on'
        OR depends_on IS DISTINCT FROM '{ai.assistant.backend}'::citext[]);

-- DOWN
-- UPDATE platform.feature_catalogue
--    SET default_state = 'off', depends_on = '{ai.assistant}'
--  WHERE feature_key = 'ai.vectorization';

-- ============================================================================
-- TENANT: 15763 A milestone chain shows the days its files get (Service Types).
--
-- Each part of a chain takes what the service usually does: that is how a file is
-- planned. The days written on the chain said otherwise in two places. The release
-- of a warehousing file is planned over the service's 3 days and the chain said 2.
-- And a chain published from the screen before 23/12/2026 said 0 for every stage.
--
-- The rule is `stageDays` (milestone.rules.js): a stage's share of its part so far,
-- rounded up. An agreement, counted in months over several parts, keeps the days it
-- has: the months are how long it runs. Open files have their own dates and keep
-- them. The seed (9091) says the same for a new workspace, and TEST follows LIVE.
-- ============================================================================
UPDATE milestone_template_stage s
   SET default_offset_days = d.days
  FROM (
    SELECT c.stage_id,
           CASE WHEN c.part = 'STEADY' OR c.weight = 0 THEN 0
                ELSE CEIL(SUM(c.weight) OVER (PARTITION BY c.milestone_template_id, c.part ORDER BY c.stage_seq)
                          * c.takes / 100.0)::int END AS days
      FROM (
        SELECT g.stage_id, g.milestone_template_id, COALESCE(g.chain_segment, 'MAIN') AS part, g.stage_seq, g.weight,
               t.default_duration_days * CASE WHEN t.duration_basis = 'MONTHS' THEN 21 ELSE 1 END AS takes
          FROM milestone_template_stage g
          JOIN milestone_template m USING (milestone_template_id)
          JOIN service_type t USING (service_type_id)
         WHERE t.default_duration_days > 0
           AND (t.duration_basis <> 'MONTHS' OR NOT EXISTS (
                 SELECT 1 FROM milestone_template_stage o
                  WHERE o.milestone_template_id = g.milestone_template_id
                    AND COALESCE(o.chain_segment, 'MAIN') <> COALESCE(g.chain_segment, 'MAIN')))
      ) c
  ) d
 WHERE s.stage_id = d.stage_id AND s.default_offset_days IS DISTINCT FROM d.days;

-- DOWN
-- (nothing to undo: these days are worked out from the service, never typed)

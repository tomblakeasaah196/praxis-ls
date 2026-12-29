-- ============================================================================
-- TENANT DB: 16350 The coloured highlights of each person
-- ============================================================================
--
-- What somebody marked in a text of the Library (doc/DOCUMENT_LIBRARY.md §12).
-- Private, as the place where they stopped (16330): read, changed and removed by
-- that person only. `shelf`, `item_id` and the plain `user_id` are explained there.
--
-- highlight_id  chosen by the screen, so one sent twice is one highlight
-- page          where it starts, for the list
-- words         what it says, for the list and for My Notes
-- areas         where it stands: [page, left, top, width, height] for each line, in
--               ten-thousandths of the page. A file never changes (another one is
--               another item), so its places never move.

CREATE TABLE IF NOT EXISTS reading_highlight (
  highlight_id  uuid PRIMARY KEY,
  user_id       uuid NOT NULL,
  shelf         text NOT NULL CHECK (shelf IN ('included', 'own', 'vault')),
  item_id       uuid NOT NULL,
  page          integer NOT NULL CHECK (page > 0),
  colour        text NOT NULL CHECK (colour IN ('yellow', 'green', 'blue', 'pink')),
  words         text NOT NULL,
  areas         jsonb NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS reading_highlight_of_idx ON reading_highlight (user_id, shelf, item_id);

-- DOWN
-- DROP TABLE IF EXISTS reading_highlight;

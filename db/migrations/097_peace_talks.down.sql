DROP TABLE IF EXISTS war_peace_answers;

ALTER TABLE war_peace_proposals
  DROP COLUMN IF EXISTS step,
  DROP COLUMN IF EXISTS row_number,
  DROP COLUMN IF EXISTS prices,
  DROP COLUMN IF EXISTS final_terms,
  DROP COLUMN IF EXISTS final_prices;

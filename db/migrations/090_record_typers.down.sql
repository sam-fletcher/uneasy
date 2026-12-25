DROP VIEW record_edit_rights;
ALTER TABLE laws
  DROP COLUMN text_author_id,
  DROP COLUMN addendum_author_id;
ALTER TABLE rumors DROP COLUMN author_id;

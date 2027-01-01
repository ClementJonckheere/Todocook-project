-- Les goûts d'un membre appartiennent à son inscription dans ce foyer.
ALTER TABLE household_members ADD COLUMN week_tastes jsonb;
ALTER TABLE household_profiles ADD COLUMN week_tastes jsonb;
ALTER TABLE households ADD COLUMN week_rules jsonb,
  ADD COLUMN week_revision integer NOT NULL DEFAULT 0;

ALTER TABLE households ADD COLUMN monthly_budget_cents INTEGER
  CHECK (monthly_budget_cents BETWEEN 1 AND 10000000);
CREATE INDEX grocery_receipts_home_day ON grocery_receipts(household_id, day);

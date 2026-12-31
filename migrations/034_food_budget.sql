ALTER TABLE households ADD COLUMN weekly_budget_cents INTEGER CHECK (weekly_budget_cents BETWEEN 1 AND 10000000);
CREATE TABLE grocery_receipts (
  id SERIAL PRIMARY KEY,
  household_id INTEGER NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  shop TEXT NOT NULL,
  day DATE NOT NULL,
  purchased_at TIME NOT NULL,
  total INTEGER NOT NULL CHECK (total > 0),
  articles INTEGER NOT NULL CHECK (articles > 0),
  revision INTEGER NOT NULL DEFAULT 1,
  lines JSONB NOT NULL CHECK (jsonb_typeof(lines) = 'array'),
  UNIQUE (household_id, day, purchased_at, shop, total)
);
CREATE TRIGGER grocery_receipts_changed AFTER INSERT OR UPDATE OR DELETE ON grocery_receipts
  FOR EACH ROW EXECUTE FUNCTION notify_kitchen_change('shopping');

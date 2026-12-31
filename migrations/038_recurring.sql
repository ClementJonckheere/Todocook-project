CREATE TABLE recurring_preferences (
  household_id INTEGER NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  ingredient_id INTEGER NOT NULL REFERENCES ingredients(id) ON DELETE CASCADE,
  minimum DOUBLE PRECISION CHECK (minimum > 0 AND minimum <= 100000),
  unit TEXT NOT NULL,
  enabled BOOLEAN NOT NULL DEFAULT true,
  revision INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (household_id, ingredient_id)
);
CREATE TRIGGER recurring_changed AFTER INSERT OR UPDATE OR DELETE ON recurring_preferences
  FOR EACH ROW EXECUTE FUNCTION notify_kitchen_change('shopping');
CREATE INDEX recurring_preps ON meal_preps(household_id,cooked_on);
CREATE INDEX recurring_tickets ON grocery_receipts(household_id,day);

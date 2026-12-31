-- Dates relevées au rangement, supprimées avec le ticket.
ALTER TABLE grocery_receipts ADD COLUMN observations JSONB NOT NULL DEFAULT '[]';
-- Évaluation figée au moment du geste. L'historique personnel reste privé.
ALTER TABLE waste_logs
  ADD COLUMN cost_home INTEGER REFERENCES households(id) ON DELETE SET NULL,
  ADD COLUMN cost_cents DOUBLE PRECISION CHECK (cost_cents >= 0);
CREATE INDEX waste_cost_period ON waste_logs(cost_home,date);

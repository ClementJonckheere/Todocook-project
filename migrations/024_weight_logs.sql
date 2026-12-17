-- 024 : pesées. Une pesée par jour au plus (la dernière saisie du jour remplace la précédente) ;
-- elles permettent de suivre la tendance du poids au regard des apports notés dans le journal.
CREATE TABLE IF NOT EXISTS weight_logs (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  date DATE NOT NULL,
  weight DOUBLE PRECISION NOT NULL CHECK (weight >= 20 AND weight <= 300),
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, date)
);
COMMENT ON TABLE weight_logs IS 'Pesées des utilisateurs (kg), une par jour au plus.';

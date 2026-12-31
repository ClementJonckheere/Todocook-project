-- Les positions sont stables : les corrections modifient les associations,
-- jamais l'ordre, les libellés, les prix ou le nombre de lignes du ticket.
ALTER TABLE grocery_receipts ADD COLUMN stored_lines INTEGER[] NOT NULL DEFAULT '{}';

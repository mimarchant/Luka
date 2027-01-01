-- Preserve the original sign constraint and compatibility with older readers.
ALTER TABLE movements ADD COLUMN credit_category TEXT
  CHECK (credit_category IS NULL OR (amount > 0 AND credit_category IN
    ('Traspaso','Hogar','Alimentación','Transporte','Compras','Ocio','Servicios')));

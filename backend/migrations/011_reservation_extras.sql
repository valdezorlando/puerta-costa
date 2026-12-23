-- Puerta Costa: conserva los extras de equipaje declarados en el formulario.
ALTER TABLE reservas
  ADD COLUMN IF NOT EXISTS extras JSONB NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE reservas
  ADD CONSTRAINT reservas_extras_objeto CHECK (jsonb_typeof(extras)='object');

INSERT INTO schema_migrations(version)
VALUES ('011_reservation_extras')
ON CONFLICT (version) DO NOTHING;

-- SIFAR-H · sincronización incremental
-- Cada grupo de datos lleva un número de revisión que sube con cualquier cambio.
-- El navegador envía la revisión que ya tiene y el servidor responde "sin cambios"
-- con una sola consulta mínima, o solo lo que cambió.

CREATE TABLE revisiones (
  nombre TEXT PRIMARY KEY,
  rev    BIGINT NOT NULL DEFAULT 1,
  ts     TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);
INSERT INTO revisiones (nombre) VALUES ('estado'), ('cortes'), ('datos');

CREATE FUNCTION sifar_tocar_revision() RETURNS trigger
LANGUAGE plpgsql
SET search_path FROM CURRENT
AS $$
BEGIN
  UPDATE revisiones SET rev = rev + 1, ts = clock_timestamp() WHERE nombre = TG_ARGV[0];
  RETURN NULL;
END
$$;

CREATE TRIGGER rev_movimientos AFTER INSERT OR UPDATE OR DELETE ON movimientos FOR EACH STATEMENT EXECUTE FUNCTION sifar_tocar_revision('estado');
CREATE TRIGGER rev_requerimientos AFTER INSERT OR UPDATE OR DELETE ON requerimientos FOR EACH STATEMENT EXECUTE FUNCTION sifar_tocar_revision('estado');
CREATE TRIGGER rev_monitoreo AFTER INSERT OR UPDATE OR DELETE ON monitoreo_estado FOR EACH STATEMENT EXECUTE FUNCTION sifar_tocar_revision('estado');
CREATE TRIGGER rev_fondo_corte AFTER INSERT OR UPDATE OR DELETE ON fondo_corte FOR EACH STATEMENT EXECUTE FUNCTION sifar_tocar_revision('estado');
CREATE TRIGGER rev_ff_solicitudes AFTER INSERT OR UPDATE OR DELETE ON fondo_fijo_solicitudes FOR EACH STATEMENT EXECUTE FUNCTION sifar_tocar_revision('estado');
CREATE TRIGGER rev_cortes AFTER INSERT OR UPDATE OR DELETE ON cortes FOR EACH STATEMENT EXECUTE FUNCTION sifar_tocar_revision('cortes');
CREATE TRIGGER rev_catalogo AFTER INSERT OR UPDATE OR DELETE ON catalogo FOR EACH STATEMENT EXECUTE FUNCTION sifar_tocar_revision('datos');
CREATE TRIGGER rev_cpm AFTER INSERT OR UPDATE OR DELETE ON cpm FOR EACH STATEMENT EXECUTE FUNCTION sifar_tocar_revision('datos');
CREATE TRIGGER rev_servicios AFTER INSERT OR UPDATE OR DELETE ON servicios FOR EACH STATEMENT EXECUTE FUNCTION sifar_tocar_revision('datos');
CREATE TRIGGER rev_fondo_fijo AFTER INSERT OR UPDATE OR DELETE ON fondo_fijo FOR EACH STATEMENT EXECUTE FUNCTION sifar_tocar_revision('datos');
CREATE TRIGGER rev_config AFTER INSERT OR UPDATE OR DELETE ON config FOR EACH STATEMENT EXECUTE FUNCTION sifar_tocar_revision('datos');

-- Momento del último cambio de cada movimiento (alta, recepción o rechazo)
ALTER TABLE movimientos ADD COLUMN actualizado TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp();
CREATE INDEX movimientos_actualizado ON movimientos (clues, actualizado);

CREATE FUNCTION sifar_mov_actualizado() RETURNS trigger
LANGUAGE plpgsql
SET search_path FROM CURRENT
AS $$
BEGIN
  NEW.actualizado := clock_timestamp();
  RETURN NEW;
END
$$;
CREATE TRIGGER mov_actualizado BEFORE UPDATE ON movimientos FOR EACH ROW EXECUTE FUNCTION sifar_mov_actualizado();

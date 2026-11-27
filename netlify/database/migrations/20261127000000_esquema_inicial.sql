-- SIFAR-H · esquema inicial
-- Libro de movimientos por ubicación (ALM, FH, FCE), cortes de inventario,
-- requerimientos urgentes y cortes de fondo fijo.

CREATE TABLE cortes (
  ub        TEXT PRIMARY KEY CHECK (ub IN ('ALM','FH','FCE')),
  ts        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  archivo   TEXT NOT NULL,
  hash      TEXT,
  usuario   TEXT NOT NULL,
  items     JSONB NOT NULL,
  base      BOOLEAN NOT NULL DEFAULT FALSE
);

CREATE TABLE cortes_historial (
  id        BIGSERIAL PRIMARY KEY,
  ub        TEXT NOT NULL,
  ts        TIMESTAMPTZ NOT NULL,
  archivo   TEXT NOT NULL,
  hash      TEXT,
  usuario   TEXT NOT NULL,
  claves    INTEGER NOT NULL,
  piezas    NUMERIC NOT NULL
);

CREATE TABLE movimientos (
  id           TEXT PRIMARY KEY,
  ts           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ub           TEXT NOT NULL CHECK (ub IN ('ALM','FH','FCE')),
  tipo         TEXT NOT NULL,
  folio        TEXT NOT NULL UNIQUE,
  usuario      TEXT NOT NULL,
  ref          TEXT NOT NULL DEFAULT '',
  mot          TEXT NOT NULL DEFAULT '',
  dest         TEXT,
  estado       TEXT NOT NULL CHECK (estado IN ('aplicado','transito','recibido','rechazado')),
  rec_ts       TIMESTAMPTZ,
  rec_usuario  TEXT,
  items        JSONB NOT NULL
);
CREATE INDEX movimientos_ub_ts ON movimientos (ub, ts);
CREATE INDEX movimientos_dest ON movimientos (dest, estado);

CREATE TABLE requerimientos (
  id          TEXT PRIMARY KEY,
  ts          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  clave       TEXT NOT NULL,
  nombre      TEXT NOT NULL,
  cantidad    INTEGER NOT NULL,
  nivel       TEXT NOT NULL,
  criticidad  TEXT NOT NULL,
  servicio    TEXT NOT NULL,
  motivo      TEXT NOT NULL,
  usuario     TEXT NOT NULL,
  estado      TEXT NOT NULL DEFAULT 'abierto',
  enterados   JSONB NOT NULL DEFAULT '{}'::jsonb,
  res_ts      TIMESTAMPTZ,
  res_usuario TEXT
);

-- Estado de los renglones del monitoreo de claves urgentes (enterados, resueltos)
CREATE TABLE monitoreo_estado (
  clave       TEXT PRIMARY KEY,
  enterados   JSONB NOT NULL DEFAULT '{}'::jsonb,
  res_ts      TIMESTAMPTZ,
  res_usuario TEXT
);

-- Último corte capturado por servicio en su fondo fijo
CREATE TABLE fondo_corte (
  servicio  TEXT PRIMARY KEY,
  ts        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  usuario   TEXT NOT NULL,
  contada   JSONB NOT NULL
);

-- Bitácora de accesos y acciones
CREATE TABLE bitacora (
  id       BIGSERIAL PRIMARY KEY,
  ts       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  usuario  TEXT NOT NULL,
  perfil   TEXT NOT NULL,
  accion   TEXT NOT NULL,
  detalle  JSONB
);

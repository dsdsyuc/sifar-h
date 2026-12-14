-- SIFAR-H · migración 2 (aditiva)
-- Cuentas individuales con contraseña, perfiles configurables con atribuciones,
-- servicios asignados, catálogo por criticidad, CPM por hospital y ubicación,
-- fondos fijos en base de datos con autorización de cambios y umbrales por criticidad.
-- Deja el esquema preparado para varios hospitales (columna clues).

CREATE TABLE config (
  clave  TEXT PRIMARY KEY,
  valor  JSONB NOT NULL,
  ts     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE hospitales (
  clues   TEXT PRIMARY KEY,
  nombre  TEXT NOT NULL,
  activo  BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE TABLE perfiles (
  id           TEXT PRIMARY KEY,
  nombre       TEXT NOT NULL,
  descripcion  TEXT NOT NULL DEFAULT '',
  permisos     JSONB NOT NULL DEFAULT '[]'::jsonb,
  sistema      BOOLEAN NOT NULL DEFAULT FALSE,
  activo       BOOLEAN NOT NULL DEFAULT TRUE,
  ts           TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE servicios (
  id      TEXT PRIMARY KEY,
  clues   TEXT NOT NULL DEFAULT 'YNIMB000036',
  nombre  TEXT NOT NULL,
  activo  BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE TABLE usuarios (
  id                 TEXT PRIMARY KEY,
  usuario            TEXT NOT NULL UNIQUE,
  nombre             TEXT NOT NULL,
  perfil_id          TEXT NOT NULL REFERENCES perfiles(id),
  clues              TEXT NOT NULL DEFAULT 'YNIMB000036',
  servicios          JSONB NOT NULL DEFAULT '[]'::jsonb,
  permisos_extra     JSONB NOT NULL DEFAULT '[]'::jsonb,
  permisos_bloqueados JSONB NOT NULL DEFAULT '[]'::jsonb,
  pass_hash          TEXT NOT NULL,
  pass_salt          TEXT NOT NULL,
  debe_cambiar       BOOLEAN NOT NULL DEFAULT TRUE,
  activo             BOOLEAN NOT NULL DEFAULT TRUE,
  intentos_fallidos  INTEGER NOT NULL DEFAULT 0,
  bloqueado_hasta    TIMESTAMPTZ,
  version_sesion     INTEGER NOT NULL DEFAULT 1,
  creado_por         TEXT,
  creado_ts          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ultimo_acceso      TIMESTAMPTZ
);

CREATE TABLE catalogo (
  clave              TEXT PRIMARY KEY,
  nombre             TEXT NOT NULL,
  descripcion        TEXT NOT NULL DEFAULT '',
  grupo_cnis         TEXT NOT NULL DEFAULT '',
  grupo_terapeutico  TEXT NOT NULL DEFAULT '',
  criticidad         TEXT NOT NULL DEFAULT 'Sin clasificar',
  nivel_minimo       TEXT NOT NULL DEFAULT '',
  oncologica         BOOLEAN NOT NULL DEFAULT FALSE,
  controlado         BOOLEAN NOT NULL DEFAULT FALSE,
  fuente             TEXT NOT NULL DEFAULT '',
  activo             BOOLEAN NOT NULL DEFAULT TRUE
);

-- CPM por hospital y ubicación. ubicacion = '*' es el CPM del hospital;
-- 'ALM', 'FH' o 'FCE' es un CPM propio de esa ubicación, que se usa cuando existe.
CREATE TABLE cpm (
  clues      TEXT NOT NULL,
  ubicacion  TEXT NOT NULL DEFAULT '*',
  clave      TEXT NOT NULL,
  cpm        NUMERIC NOT NULL CHECK (cpm >= 0),
  fuente     TEXT NOT NULL DEFAULT '',
  usuario    TEXT NOT NULL DEFAULT '',
  ts         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (clues, ubicacion, clave)
);

CREATE TABLE fondo_fijo (
  servicio_id  TEXT NOT NULL REFERENCES servicios(id),
  clave        TEXT NOT NULL,
  cantidad     NUMERIC NOT NULL CHECK (cantidad >= 0),
  observacion  TEXT NOT NULL DEFAULT '',
  version      INTEGER NOT NULL DEFAULT 1,
  ts           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (servicio_id, clave)
);

CREATE TABLE fondo_fijo_solicitudes (
  id            TEXT PRIMARY KEY,
  servicio_id   TEXT NOT NULL REFERENCES servicios(id),
  ts            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  usuario       TEXT NOT NULL,
  cambios       JSONB NOT NULL,
  motivo        TEXT NOT NULL,
  estado        TEXT NOT NULL DEFAULT 'pendiente' CHECK (estado IN ('pendiente','autorizada','rechazada')),
  resuelve      TEXT,
  resuelve_ts   TIMESTAMPTZ,
  nota          TEXT NOT NULL DEFAULT ''
);

-- Preparación multi-hospital en las tablas existentes
ALTER TABLE movimientos ADD COLUMN clues TEXT NOT NULL DEFAULT 'YNIMB000036';
ALTER TABLE movimientos ADD COLUMN usuario_id TEXT;
ALTER TABLE requerimientos ADD COLUMN clues TEXT NOT NULL DEFAULT 'YNIMB000036';
ALTER TABLE requerimientos ADD COLUMN servicio_id TEXT;
ALTER TABLE cortes ADD COLUMN clues TEXT NOT NULL DEFAULT 'YNIMB000036';
ALTER TABLE cortes DROP CONSTRAINT cortes_pkey;
ALTER TABLE cortes ADD PRIMARY KEY (clues, ub);
ALTER TABLE cortes_historial ADD COLUMN clues TEXT NOT NULL DEFAULT 'YNIMB000036';
ALTER TABLE bitacora ADD COLUMN usuario_id TEXT;

INSERT INTO hospitales (clues, nombre) VALUES ('YNIMB000036', 'Hospital de Alta Especialidad "Agustín O''Horán"');

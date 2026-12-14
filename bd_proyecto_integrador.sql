Select * from usuarios;
Select * from cargos;
Select * from pagos;
Select * from detalle_pagos;
Select * from egresos;

DROP VIEW IF EXISTS saldos;
DROP TABLE IF EXISTS cortes_caja, detalle_pagos, pagos, egresos, cargos,
  movimientos, productos, categorias, usuarios, roles CASCADE;

CREATE TABLE usuarios (
  id_usuario SERIAL PRIMARY KEY,
  numero_socio VARCHAR(20) UNIQUE,
  nombre_completo VARCHAR(120) NOT NULL,
  correo VARCHAR(100) NOT NULL UNIQUE,
  password_hash VARCHAR(255) NOT NULL,
  rol VARCHAR(10) NOT NULL DEFAULT 'MIEMBRO' CHECK (rol IN ('ADMIN','MIEMBRO')),
  cuota_mensual_base DECIMAL(10,2) DEFAULT 0.00,
  activo BOOLEAN DEFAULT TRUE,
  fecha_registro TIMESTAMP DEFAULT NOW()
);

CREATE TABLE cargos (
  id_cargo SERIAL PRIMARY KEY,
  id_usuario INT NOT NULL REFERENCES usuarios,
  tipo_cargo VARCHAR(15) NOT NULL CHECK (tipo_cargo IN ('CUOTA_MENSUAL','EXTRAORDINARIO')),
  concepto VARCHAR(150) NOT NULL,
  periodo_mes SMALLINT CHECK (periodo_mes BETWEEN 1 AND 12),
  periodo_anio SMALLINT,
  monto_total DECIMAL(10,2) NOT NULL CHECK (monto_total > 0),
  monto_pagado DECIMAL(10,2) NOT NULL DEFAULT 0.00 CHECK (monto_pagado BETWEEN 0 AND monto_total),
  saldo_pendiente DECIMAL(10,2) NOT NULL,
  estatus VARCHAR(10) NOT NULL CHECK (estatus IN ('PENDIENTE','PARCIAL','LIQUIDADO')),
  fecha_emision DATE NOT NULL,
  fecha_vencimiento DATE
);

CREATE TABLE pagos (
  id_pago SERIAL PRIMARY KEY,
  id_usuario INT NOT NULL REFERENCES usuarios,
  registrado_por INT NOT NULL REFERENCES usuarios,
  fecha_pago TIMESTAMP NOT NULL,
  monto_total_recibido DECIMAL(10,2) NOT NULL CHECK (monto_total_recibido > 0),
  metodo_pago VARCHAR(15) NOT NULL CHECK (metodo_pago IN ('EFECTIVO','TRANSFERENCIA','TARJETA')),
  referencia VARCHAR(80)
);

CREATE TABLE detalle_pagos (
  id_detalle SERIAL PRIMARY KEY,
  id_pago INT NOT NULL REFERENCES pagos,
  id_cargo INT NOT NULL REFERENCES cargos,
  monto_abonado DECIMAL(10,2) NOT NULL CHECK (monto_abonado > 0)
);

CREATE TABLE egresos (
  id_egreso SERIAL PRIMARY KEY,
  registrado_por INT NOT NULL REFERENCES usuarios,
  concepto VARCHAR(150) NOT NULL,
  categoria VARCHAR(60) NOT NULL,
  monto DECIMAL(10,2) NOT NULL CHECK (monto > 0),
  fecha_egreso TIMESTAMP NOT NULL,
  comprobante_ref VARCHAR(100)
);

-- Calcula saldo y estatus del cargo
CREATE OR REPLACE FUNCTION calcular_cargo() RETURNS trigger AS $$
BEGIN
  NEW.saldo_pendiente := NEW.monto_total - NEW.monto_pagado;
  NEW.estatus := CASE
    WHEN NEW.monto_pagado = 0 THEN 'PENDIENTE'
    WHEN NEW.monto_pagado < NEW.monto_total THEN 'PARCIAL'
    ELSE 'LIQUIDADO' END;
  RETURN NEW;
END $$ LANGUAGE plpgsql;

CREATE TRIGGER tr_cargo BEFORE INSERT OR UPDATE ON cargos
FOR EACH ROW EXECUTE FUNCTION calcular_cargo();

-- Suma cada abono a su cargo
CREATE OR REPLACE FUNCTION aplicar_abono() RETURNS trigger AS $$
BEGIN
  UPDATE cargos SET monto_pagado = monto_pagado + NEW.monto_abonado
  WHERE id_cargo = NEW.id_cargo
    AND id_usuario = (SELECT id_usuario FROM pagos WHERE id_pago = NEW.id_pago);
  IF NOT FOUND THEN
    RAISE EXCEPTION 'El cargo no pertenece al miembro que paga';
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;

CREATE TRIGGER tr_abono AFTER INSERT ON detalle_pagos
FOR EACH ROW EXECUTE FUNCTION aplicar_abono();


WITH f AS (SELECT DATE '2026-12-01' AS x, DATE '2026-12-31' AS y),
t AS (
  SELECT
    (SELECT COALESCE(SUM(monto_total_recibido),0) FROM pagos WHERE fecha_pago < f.x)
    - (SELECT COALESCE(SUM(monto),0) FROM egresos WHERE fecha_egreso < f.x) AS saldo_inicial,
    (SELECT COALESCE(SUM(monto_total_recibido),0) FROM pagos
      WHERE DATE(fecha_pago) BETWEEN f.x AND f.y) AS ingresos,
    (SELECT COALESCE(SUM(monto),0) FROM egresos
      WHERE DATE(fecha_egreso) BETWEEN f.x AND f.y) AS egresos
  FROM f
)
SELECT *, saldo_inicial + ingresos - egresos AS saldo_final,
  (SELECT COALESCE(SUM(monto_total_recibido),0) FROM pagos)
  - (SELECT COALESCE(SUM(monto),0) FROM egresos) AS fondo_disponible
FROM t;
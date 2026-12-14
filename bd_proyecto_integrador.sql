Select * from usuarios;
Select * from cargos;
Select * from pagos;
Select * from detalle_pagos;
Select * from egresos;


DROP TABLE IF EXISTS detalle_pagos, pagos, egresos, cargos, usuarios CASCADE;
DROP FUNCTION IF EXISTS calcular_cargo(), aplicar_abono(), bloquear_cambios() CASCADE;


CREATE TABLE usuarios (
  id_usuario SERIAL PRIMARY KEY,
  numero_socio VARCHAR(20) UNIQUE CHECK (numero_socio ~ '^S-[0-9]{2,}$'),
  nombre_completo VARCHAR(120) NOT NULL,
  correo VARCHAR(100) NOT NULL UNIQUE,
  password_hash VARCHAR(255) NOT NULL,
  rol VARCHAR(10) NOT NULL DEFAULT 'MIEMBRO' CHECK (rol IN ('ADMIN','MIEMBRO')),
  cuota_mensual_base DECIMAL(10,2) DEFAULT 0.00 CHECK (cuota_mensual_base >= 0),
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

-- para las consultas del corte de caja
CREATE INDEX idx_pagos_fecha ON pagos (fecha_pago);
CREATE INDEX idx_egresos_fecha ON egresos (fecha_egreso);
CREATE INDEX idx_cargos_usuario ON cargos (id_usuario);


-- el triggers para calcular saldo pendiente y estatus del cargo
CREATE FUNCTION calcular_cargo() RETURNS trigger AS $$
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

--triggers para suma cada abono a su cargo y verifica que el cargo sea del miembro que paga
CREATE FUNCTION aplicar_abono() RETURNS trigger AS $$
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

-- triggers para los abonos que no se pueden modificar ni borrar
CREATE FUNCTION bloquear_cambios() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'Los pagos registrados son inalterables (tabla %)', TG_TABLE_NAME;
END $$ LANGUAGE plpgsql;

CREATE TRIGGER tr_pagos_inmutables BEFORE UPDATE OR DELETE ON pagos
FOR EACH ROW EXECUTE FUNCTION bloquear_cambios();

CREATE TRIGGER tr_detalle_inmutable BEFORE UPDATE OR DELETE ON detalle_pagos
FOR EACH ROW EXECUTE FUNCTION bloquear_cambios();

-- seeders
INSERT INTO usuarios (numero_socio, nombre_completo, correo, password_hash, rol, cuota_mensual_base) VALUES
  (NULL,   'Administrador',  'admin@correo.com',         '$2b$10$yTxLB9lkrKobiCHgj20km.jvK5aCOwhxWgFkl.7qMWzROvNs7Klii',  'ADMIN',   0),
  ('S-01', 'Asosiado01',     'Asosiado01@asociacion.mx', '$2b$10$ICdRg9gswHXJFPh4zxZaHOz3fhh2rS/aS9SgIJFMzfzZ85im62vN6', 'MIEMBRO', 500),
  ('S-02', 'Asosiado02',     'Asosiado02@asociacion.mx', '$2b$10$ICdRg9gswHXJFPh4zxZaHOz3fhh2rS/aS9SgIJFMzfzZ85im62vN6',  'MIEMBRO', 300),
  ('S-03', 'Asociado Tres',  'Asosiado03@asociacion.mx', '$2b$10$ICdRg9gswHXJFPh4zxZaHOz3fhh2rS/aS9SgIJFMzfzZ85im62vN6', 'MIEMBRO', 400);

INSERT INTO cargos (id_usuario, tipo_cargo, concepto, periodo_mes, periodo_anio, monto_total, fecha_emision, fecha_vencimiento) VALUES
  (2, 'CUOTA_MENSUAL',  'Cuota 11/2026',      11,   2026, 500, '2026-11-01', '2026-11-30'),  -- S-01
  (3, 'CUOTA_MENSUAL',  'Cuota 11/2026',      11,   2026, 300, '2026-11-01', '2026-11-30'),  -- S-02
  (2, 'CUOTA_MENSUAL',  'Cuota 12/2026',      12,   2026, 500, '2026-12-01', '2026-12-31'),  -- S-01
  (3, 'CUOTA_MENSUAL',  'Cuota 12/2026',      12,   2026, 300, '2026-12-01', '2026-12-31'),  -- S-02
  (2, 'EXTRAORDINARIO', 'Cooperación posada', NULL, NULL, 600, '2026-12-05', '2026-12-20');  -- S-01

INSERT INTO pagos (id_usuario, registrado_por, fecha_pago, monto_total_recibido, metodo_pago, referencia) VALUES
  (2, 1, '2026-11-05 10:00', 500, 'EFECTIVO',      'Recibo 0001'),
  (3, 1, '2026-11-10 11:00', 150, 'TRANSFERENCIA', 'Rastreo 20261110A'),
  (3, 1, '2026-12-03 09:30', 150, 'EFECTIVO',      'Recibo 0002'),    
  (2, 1, '2026-12-08 10:00', 200, 'TRANSFERENCIA', 'Rastreo 20261208B');

-- pago a su cargo
INSERT INTO detalle_pagos (id_pago, id_cargo, monto_abonado) VALUES
  (1, 1, 500),
  (2, 2, 150),
  (3, 2, 150),
  (4, 3, 200);

-- gastos operativos
INSERT INTO egresos (registrado_por, concepto, categoria, monto, fecha_egreso, comprobante_ref) VALUES
  (1, 'Pago de luz del salón', 'Servicios', 200, '2026-11-15 09:00', 'Factura A-101'),
  (1, 'Decoración de posada',  'Eventos',   250, '2026-12-09 18:00', 'Factura B-220');


-- verificacion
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
SELECT saldo_inicial, ingresos, egresos,
  saldo_inicial + ingresos - egresos AS saldo_final,
  (SELECT COALESCE(SUM(monto_total_recibido),0) FROM pagos)
  - (SELECT COALESCE(SUM(monto),0) FROM egresos) AS fondo_disponible
FROM t;
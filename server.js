require('dotenv').config();
const express = require('express');
const session = require('express-session');
const bcrypt = require('bcryptjs');
const path = require('path');
const PDFDocument = require('pdfkit');
const db = require('./db');

const app = express();
app.use(express.json());
app.use(session({
  secret: process.env.SESSION_SECRET || require('crypto').randomBytes(32).toString('hex'),
  resave: false, saveUninitialized: false,
  cookie: { httpOnly: true, sameSite: 'strict', maxAge: 3600000 }
}));
app.use(express.static(path.join(__dirname, 'public')));
app.get('/', (req, res) => res.sendFile(path.join(__dirname, 'public/html/index.html')));

const h = fn => (req, res) => fn(req, res).catch(e => {
  console.error(e.message);
  // Solo se muestran los mensajes propios, no los errores internos
  const mensaje = !e.code || e.code === 'P0001' ? e.message
    : e.code === '23505' ? 'Ese registro ya existe.' : 'No se pudo completar. Revise los datos.';
  res.status(400).json({ mensaje });
});
const q = async (sql, p) => (await db.query(sql, p)).rows;

function siguienteNumeroSocio(listaSocios) {
  let maxNum = 0;
  let prefijo = 'S-';
  let ancho = 2;

  for (const s of listaSocios) {
    const match = String(s || '').trim().match(/^([^\d]*)(\d+)$/);
    if (match) {
      prefijo = match[1] || 'S-';
      ancho = Math.max(ancho, match[2].length);
      const n = parseInt(match[2], 10);
      if (n > maxNum) maxNum = n;
    }
  }
  return prefijo + String(maxNum + 1).padStart(ancho, '0');
}

// Seguridad: sesión y rol se validan en cada petición
const auth = (...roles) => h(async (req, res) => {
  const [u] = await q('SELECT id_usuario id, rol, nombre_completo nombre FROM usuarios WHERE id_usuario=$1 AND activo', [req.session.uid || 0]);
  if (!u) return res.status(401).json({ mensaje: 'Inicie sesión' });
  if (roles.length && !roles.includes(u.rol)) return res.status(403).json({ mensaje: 'Sin permiso' });
  req.user = u; req.next();
});
const guard = (...r) => (req, res, next) => { req.next = next; auth(...r)(req, res); };
const admin = guard('ADMIN');

app.post('/api/login', h(async (req, res) => {
  const [u] = await q('SELECT * FROM usuarios WHERE LOWER(correo)=LOWER($1) AND activo', [req.body.correo]);
  if (!u || !(await bcrypt.compare(String(req.body.password), u.password_hash)))
    return res.status(401).json({ mensaje: 'Correo o contraseña incorrectos' });
  req.session.regenerate(() => { req.session.uid = u.id_usuario; res.json({ mensaje: 'ok' }); });
}));
app.post('/api/logout', (req, res) => req.session.destroy(() => res.json({})));
app.get('/api/yo', guard(), (req, res) => res.json(req.user));

// El miembro solo ve lo suyo: el id sale de la sesión (evita IDOR)
app.get('/api/mi-cuenta', guard('MIEMBRO'), h(async (req, res) => {
  const id = [req.user.id];
  res.json({
    cargos: await q('SELECT concepto, tipo_cargo tipo, monto_total total, monto_pagado pagado, saldo_pendiente pendiente, fecha_vencimiento::text vencimiento, estatus FROM cargos WHERE id_usuario=$1 ORDER BY id_cargo', id),
    abonos: await q(`SELECT to_char(p.fecha_pago,'YYYY-MM-DD HH24:MI') fecha, c.concepto, d.monto_abonado monto, p.metodo_pago metodo, p.referencia
      FROM detalle_pagos d JOIN pagos p USING(id_pago) JOIN cargos c USING(id_cargo) WHERE p.id_usuario=$1 ORDER BY p.fecha_pago`, id)
  });
}));

app.get('/api/miembros', admin, h(async (req, res) => res.json(await q(
  "SELECT id_usuario id, numero_socio socio, nombre_completo nombre, correo, cuota_mensual_base cuota, activo FROM usuarios WHERE rol='MIEMBRO' ORDER BY numero_socio ASC, id_usuario ASC"))));

app.post('/api/miembros', admin, h(async (req, res) => {
  const b = req.body;
  const socioNorm = String(b.socio || '').trim().toUpperCase();
  if (!socioNorm) return res.status(400).json({ mensaje: 'Escriba un número de socio.' });
  if (!/^S-\d{2,}$/.test(socioNorm)) return res.status(400).json({ mensaje: 'El número de socio debe tener el formato S-07: la letra S, un guion y el número.' });
  if (String(b.password).length < 8) return res.status(400).json({ mensaje: 'La contraseña requiere 8 caracteres.' });

  const existentes = await q("SELECT numero_socio, correo FROM usuarios WHERE rol='MIEMBRO'");
  const duplicado = existentes.find(u => String(u.numero_socio || '').trim().toUpperCase() === socioNorm);
  if (duplicado) {
    const sugerido = siguienteNumeroSocio(existentes.map(u => u.numero_socio));
    return res.status(400).json({
      mensaje: `El número de socio "${socioNorm}" ya está registrado. Escoja otro (siguiente en orden: ${sugerido}).`
    });
  }

  const correoDup = await q('SELECT 1 FROM usuarios WHERE LOWER(correo)=LOWER($1)', [String(b.correo || '').trim()]);
  if (correoDup.length) {
    return res.status(400).json({ mensaje: 'Ese correo ya está registrado con otro usuario.' });
  }

  await q('INSERT INTO usuarios (numero_socio,nombre_completo,correo,password_hash,cuota_mensual_base) VALUES ($1,$2,$3,$4,$5)',
    [socioNorm, String(b.nombre).trim(), String(b.correo).trim(), await bcrypt.hash(b.password, 10), b.cuota]);
  res.json({ mensaje: `Miembro ${socioNorm} registrado correctamente` });
}));

app.post('/api/miembros/editar', admin, h(async (req, res) => {
  const [socio, nombre, correo, cuota] = ['socio', 'nombre', 'correo', 'cuota'].map(k => String(req.body[k] || '').trim());
  const r = await q(`UPDATE usuarios SET nombre_completo=COALESCE(NULLIF($2,''),nombre_completo),
    correo=COALESCE(NULLIF($3,''),correo), cuota_mensual_base=COALESCE(NULLIF($4,'')::numeric,cuota_mensual_base)
    WHERE UPPER(TRIM(numero_socio))=UPPER($1) AND rol='MIEMBRO' RETURNING id_usuario`, [socio, nombre, correo, cuota]);
  if (!r.length) throw new Error('No existe ese número de socio.');
  res.json({ mensaje: 'Miembro actualizado' });
}));

app.post('/api/miembros/:socio/estado', admin, h(async (req, res) => {
  const socioNorm = decodeURIComponent(req.params.socio || '').trim().toUpperCase();
  const r = await q(
    "UPDATE usuarios SET activo = NOT activo WHERE UPPER(TRIM(numero_socio))=$1 AND rol='MIEMBRO' RETURNING numero_socio, activo",
    [socioNorm]
  );
  if (!r.length) {
    return res.status(404).json({ mensaje: `No existe ningún miembro con el número de socio "${socioNorm}".` });
  }
  const estadoTexto = r[0].activo ? 'activado' : 'desactivado';
  res.json({ mensaje: `Socio ${r[0].numero_socio} ${estadoTexto}` });
}));

app.get('/api/cargos', admin, h(async (req, res) => res.json(await q(
  'SELECT c.id_cargo id, u.numero_socio socio, u.nombre_completo miembro, c.concepto, c.monto_total total, c.saldo_pendiente pendiente, c.fecha_vencimiento::text vencimiento, c.estatus FROM cargos c JOIN usuarios u USING(id_usuario) ORDER BY c.id_cargo DESC'))));

// Cuotas del mes (sin duplicar) para todos los miembros activos
app.post('/api/cuotas', admin, h(async (req, res) => {
  const { mes, anio } = req.body;
  const c = await db.connect();
  try {
    await c.query('BEGIN');
    await c.query('LOCK TABLE cargos IN SHARE ROW EXCLUSIVE MODE');
    const r = await c.query(`INSERT INTO cargos (id_usuario,tipo_cargo,concepto,periodo_mes,periodo_anio,monto_total,fecha_emision,fecha_vencimiento)
      SELECT id_usuario,'CUOTA_MENSUAL','Cuota '||$1::int||'/'||$2::int,$1::int,$2::int,cuota_mensual_base,CURRENT_DATE,(make_date($2::int,$1::int,1)+INTERVAL '1 month - 1 day')::date FROM usuarios u
      WHERE rol='MIEMBRO' AND activo AND cuota_mensual_base>0 AND NOT EXISTS (SELECT 1 FROM cargos x
      WHERE x.id_usuario=u.id_usuario AND x.tipo_cargo='CUOTA_MENSUAL' AND x.periodo_mes=$1::int AND x.periodo_anio=$2::int)`, [mes, anio]);
    await c.query('COMMIT');
    res.json({ mensaje: `${r.rowCount} cuotas generadas` });
  } catch (e) { await c.query('ROLLBACK'); throw e; } finally { c.release(); }
}));

app.post('/api/extraordinarios', admin, h(async (req, res) => {
  const { id_usuario, concepto, monto, vencimiento } = req.body;
  const r = await db.query(`INSERT INTO cargos (id_usuario,tipo_cargo,concepto,monto_total,fecha_emision,fecha_vencimiento)
    SELECT id_usuario,'EXTRAORDINARIO',$1,$2,CURRENT_DATE,$4::date FROM usuarios WHERE rol='MIEMBRO' AND activo AND ($3::int IS NULL OR id_usuario=$3::int)`,
    [concepto, monto, id_usuario || null, vencimiento || null]);
  res.json({ mensaje: `${r.rowCount} cargos creados` });
}));

// Abono dentro de una transacción (ACID)
app.post('/api/pagos', admin, h(async (req, res) => {
  const { id_cargo, monto, metodo, referencia } = req.body;
  const c = await db.connect();
  try {
    await c.query('BEGIN');
    const { rows: [cargo] } = await c.query('SELECT id_usuario, $2::numeric > 0 AND $2::numeric <= saldo_pendiente AS valido FROM cargos WHERE id_cargo=$1 FOR UPDATE', [id_cargo, monto]);
    if (!cargo || !cargo.valido) throw new Error('Monto mayor al saldo o cargo inexistente');
    const { rows: [p] } = await c.query('INSERT INTO pagos (id_usuario,registrado_por,fecha_pago,monto_total_recibido,metodo_pago,referencia) VALUES ($1,$2,NOW(),$3,$4,$5) RETURNING id_pago',
      [cargo.id_usuario, req.user.id, monto, metodo, referencia]);
    await c.query('INSERT INTO detalle_pagos (id_pago,id_cargo,monto_abonado) VALUES ($1,$2,$3)', [p.id_pago, id_cargo, monto]);
    await c.query('COMMIT');
    res.json({ mensaje: 'Abono registrado' });
  } catch (e) { await c.query('ROLLBACK'); throw e; } finally { c.release(); }
}));

app.post('/api/egresos', admin, h(async (req, res) => {
  const b = req.body;
  if (!b.fecha) throw new Error('Indique la fecha del egreso.');
  const c = await db.connect();
  try {
    await c.query('BEGIN');
    await c.query('INSERT INTO egresos (registrado_por,concepto,categoria,monto,fecha_egreso,comprobante_ref) VALUES ($1,$2,$3,$4,$5,$6)',
      [req.user.id, b.concepto, b.categoria, b.monto, b.fecha, b.comprobante]);
    await c.query('COMMIT');
    res.json({ mensaje: 'Egreso registrado' });
  } catch (e) { await c.query('ROLLBACK'); throw e; } finally { c.release(); }
}));

const resumenSQL = `SELECT (SELECT COALESCE(SUM(monto_total_recibido),0) FROM pagos) recaudado,
  (SELECT COALESCE(SUM(monto),0) FROM egresos) gastado,
  (SELECT COALESCE(SUM(monto_total_recibido),0) FROM pagos)-(SELECT COALESCE(SUM(monto),0) FROM egresos) disponible`;
app.get('/api/resumen', admin, h(async (req, res) => res.json(await q(resumenSQL))));

// Consulta reutilizable del corte de caja (para JSON y para PDF)
async function obtenerCorte(inicio, fin) {
  if (!inicio || !fin || inicio > fin) throw new Error('Revise el rango de fechas.');
  const p = [inicio, fin];
  const desglose = campo => q(`SELECT ${campo}, SUM(d.monto_abonado) total
    FROM detalle_pagos d JOIN pagos p USING(id_pago) JOIN cargos c USING(id_cargo) JOIN usuarios u ON u.id_usuario=p.id_usuario
    WHERE p.fecha_pago::date BETWEEN $1::date AND $2::date GROUP BY 1 ORDER BY 1`, p);
  const totales = await q(`WITH t AS (SELECT
    (SELECT COALESCE(SUM(monto_total_recibido),0) FROM pagos WHERE fecha_pago<$1::date)-(SELECT COALESCE(SUM(monto),0) FROM egresos WHERE fecha_egreso<$1::date) inicial,
    (SELECT COALESCE(SUM(monto_total_recibido),0) FROM pagos WHERE fecha_pago::date BETWEEN $1::date AND $2::date) ingresos,
    (SELECT COALESCE(SUM(monto),0) FROM egresos WHERE fecha_egreso::date BETWEEN $1::date AND $2::date) egresos)
    SELECT *, ingresos-egresos flujo, inicial+ingresos-egresos final FROM t`, p);
  const movimientos = await q(`SELECT * FROM (
    SELECT to_char(p.fecha_pago,'YYYY-MM-DD HH24:MI') fecha,'INGRESO' tipo,u.nombre_completo miembro,c.concepto,p.metodo_pago metodo,d.monto_abonado monto,'' categoria,p.referencia comprobante
    FROM detalle_pagos d JOIN pagos p USING(id_pago) JOIN cargos c USING(id_cargo) JOIN usuarios u ON u.id_usuario=p.id_usuario
    WHERE p.fecha_pago::date BETWEEN $1::date AND $2::date
    UNION ALL SELECT to_char(fecha_egreso,'YYYY-MM-DD HH24:MI'),'EGRESO','Asociación',concepto,'No aplica',monto,categoria,comprobante_ref FROM egresos
    WHERE fecha_egreso::date BETWEEN $1::date AND $2::date) m ORDER BY fecha`, p);
  return {
    totales,
    movimientos,
    porMiembro: await desglose('u.nombre_completo miembro'),
    porConcepto: await desglose('c.concepto concepto'),
    porMetodo: await desglose('p.metodo_pago metodo')
  };
}

app.get('/api/corte', admin, h(async (req, res) => {
  res.json(await obtenerCorte(req.query.inicio, req.query.fin));
}));

// Exportación directa en PDF desde el backend (capa de negocio / reportes)
app.get('/api/corte/pdf', admin, h(async (req, res) => {
  const { inicio, fin } = req.query;
  const datos = await obtenerCorte(inicio, fin);
  const t = datos.totales[0];

  const mxn = v => Number(v || 0).toLocaleString('es-MX', { style: 'currency', currency: 'MXN' });
  const fmtFecha = d => String(d).split('-').reverse().join('/');

  const doc = new PDFDocument({ size: 'LETTER', margin: 42 });
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="corte_de_caja_${inicio}_a_${fin}.pdf"`);
  doc.pipe(res);

  const anchoPagina = doc.page.width - 84;
  const x0 = 42;

  // Encabezado
  doc.rect(x0, 38, anchoPagina, 56).fill('#0e1c57');
  doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(16)
    .text('CORTE DE CAJA', x0 + 16, 48);
  doc.font('Helvetica').fontSize(9.5).fillColor('#c5d5f8')
    .text(`Control Financiero de Asociación  |  Periodo: ${fmtFecha(inicio)} al ${fmtFecha(fin)}`, x0 + 16, 70);
  doc.fontSize(8.5).fillColor('#e2e8f0')
    .text(`Emitido por: ${req.user.nombre}  (${new Date().toLocaleString('es-MX')})`, x0 + 16, 70, {
      width: anchoPagina - 32,
      align: 'right'
    });

  // Tarjetas de resumen (5 columnas)
  let y = 108;
  const bloques = [
    { etiqueta: 'SALDO INICIAL', valor: mxn(t.inicial), dest: false },
    { etiqueta: 'INGRESOS', valor: mxn(t.ingresos), dest: false },
    { etiqueta: 'EGRESOS', valor: mxn(t.egresos), dest: false },
    { etiqueta: 'FLUJO NETO', valor: mxn(t.flujo), dest: false },
    { etiqueta: 'SALDO FINAL', valor: mxn(t.final), dest: true }
  ];
  const gap = 8;
  const wCaja = (anchoPagina - gap * 4) / 5;

  bloques.forEach((b, i) => {
    const bx = x0 + i * (wCaja + gap);
    doc.roundedRect(bx, y, wCaja, 46, 6)
      .fillAndStroke(b.dest ? '#2563eb' : '#f5f8fe', b.dest ? '#2563eb' : '#cbd8f0');
    doc.fillColor(b.dest ? '#dbeafe' : '#64748b').font('Helvetica-Bold').fontSize(7)
      .text(b.etiqueta, bx + 8, y + 9, { width: wCaja - 16 });
    doc.fillColor(b.dest ? '#ffffff' : '#09123a').font('Helvetica-Bold').fontSize(10.5)
      .text(b.valor, bx + 8, y + 22, { width: wCaja - 16 });
  });

  y += 62;

  const saltoSiNecesario = alto => {
    if (y + alto > doc.page.height - 50) {
      doc.addPage();
      y = 42;
    }
  };

  const dibujarTabla = (titulo, columnas, filas, filaTotal = null) => {
    saltoSiNecesario(48);
    doc.fillColor('#0e1c57').font('Helvetica-Bold').fontSize(10.5).text(titulo.toUpperCase(), x0, y);
    y += 15;

    if (!filas.length) {
      doc.fillColor('#64748b').font('Helvetica-Oblique').fontSize(9).text('Sin registros en este periodo.', x0, y);
      y += 20;
      return;
    }

    // Cabecera de tabla
    doc.rect(x0, y, anchoPagina, 18).fill('#162675');
    let cx = x0 + 6;
    columnas.forEach(col => {
      doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(7.5)
        .text(col.etiqueta, cx, y + 5, { width: col.ancho - 12, align: col.align || 'left', lineBreak: false });
      cx += col.ancho;
    });
    y += 18;

    // Filas
    filas.forEach((fila, idx) => {
      saltoSiNecesario(18);
      if (idx % 2 === 1) doc.rect(x0, y, anchoPagina, 17).fill('#f8faff');
      doc.moveTo(x0, y + 17).lineTo(x0 + anchoPagina, y + 17).strokeColor('#e2e8f0').lineWidth(0.5).stroke();

      let fx = x0 + 6;
      columnas.forEach(col => {
        const raw = fila[col.campo];
        const texto = col.moneda ? mxn(raw) : String(raw ?? '');
        doc.fillColor('#1e293b').font('Helvetica').fontSize(8)
          .text(texto, fx, y + 4.5, { width: col.ancho - 12, align: col.align || 'left', ellipsis: true, lineBreak: false });
        fx += col.ancho;
      });
      y += 17;
    });

    // Fila de total opcional
    if (filaTotal) {
      saltoSiNecesario(20);
      doc.rect(x0, y, anchoPagina, 18).fill('#eef3fc');
      let tx = x0 + 6;
      columnas.forEach(col => {
        const val = filaTotal[col.campo] ?? '';
        doc.fillColor('#09123a').font('Helvetica-Bold').fontSize(8)
          .text(val, tx, y + 5, { width: col.ancho - 12, align: col.align || 'left', lineBreak: false });
        tx += col.ancho;
      });
      y += 18;
    }

    y += 14;
  };

  const sumarCampo = (arr, campo) => mxn(arr.reduce((s, r) => s + Math.round(Number(r[campo] || 0) * 100), 0) / 100);

  dibujarTabla(
    'Ingresos por miembro',
    [
      { etiqueta: 'MIEMBRO', campo: 'miembro', ancho: anchoPagina * 0.72 },
      { etiqueta: 'TOTAL', campo: 'total', ancho: anchoPagina * 0.28, align: 'right', moneda: true }
    ],
    datos.porMiembro,
    { miembro: 'Total', total: sumarCampo(datos.porMiembro, 'total') }
  );

  dibujarTabla(
    'Ingresos por concepto',
    [
      { etiqueta: 'CONCEPTO', campo: 'concepto', ancho: anchoPagina * 0.72 },
      { etiqueta: 'TOTAL', campo: 'total', ancho: anchoPagina * 0.28, align: 'right', moneda: true }
    ],
    datos.porConcepto,
    { concepto: 'Total', total: sumarCampo(datos.porConcepto, 'total') }
  );

  dibujarTabla(
    'Ingresos por método de pago',
    [
      { etiqueta: 'MÉTODO DE PAGO', campo: 'metodo', ancho: anchoPagina * 0.72 },
      { etiqueta: 'TOTAL', campo: 'total', ancho: anchoPagina * 0.28, align: 'right', moneda: true }
    ],
    datos.porMetodo,
    { metodo: 'Total', total: sumarCampo(datos.porMetodo, 'total') }
  );

  dibujarTabla(
    'Detalle de movimientos',
    [
      { etiqueta: 'FECHA', campo: 'fecha', ancho: 82 },
      { etiqueta: 'TIPO', campo: 'tipo', ancho: 52 },
      { etiqueta: 'MIEMBRO', campo: 'miembro', ancho: 112 },
      { etiqueta: 'CONCEPTO', campo: 'concepto', ancho: 122 },
      { etiqueta: 'MÉTODO / CAT.', campo: 'detalleTipo', ancho: 84 },
      { etiqueta: 'MONTO', campo: 'monto', ancho: anchoPagina - 452, align: 'right', moneda: true }
    ],
    datos.movimientos.map(m => ({
      ...m,
      detalleTipo: m.tipo === 'INGRESO' ? m.metodo : m.categoria
    }))
  );

  // Firmas
  saltoSiNecesario(60);
  y += 22;
  const wFirma = (anchoPagina - 60) / 2;
  doc.moveTo(x0, y).lineTo(x0 + wFirma, y).strokeColor('#334155').lineWidth(0.8).stroke();
  doc.moveTo(x0 + wFirma + 60, y).lineTo(x0 + anchoPagina, y).stroke();
  doc.fillColor('#334155').font('Helvetica').fontSize(8.5)
    .text(`Elaboró: ${req.user.nombre}`, x0, y + 5, { width: wFirma, align: 'center' })
    .text('Revisó / Vo. Bo.', x0 + wFirma + 60, y + 5, { width: wFirma, align: 'center' });

  doc.end();
}));

app.listen(process.env.PORT || 3000, () => console.log('Servidor en http://localhost:' + (process.env.PORT || 3000)));
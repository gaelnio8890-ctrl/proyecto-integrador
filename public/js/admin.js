let corte;
let listaMiembros = [];
let ultimoRangoCorte = '';
const FORMATO_SOCIO = /^S-\d{2,}$/;
const MSG_FORMATO_SOCIO = 'El número de socio debe tener el formato S-07: la letra S, un guion y el número.';

function calcularSiguienteSocio(miembros) {
  let maxNum = 0;
  let prefijo = 'S-';
  let ancho = 2;

  for (const m of miembros) {
    const match = String(m.socio || '').trim().match(/^([^\d]*)(\d+)$/);
    if (match) {
      prefijo = match[1] || 'S-';
      ancho = Math.max(ancho, match[2].length);
      const n = parseInt(match[2], 10);
      if (n > maxNum) maxNum = n;
    }
  }
  return prefijo + String(maxNum + 1).padStart(ancho, '0');
}

function validarNumeroSocioEnVivo() {
  const inputSocio = document.querySelector('form[data-api="miembros"] input[name="socio"]');
  const aviso = $('aviso-socio');
  if (!inputSocio || !aviso) return false;

  const valor = inputSocio.value.trim().toUpperCase();
  if (valor && !FORMATO_SOCIO.test(valor)) {
    aviso.textContent = `${MSG_FORMATO_SOCIO} Ejemplo: ${calcularSiguienteSocio(listaMiembros)}`;
    aviso.hidden = false;
    inputSocio.classList.add('input-error');
    return true;
  }

  const existe = valor && listaMiembros.some(m => String(m.socio || '').trim().toUpperCase() === valor);

  if (existe) {
    const sugerido = calcularSiguienteSocio(listaMiembros);
    aviso.textContent = `El número de socio "${valor}" ya está registrado. Escoja otro (siguiente disponible: ${sugerido}).`;
    aviso.hidden = false;
    inputSocio.classList.add('input-error');
    return true;
  } else {
    aviso.textContent = '';
    aviso.hidden = true;
    inputSocio.classList.remove('input-error');
    return false;
  }
}

async function refrescar() {
  const [resumen, miembros, cargos] = await Promise.all([
    api('resumen'),
    api('miembros'),
    api('cargos')
  ]);

  listaMiembros = miembros.sort((a, b) =>
    String(a.socio || '').localeCompare(String(b.socio || ''), 'es', { numeric: true })
  );

  const r = resumen[0];
  tabla('resumen', [
    { Concepto: 'Total recaudado', Descripción: 'Suma de todos los abonos recibidos de los miembros', Monto: dinero(r.recaudado) },
    { Concepto: 'Total gastado', Descripción: 'Suma de todos los egresos registrados', Monto: dinero(r.gastado) },
    { Concepto: 'Saldo disponible en caja', Descripción: 'Total recaudado menos total gastado', Monto: dinero(r.disponible) }
  ]);
  $('resumen').querySelector('tr:last-child')?.classList.add('fila-total');
  tabla('miembros', listaMiembros);
  tabla('cargos', cargos, ['total', 'pendiente']);

  const inputSocio = document.querySelector('form[data-api="miembros"] input[name="socio"]');
  if (inputSocio) {
    inputSocio.placeholder = `Socio (ej. ${calcularSiguienteSocio(listaMiembros)})`;
    validarNumeroSocioEnVivo();
  }
}

const inputSocioNuevo = document.querySelector('form[data-api="miembros"] input[name="socio"]');
if (inputSocioNuevo) {
  inputSocioNuevo.addEventListener('input', validarNumeroSocioEnVivo);
}

document.querySelectorAll('form[data-api]').forEach(f => f.onsubmit = async e => {
  e.preventDefault();

  if (f.dataset.api === 'miembros' && validarNumeroSocioEnVivo()) {
    const aviso = $('aviso-socio');
    mostrarMensaje(aviso.textContent, true);
    inputSocioNuevo.focus();
    return;
  }

  if (f.dataset.api === 'miembros/editar' && !FORMATO_SOCIO.test(String(new FormData(f).get('socio') || '').trim().toUpperCase())) {
    mostrarMensaje(MSG_FORMATO_SOCIO, true);
    return;
  }

  const r = await api(f.dataset.api, Object.fromEntries(new FormData(f)));
  f.reset();
  mostrarMensaje(r.mensaje, false);
  await refrescar();
});

$('corte').onsubmit = async e => {
  e.preventDefault();
  const params = new URLSearchParams(new FormData(e.target));
  ultimoRangoCorte = params.toString();
  corte = await api('corte?' + ultimoRangoCorte);

  const t = corte.totales[0];
  tarjetas('totales', [
    { etiqueta: 'Saldo inicial', valor: t.inicial },
    { etiqueta: 'Ingresos del periodo', valor: t.ingresos },
    { etiqueta: 'Egresos del periodo', valor: t.egresos },
    { etiqueta: 'Flujo neto', valor: t.flujo },
    { etiqueta: 'Saldo final en caja', valor: t.final, destacado: true }
  ]);
  tabla('movimientos', corte.movimientos);
  ['porMiembro', 'porConcepto', 'porMetodo'].forEach(k => tabla(k, corte[k], ['total']));
  const fmt = d => d.split('-').reverse().join('/');
  const f = Object.fromEntries(new FormData(e.target));
  $('periodo').textContent = `Periodo del corte: del ${fmt(f.inicio)} (inicio) al ${fmt(f.fin)} (final)`;
  $('resultadoCorte').hidden = false;
  $('pdf').hidden = false;
  $('csv').hidden = false;
};

$('pdf').onclick = () => {
  if (!ultimoRangoCorte) return;
  const a = document.createElement('a');
  a.href = '/api/corte/pdf?' + ultimoRangoCorte;
  a.click();
};

$('csv').onclick = () => {
  const celda = v => {
    let s = String(v ?? '');
    if (isNaN(Number(s))) s = s.replace(/^([=+\-@])/, "'$1");
    return '"' + s.replace(/"/g, '""') + '"';
  };
  const bloque = f => f.length ? [Object.keys(f[0]), ...f.map(Object.values)].map(x => x.map(celda).join(',')).join('\n') : '';
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob(['\ufeff' + ['totales', 'porMiembro', 'porConcepto', 'porMetodo', 'movimientos'].map(k => k + '\n' + bloque(corte[k])).join('\n\n')], { type: 'text/csv' }));
  a.download = 'corte_de_caja.csv';
  a.click();
};

$('estado').onsubmit = async e => {
  e.preventDefault();
  const socio = String(new FormData(e.target).get('socio') || '').trim().toUpperCase();
  if (!FORMATO_SOCIO.test(socio)) {
    mostrarMensaje(MSG_FORMATO_SOCIO, true);
    return;
  }
  const r = await api(`miembros/${encodeURIComponent(socio)}/estado`, {});
  e.target.reset();
  mostrarMensaje(r.mensaje, false);
  await refrescar();
};

exigir('ADMIN').then(refrescar);
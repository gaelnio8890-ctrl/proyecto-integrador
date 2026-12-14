const $ = id => document.getElementById(id);

function mostrarMensaje(texto, esError = false) {
  const el = $('mensaje');
  if (!el) return;
  el.textContent = texto || '';
  el.classList.toggle('error', Boolean(esError && texto));
}

async function api(ruta, datos) {
  const r = await fetch('/api/' + ruta, datos && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(datos) });
  const j = await r.json();
  if (!r.ok) {
    mostrarMensaje(j.mensaje, true);
    throw new Error(j.mensaje);
  }
  return j;
}

const dinero = v => Number(v).toLocaleString('es-MX', { style: 'currency', currency: 'MXN' });

function tabla(id, filas, sumar = []) {
  const t = document.createElement('table');
  if (filas.length) {
    const cab = t.insertRow();
    Object.keys(filas[0]).forEach(k => cab.insertCell().textContent = k);
    filas.forEach(f => { const tr = t.insertRow(); Object.values(f).forEach(v => tr.insertCell().textContent = v ?? ''); });
    if (sumar.length) {
      const tr = t.insertRow();
      tr.className = 'fila-total';
      Object.keys(filas[0]).forEach((k, i) => {
        tr.insertCell().textContent = sumar.includes(k)
          ? dinero(filas.reduce((s, f) => s + Math.round(Number(f[k]) * 100), 0) / 100)
          : (i === 0 ? 'Total' : '');
      });
    }
  }
  $(id).replaceChildren(filas.length ? t : 'Sin registros');
}

// Tarjetas separadas para cada total
function tarjetas(id, items) {
  const cont = document.createElement('div');
  cont.className = 'stats';
  items.forEach(i => {
    const c = document.createElement('div');
    c.className = 'stat' + (i.destacado ? ' destacado' : '') + (Number(i.valor) < 0 ? ' neg' : '');
    const l = document.createElement('span'); l.textContent = i.etiqueta;
    const v = document.createElement('strong'); v.textContent = dinero(i.valor);
    c.append(l, v);
    cont.append(c);
  });
  $(id).replaceChildren(cont);
}

// Cada página verifica el rol; el servidor también lo valida
async function exigir(rol) {
  try {
    const yo = await api('yo');
    if (yo.rol !== rol) throw new Error();
    $('usuario').textContent = yo.nombre;
    $('salir').onclick = async () => { await api('logout', {}); location.replace('/'); };
  } catch (e) { location.replace('/'); throw e; }
}
const pagina = rol => rol === 'ADMIN' ? '/html/admin.html' : '/html/miembro.html';
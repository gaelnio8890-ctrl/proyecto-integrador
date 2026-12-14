exigir('MIEMBRO').then(async () => {
  const c = await api('mi-cuenta');
  const suma = k => c.cargos.reduce((s, x) => s + Math.round(Number(x[k]) * 100), 0) / 100;
  tarjetas('total', [
    { etiqueta: 'Total de cargos', valor: suma('total') },
    { etiqueta: 'Total pagado', valor: suma('pagado') },
    { etiqueta: 'Saldo pendiente', valor: suma('pendiente'), destacado: true }
  ]);
  tabla('misCargos', c.cargos, ['total', 'pagado', 'pendiente']);
  tabla('misAbonos', c.abonos, ['monto']);
});
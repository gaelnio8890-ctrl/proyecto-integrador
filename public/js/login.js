const entrar = async () => location.replace(pagina((await api('yo')).rol));

$('login').onsubmit = async e => {
  e.preventDefault();
  await api('login', Object.fromEntries(new FormData(e.target)));
  entrar();
};

// Si ya hay sesión, pasa directo a su panel
entrar().catch(() => $('mensaje').textContent = '');
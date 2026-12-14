const bcrypt = require('bcryptjs');
const db = require('./db');
const [correo, clave] = process.argv.slice(2);
(async () => {
  if (!correo || !clave || clave.length < 8) throw new Error('Escriba correo y contraseña de 8 caracteres o más');
  await db.query("INSERT INTO usuarios (nombre_completo,correo,password_hash,rol) VALUES ('Administrador',$1,$2,'ADMIN')",
    [correo, await bcrypt.hash(clave, 10)]);
  console.log('Administrador creado');
})().catch(e => console.error(e.message)).finally(() => db.end());
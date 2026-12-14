# Control Financiero y Cuotas de Asociación

Aplicación web para administrar cuotas mensuales, cargos extraordinarios, abonos en parcialidades,
egresos y cortes de caja de una asociación. Incluye portal de solo lectura para cada miembro.

**Tecnologías:** Node.js, Express 5, PostgreSQL, sesiones (`express-session`), bcrypt, PDFKit. Frontend en HTML/CSS/JS sin framework.

## Arquitectura en capas
| Capa | Archivos |
|---|---|
| Presentación | `public/html`, `public/css`, `public/js` |
| Lógica de negocio / API REST | `server.js` |
| Persistencia | `db.js` y `bd_proyecto_integrador.sql` (tablas, restricciones CHECK y triggers) |

## Roles
- **ADMIN:** gestiona miembros, cargos, abonos, egresos y cortes de caja.
- **MIEMBRO:** solo consulta su propio estado de cuenta. Cada endpoint valida la sesión y el rol en el servidor.

## Instalación
1. Requisitos: Node.js 20 o superior y PostgreSQL.
2. Instale dependencias: `npm install`
3. Cree una base de datos vacía: `createdb proyecto_integrador`
4. Cree un archivo `.env` en la raíz del proyecto con estas variables (con los datos de su PostgreSQL):
   ```
   PORT=3000
   DB_HOST=localhost
   DB_PORT=5432
   DB_USER=postgres
   DB_PASSWORD=su_contraseña
   DB_NAME=proyecto_integrador
   SESSION_SECRET=una_cadena_larga_y_aleatoria
   ```
5. Cargue el esquema y los datos de prueba:
   `psql -U postgres -d proyecto_integrador -f bd_proyecto_integrador.sql`
   (**borra y recrea las tablas**; no lo use sobre datos reales).
6. Inicie: `npm start` y abra http://localhost:3000

Para crear un administrador propio (sin datos de prueba): `node crear_admin.js correo@ejemplo.com ClaveDe8Caracteres`

## Cuentas de prueba (del script SQL)
| Rol | Correo | Contraseña |
|---|---|---|
| ADMIN | admin@correo.com | Antonio123 |
| MIEMBRO S-01 (Asosiado01) | Asosiado01@asociacion.mx | Sociol123 |
| MIEMBRO S-02 (Asosiado02) | Asosiado02@asociacion.mx | Sociol123 |
| MIEMBRO S-03 (Asociado Tres) | Asosiado03@asociacion.mx | Sociol123 |

## Estructura
```
server.js  db.js  crear_admin.js  package.json
bd_proyecto_integrador.sql      -> DDL + datos semilla
public/html  public/css  public/js
```

## Pruebas
Ver la **Matriz de Pruebas de Seguridad y Cuadre Financiero** (documento aparte). Con los datos semilla, los resultados esperados son:

| Concepto | Valor |
|---|---|
| Total recaudado | $1,000.00 |
| Total gastado | $450.00 |
| Fondo disponible | $550.00 |
| Corte 01/12/2026 al 31/12/2026 | saldo inicial $450.00, ingresos $350.00, egresos $250.00, saldo final $550.00 |

## Despliegue (ejemplo con Render)
1. Suba el repositorio a GitHub.
2. En Render cree una base **PostgreSQL** y un **Web Service** conectado al repositorio.
3. Build command: `npm install` — Start command: `npm start`.
4. Variables de entorno: `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME`, `DB_SSL=true`, `SESSION_SECRET`.
5. Cargue el script SQL en esa base (desde su equipo con `psql` y los datos de conexión externos de Render).
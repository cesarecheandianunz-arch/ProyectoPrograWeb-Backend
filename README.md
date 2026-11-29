# Backend · Almacén de Equipos

API REST del sistema de préstamo de equipos de laboratorio (Programación Web · Ulima 2026-2).
El frontend está en otro repositorio: [Proyecto-de-PrograWeb](https://github.com/cesarecheandianunz-arch/Proyecto-de-PrograWeb).

| Pieza | Qué usamos (igual que en clase) |
|---|---|
| Servidor | Node.js + **Express 5** |
| ORM | **Prisma 7.10.1** con `@prisma/adapter-pg` (cliente generado en `generated/prisma`, se ejecuta con `tsx`) |
| Base de datos | **PostgreSQL 18** en Docker (local) y en **Render** (nube) |
| Despliegue | API y base en **Render**; el frontend en **GitHub Pages** |

> La rúbrica menciona Sequelize por error: el curso usa Prisma (ver *11.BD_ORM*, diapositiva 28).

## 1. Levantarlo en tu PC

```bash
git clone https://github.com/cesarecheandianunz-arch/ProyectoPrograWeb-Backend.git
cd ProyectoPrograWeb-Backend
cp .env.example .env          # PowerShell: Copy-Item .env.example .env
npm install
npm run db:up                 # Postgres 18 (puerto 5435), pgAdmin (5050) y Mailpit (8026)
npx prisma migrate dev        # crea las tablas con las migraciones de prisma/migrations
npx prisma generate           # genera el cliente (en Prisma 7, migrate NO lo genera)
npm run seed                  # datos de prueba
npm run dev                   # API en http://localhost:3000
npm test                      # pruebas automáticas
```

- `tests/hu1.http`: peticiones listas para la extensión **REST Client** de VS Code, como en clase.
- `npm run studio`: abre Prisma Studio para ver las tablas.
- pgAdmin: http://localhost:5050. Para conectarte usa el host `db`, el puerto `5432` y el usuario y clave `postgres`.
- Correos de recuperación: http://localhost:8026 (Mailpit).

**Usuarios de prueba** (la contraseña es `SEED_PASSWORD` de tu `.env`):

| Correo | Rol |
|---|---|
| `rmendoza@aloe.ulima.edu.pe` y los demás estudiantes del front | ESTUDIANTE |
| `encargado.demo@ulima.edu.pe` | ENCARGADO (activo) |
| `encargado.pendiente@ulima.edu.pe` | ENCARGADO (pendiente) |
| `jefe.lab@ulima.edu.pe` | JEFE |

## 2. Arquitectura por capas

```
Frontend (React)  ──HTTP/JSON──►  ruta  ──►  controlador  ──►  repositorio  ──►  Prisma  ──►  PostgreSQL
```

| Capa | Responsabilidad | Archivo (HU-1) |
|---|---|---|
| **Configuración** | Conexión a la base y CORS | `src/config/database.js`, `src/config/cors.js` |
| **Ruta** | URL + verbo HTTP + quién puede entrar | `src/hu1-cuentas/hu1.routes.js` |
| **Middleware** | Revisa el token y el rol antes del controlador | `src/middlewares/auth.js` |
| **Controlador** | Lee la petición, valida, decide y responde | `src/hu1-cuentas/hu1.controller.js` |
| **Repositorio** | Las consultas a la base (solo esta capa usa Prisma) | `src/repositories/RepositoryBase.js` y `src/hu1-cuentas/*.repository.js` |
| **Modelo** | Tablas, relaciones y enums | `prisma/schema.prisma` |

`RepositoryBase` tiene el CRUD genérico (`findAll`, `findById`, `findOne`, `create`, `update`, `delete`). Cada repositorio lo hereda y agrega lo suyo. Por ejemplo, `UsuarioRepository` agrega `findByCorreo` y `findEncargados`.

```
src/
  server.js              arranca el servidor (PORT y 0.0.0.0, como pide Render)
  app.js                 cors → json → /health → rutas de cada HU → 404 → errores
  config/                database.js (Prisma + adapter-pg), cors.js (CORS_ORIGINS)
  repositories/          RepositoryBase.js
  middlewares/auth.js    requireAuth (token) y requireRol (permisos)
  lib/                   errores.js (manejo central de errores), correo.js
  compartido/cuenta.js   validaciones (copia de src/utils/cuenta.js del front)
  hu1-cuentas/           HU-1 ✔
  hu2-inventario/        HU-2 (en desarrollo)
  hu3-solicitudes/  hu4-prestamos/  hu5-devoluciones/
prisma/
  schema.prisma          un solo esquema, con una sección por HU
  migrations/            historial de cambios de la base (se sube a Git)
  seed.js                datos de prueba, una función por HU
prisma7.config.ts        configuración del CLI de Prisma (URL, migraciones, seed)
```

## 3. HU-1 · Cuentas

### Endpoints

| Verbo | Ruta | Permiso | Pantalla del front | Respuesta |
|---|---|---|---|---|
| POST | `/api/estudiantes` | público | Registro | 201 `{ usuario }` · 400 errores · 409 correo repetido |
| POST | `/api/encargados` | público | RegistroEncargado | 201, la cuenta queda `PENDIENTE` |
| POST | `/api/auth/login` | público | Login | 200 `{ token, usuario }` · 401 · 403 si está pendiente o rechazado |
| GET | `/api/auth/me` | con sesión | al abrir la app | 200 `{ usuario }` |
| PATCH | `/api/usuarios/me` | con sesión | MiCuenta (datos) | 200 `{ usuario }` |
| PUT | `/api/usuarios/me/password` | con sesión | MiCuenta (contraseña) | 200 · 400 si la actual no coincide |
| POST | `/api/recuperaciones` | público | Recuperar, paso 1 | 202 (la misma respuesta exista o no el correo) |
| PATCH | `/api/recuperaciones/:token` | público | Recuperar, paso 3 | 200 · 400 si el enlace no vale o venció |
| GET | `/api/catalogos/carreras` | público | selects del registro | `["Arquitectura", …]` |
| GET | `/api/catalogos/almacenes` | público | select del encargado | `["Almacén H-102", …]` |
| GET | `/api/encargados?estado=PENDIENTE` | JEFE | aprobación | lista de encargados |
| PATCH | `/api/encargados/:id` | JEFE | aprobación | `{ estado: "ACTIVA" \| "RECHAZADA" }` |

**Formato de errores.** Los errores de formulario llegan como `400 { "errores": { "campo": "mensaje" } }`. Es la misma forma que usa `setErrores` en el front. Los demás errores llegan como `{ "error": "mensaje" }`.

### Modelo de datos

- **Usuario**: una sola tabla para los tres roles (`enum Rol`: ESTUDIANTE, ENCARGADO, JEFE).
  - `correo` es `@unique`.
  - `estado` (`enum EstadoCuenta`) controla quién puede entrar.
- **Almacen 1:N Usuario**: cada encargado pertenece a un almacén (FK `almacenId`).
- **Usuario 1:N TokenRecuperacion**: un usuario puede pedir varios enlaces, pero solo el último sirve.
- **Carrera** y **Almacen**: tablas de catálogo para los selects.
- HU-3 a HU-5 se relacionan con `Usuario` mediante `estudianteId` (Solicitud, Prestamo y Pago).

### Seguridad (preguntas típicas de la exposición)

- **Contraseñas**: se guardan cifradas con `bcrypt`, nunca en texto plano. Al iniciar sesión se compara con `bcrypt.compare`.
- **Sesión con JWT**: el login devuelve un `token` firmado con `JWT_SECRET`. El front lo guarda y lo envía en cada petición como `Authorization: Bearer <token>`. `requireAuth` lo verifica y `requireRol` revisa el rol.
  - No se usan cookies porque el front (`github.io`) y la API (`onrender.com`) están en dominios distintos.
  - "Recordarme" hace que el token dure 30 días en vez de 8 horas.
- **Login**: el mensaje es el mismo si el correo no existe o si la clave está mal. Así no se revela qué cuentas existen.
- **Recuperación de contraseña**:
  - El enlace lleva un token aleatorio. En la base solo se guarda su *hash*.
  - Vence en 30 minutos y sirve una sola vez.
  - Cambiar la clave y marcar el token como usado ocurre en una **transacción** (`prisma.$transaction`).
- **CORS**: solo los orígenes de `CORS_ORIGINS` pueden llamar a la API desde el navegador.
- **Inyección SQL**: Prisma envía los valores como parámetros, nunca los concatena en el SQL.

## 4. Despliegue en Render (semana 13)

1. **Base de datos**: Render → New → Postgres (plan Free). Usa la misma región que el backend y copia la **URL interna**.
2. **Web Service**: New → Web Service, conecta este repositorio y completa:

   | Campo | Valor |
   |---|---|
   | Build Command | `npm ci && npm run build` (genera el cliente y aplica migraciones con `migrate deploy`) |
   | Start Command | `npm start` |
   | Health Check Path | `/health` |

3. **Environment**:
   - `DATABASE_URL` = URL interna de Postgres
   - `CORS_ORIGINS` = `https://USUARIO.github.io` (sin barra final)
   - `JWT_SECRET` = texto largo y aleatorio
   - `FRONTEND_URL` = `https://USUARIO.github.io/Proyecto-de-PrograWeb/#`
   - No definas `PORT`: Render pone el suyo.
4. **Seed** (una sola vez, desde tu PC, con la URL **externa**):

   ```powershell
   $env:DATABASE_URL="URL_EXTERNA"; npx prisma db seed
   ```

5. **Probar**: abre `https://TU-API.onrender.com/health`. El plan gratis "se duerme" tras 15 minutos sin uso, así que ábrela antes de exponer.

Nunca ejecutes `prisma migrate dev` con la URL de producción: puede borrar los datos. En Render solo se usa `migrate deploy`.

**Conectar el frontend**: en GitHub Actions crea la variable `VITE_API_URL` con el valor `https://TU-API.onrender.com/api` (sin barra final). El front llama a `${VITE_API_URL}/auth/login`, etc.

## 5. Trabajo en equipo

1. Crea tu rama desde `main`, por ejemplo `git switch -c hu2-backend`.
2. Toca solo tu carpeta `src/huX-…/`, tu sección de `schema.prisma`, tu `seedHUx()` y tus pruebas.
3. Usa `src/config/database.js` y extiende `RepositoryBase`. La rúbrica (G2) pide rutas, controladores y repositorio.
4. Si cambias `schema.prisma`:
   - corre `npx prisma migrate dev --name describe_el_cambio` y luego `npx prisma generate`;
   - sube la carpeta nueva de `prisma/migrations` y revisa el SQL generado;
   - antes del PR haz `git pull origin main` y vuelve a correr `npx prisma migrate dev`.
5. Antes del PR corre `npm test`.

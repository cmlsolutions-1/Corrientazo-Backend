# Corrientazo API

Backend de Corrientazo, la plataforma de pedidos de almuerzos que conecta clientes, restaurantes,
domiciliarios y un administrador. NestJS + TypeORM + PostgreSQL.

- Modelo de datos (diseño de referencia): [`docs/database`](docs/database/README.md),
  en particular [`schema.sql`](docs/database/schema.sql) y las
  [decisiones arquitectónicas](docs/database/05-decisiones-arquitectonicas.md).
- Plan de trabajo, fases, endpoints y decisiones pendientes: [`spec/plan-backend.md`](spec/plan-backend.md).

Estado: **Fase 2 (territorio, restaurantes y horarios) terminada**. Existen `GET /v1/health`, la
autenticación (`/v1/auth/*`), el perfil propio (`/v1/me`), la invitación de proveedores
(`/v1/admin/users/invitations`), el catálogo de ciudades y restaurantes con su disponibilidad
horaria, y la configuración del restaurante propio (`/v1/restaurant/me`). El resto de módulos
llega en las fases siguientes.

## Autenticación

| Endpoint                           | Acceso                  | Qué hace                                                                    |
| ---------------------------------- | ----------------------- | --------------------------------------------------------------------------- |
| `POST /v1/auth/register`           | público                 | Crea una cuenta **CUSTOMER** (RN-01) y abre sesión                          |
| `POST /v1/auth/login`              | público, con rate limit | Correo y contraseña; actualiza `last_login_at`                              |
| `POST /v1/auth/google`             | público                 | Verifica el ID token de Google; vincula por subject o correo; solo CUSTOMER |
| `POST /v1/auth/refresh`            | público                 | Rota el refresh token (reutilizar uno revocado cierra todas las sesiones)   |
| `POST /v1/auth/logout`             | autenticado             | Revoca el refresh token indicado                                            |
| `POST /v1/auth/password/forgot`    | público, con rate limit | Envía un enlace de un solo uso; no revela si el correo existe               |
| `POST /v1/auth/password/reset`     | público                 | Fija la contraseña con el token; cierra las sesiones abiertas               |
| `GET/PATCH /v1/me`                 | autenticado             | Ver y editar nombre y correo                                                |
| `POST /v1/admin/users/invitations` | SUPERADMIN              | Crea una cuenta RESTAURANT o COURIER y envía el enlace para fijar la clave  |

- Access token JWT HS256 de 15 min (`Authorization: Bearer …`); refresh token opaco de 30 días,
  guardado como SHA-256 en `auth_refresh_token`.
- Todas las rutas exigen sesión salvo las marcadas con `@Public()`; los roles se exigen con
  `@Roles()`. El guard lee el usuario en cada petición, así que desactivar una cuenta corta su
  acceso de inmediato (403 `ACCOUNT_INACTIVE`).
- Aún no hay proveedor de correo: `MailService` es un puerto y el adaptador actual
  (`LogMailService`) solo escribe los enlaces en el log si `NODE_ENV=development` **y**
  `MAIL_DEV_LOG_LINKS=true`. En cualquier otro caso registra solo el asunto.
- `POST /v1/auth/google` necesita `GOOGLE_CLIENT_ID`; sin ella responde 503.

## Territorio, restaurantes y horarios

| Endpoint                                                                | Acceso     | Qué hace                                                                                      |
| ----------------------------------------------------------------------- | ---------- | --------------------------------------------------------------------------------------------- |
| `GET /v1/cities`                                                        | público    | Ciudades activas                                                                              |
| `GET /v1/restaurants?cityId=&limit=&offset=`                            | público    | Restaurantes activos de ciudades activas, paginados (`{ items, total, limit, offset }`)       |
| `GET /v1/restaurants/:slug`                                             | público    | Detalle; un suspendido sale con `active: false` ("Restaurante cerrado")                       |
| `GET /v1/restaurants/:id/availability?mealServices=LUNCH,BREAKFAST&at=` | público    | "Disponible ahora / Fuera de horario" en `America/Bogota` (`at` ISO 8601; por defecto, ahora) |
| `GET/PATCH /v1/restaurant/me`                                           | RESTAURANT | Perfil propio; solo se editan las reglas de programación                                      |
| `GET/PUT /v1/restaurant/me/services`                                    | RESTAURANT | Servicios (desayuno, almuerzo, cena) y una franja por día                                     |

- Las vistas públicas no incluyen la dirección operativa, las coordenadas, la comisión ni la
  capacidad por franja. El perfil propio sí (la comisión, solo de lectura).
- `PATCH /v1/restaurant/me` acepta `minNoticeMinutes`, `maxScheduleDays` y `capacityPerSlot`, lo
  mismo que el panel del frontend. Cualquier otro campo responde 400.
- `PUT /v1/restaurant/me/services` reemplaza los servicios enviados (los demás no cambian). Un
  servicio activo necesita al menos un día; cada franja termina después de empezar
  (400 `INVALID_SCHEDULE`).
- La disponibilidad replica `serviceAvailability` del frontend: se evalúa al minuto y la franja
  incluye su hora final (un almuerzo de 11:00 a 16:30 está disponible a las 16:30).
- En esta fase los restaurantes vienen del seed; el alta por el admin es de la Fase 8 (RN-31).

## Requisitos

- Node.js 24 (mínimo 22.13) y npm 11.
- Docker con Docker Compose (para la base de datos local y las pruebas e2e).

## Levantar todo con Docker

```bash
docker compose up -d --build
curl http://localhost:3001/v1/health
```

Levanta PostgreSQL 16, MinIO (almacenamiento S3) y la API. Al arrancar, el contenedor de la API
aplica las migraciones, siembra los datos de demostración (`SEED_DEMO_DATA=true`) y luego inicia
el servidor.

| Servicio          | URL                                                            |
| ----------------- | -------------------------------------------------------------- |
| API               | http://localhost:3001/v1                                       |
| Swagger (OpenAPI) | http://localhost:3001/docs (JSON en `/docs-json`)              |
| PostgreSQL        | `localhost:5432` (usuario, clave y base `corrientazo`)         |
| MinIO             | API en http://localhost:9000, consola en http://localhost:9001 |

Los puertos y credenciales locales se pueden cambiar con un `.env` (ver `docker-compose.yml`).
`docker compose down` detiene todo y conserva los datos; `docker compose down -v` también borra
los volúmenes.

Cuentas de demostración (todas con la clave `Demo123!`): `cliente@corrientazo.demo`,
`restaurante@corrientazo.demo`, `domiciliario@corrientazo.demo`, `admin@corrientazo.demo`, entre
otras (ver [`demo-data.ts`](src/database/seeds/demo-data.ts)).

## Desarrollo local (API fuera de Docker)

```bash
npm ci
cp .env.example .env          # completa JWT_ACCESS_SECRET y S3_SECRET_ACCESS_KEY
docker compose up -d postgres minio
npm run migration:run
npm run seed
npm run start:dev
```

La configuración se valida al arrancar ([`env.schema.ts`](src/config/env.schema.ts)): si falta una
variable obligatoria o tiene un formato inválido, la API no inicia y dice cuál es (sin mostrar su
valor). Las integraciones de fases posteriores (Google, Google Maps y Wompi) son opcionales en
desarrollo y obligatorias con `NODE_ENV=production`.

## Scripts

| Script                                                           | Qué hace                                                                              |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| `npm run start:dev`                                              | API en modo observación (recarga al guardar)                                          |
| `npm run build`                                                  | Compila a `dist/`                                                                     |
| `npm run start:prod`                                             | Ejecuta `dist/main.js`                                                                |
| `npm run lint` / `lint:fix`                                      | ESLint (con reglas que usan los tipos)                                                |
| `npm run format` / `format:check`                                | Prettier (misma configuración que el frontend)                                        |
| `npm run typecheck`                                              | `tsc --noEmit` sobre `src/` y `test/`                                                 |
| `npm test`                                                       | Pruebas unitarias (Vitest)                                                            |
| `npm run test:e2e`                                               | Pruebas e2e contra PostgreSQL 16 real (Testcontainers; requiere Docker)               |
| `npm run test:cov`                                               | Unitarias con cobertura                                                               |
| `npm run migration:run`                                          | Compila y aplica las migraciones pendientes                                           |
| `npm run migration:revert`                                       | Compila y revierte la última migración                                                |
| `npm run migration:generate -- src/database/migrations/<Nombre>` | Compila y genera una migración a partir de las entidades                              |
| `npm run migration:check`                                        | Falla si las entidades tienen cambios sin migración (requiere `.env` y la BD migrada) |
| `npm run seed`                                                   | Compila y siembra los datos de demostración (idempotente; nunca en producción)        |

### Migraciones

- `synchronize` está siempre en `false`: el esquema solo cambia con migraciones versionadas.
- **Las entidades TypeORM son la fuente de verdad** del esquema, cada una en el módulo de su
  contexto (`src/modules/<contexto>/entities`). Las tablas se crean fase a fase.
- Flujo para un cambio: editar la entidad → con la BD local migrada,
  `npm run migration:generate -- src/database/migrations/<Nombre>` → **revisar** el SQL generado
  contra [`docs/database/schema.sql`](docs/database/schema.sql) (nombres, tipos, CHECK, índices
  parciales, FK). Si hay que ajustar el código generado, se comenta por qué.
- Lo que TypeORM no genera (extensiones, funciones, triggers) va en migraciones TypeScript escritas
  a mano con `queryRunner.query`, siempre con `down`.
- `schema.sql` ya no se ejecuta: es el documento de diseño. Nunca se edita una migración ya
  aplicada; se crea otra.
- Los comandos de migración fuera de Docker leen `DATABASE_URL` del `.env`: créalo antes con
  `cp .env.example .env` (sus valores apuntan al PostgreSQL de `docker compose`).
- Deriva: `npm run migration:check` (y la e2e `test/database.e2e-spec.ts`, que también corre en CI)
  fallan si las entidades y las migraciones no coinciden. La e2e verifica además que el `down` de
  todas las migraciones deja la base vacía.

| Migración                           | Origen   | Contenido                                                                 |
| ----------------------------------- | -------- | ------------------------------------------------------------------------- |
| `1798070400000-DatabaseFoundations` | a mano   | Extensión `citext` y función `fn_set_updated_at()`                        |
| `1798116404111-IdentitySchema`      | generada | `app_user`, `user_identity`, `auth_refresh_token`, `password_reset_token` |
| `1798116500000-IdentityTriggers`    | a mano   | Trigger `trg_app_user_updated_at`                                         |
| `1798117394022-RestaurantsSchema`   | generada | `city`, `restaurant`, `restaurant_service`, `service_schedule`            |
| `1798117500000-RestaurantsTriggers` | a mano   | Triggers `trg_<tabla>_updated_at` de esas cuatro tablas                   |

Seeds: `npm run seed` solo inserta en tablas que ya existen: hoy, los usuarios de demostración, las
3 ciudades, los 6 restaurantes (con sus dueños `restaurante@…` y `restaurante2…6@corrientazo.demo`)
y sus servicios y franjas. Es idempotente y no sobrescribe lo editado: las franjas de un servicio
solo se siembran al crearlo. Los datos de fases futuras están en `demo-data.ts` y
`pending-phase-seeds.ts`, sin ejecutarse.

## Estructura

```
.
├── docs/database/          # Modelo de datos y schema.sql (diseño de referencia)
├── spec/                   # Plan de trabajo del backend
├── docker/entrypoint.sh    # Arranque del contenedor: migraciones → seeds → API
├── src/
│   ├── main.ts             # Arranque HTTP
│   ├── app.module.ts       # Módulo raíz: config, logs, TypeORM, filtro y pipe globales
│   ├── app.setup.ts        # Prefijo /v1, CORS, Swagger y shutdown hooks (también en e2e)
│   ├── config/             # Validación de variables de entorno (zod)
│   ├── common/
│   │   ├── auth/           # JwtAuthGuard, RolesGuard, @Public(), @Roles(), @CurrentUser()
│   │   ├── errors/         # DomainException, filtro global y errores de PostgreSQL
│   │   ├── logging/        # pino con id por petición (X-Request-Id)
│   │   ├── mail/           # Puerto MailService y adaptador de desarrollo
│   │   ├── pagination/     # PageQueryDto (limit/offset) y forma de página
│   │   ├── time/           # Hora de Bogotá (día de la semana y minuto del día)
│   │   └── validation/     # ValidationPipe global con mensajes en español
│   ├── database/
│   │   ├── data-source.ts  # DataSource del CLI de TypeORM
│   │   ├── migrations/     # Migraciones versionadas
│   │   ├── seeds/          # Datos de demostración (equivalentes a createSeed() del frontend)
│   │   └── transformers/   # numeric(12,0) ↔ bigint para el dinero en COP
│   └── modules/            # Un módulo por contexto de dominio (hoy: health, identity, territory, restaurants)
└── test/                   # Pruebas e2e (Testcontainers)
```

## Convenciones

- Prefijo global `/v1`. Errores siempre con el formato
  `{ statusCode, code, message, details? }`; `message` en español.
- Violaciones de integridad de PostgreSQL: `23505` → 409, `23514` → 422, `23503` y `23502` → 400.
  Solo se expone el nombre de la restricción, la tabla o la columna, nunca los valores.
- Dinero en COP como `bigint` en TypeScript (`moneyTransformer`), nunca `number`.
- Logs JSON por stdout con `X-Request-Id`; las cabeceras con credenciales se ocultan. Nunca se
  registran contraseñas, tokens ni enlaces con token (salvo el adaptador de correo de desarrollo).
- Errores de validación: 400 `VALIDATION_ERROR` con `details: [{ field, messages }]` en español.

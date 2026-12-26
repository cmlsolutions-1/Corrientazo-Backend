# Plan de trabajo · Backend de Corrientazo (NestJS + PostgreSQL + TypeORM)

> Documento vivo. Se basa en el modelo de datos de [`docs/database`](../docs/database/README.md)
> y en la ingeniería inversa del frontend. Fecha de la versión inicial: 2026-12-21.
> Actualizado el 2026-12-21 con el commit `729d4ef` del frontend (QR, Wompi, liquidaciones,
> promociones de Corrientazo, GPS y alta de proveedores).

## 1. Objetivo y alcance

Construir la API que reemplace el estado simulado en `localStorage` del prototipo
(`lib/corrientazo.ts`) por un backend real, seguro y transaccional, sin cambiar la experiencia
de usuario.

**Dentro del alcance:** autenticación (correo y Google), catálogo, carrito, checkout con
múltiples restaurantes, ciclo de vida del pedido, asignación de domiciliarios, recogida y
entrega verificadas con QR, seguimiento GPS del domiciliario, novedades, recaudo con Wompi,
promociones de Corrientazo, comisión por proveedor, liquidación manual por pedido a
restaurantes y domiciliarios, reseñas con fotos, notificaciones internas y administración
(incluida el alta de proveedores).

**Fuera del alcance (fases posteriores):** dispersión automática con Pagos a terceros de Wompi,
push, correo transaccional distinto de la recuperación de contraseña y de la invitación de
proveedores, WhatsApp, cupones de restaurante y aplicación de la capacidad por franja.

## 2. Stack y convenciones

| Aspecto | Elección |
|---|---|
| Runtime | Node.js 24 LTS + TypeScript 6 estricto (ESM: imports relativos con `.js`) |
| Framework | NestJS 12 (módulos por contexto de dominio) |
| ORM | TypeORM 1.1 + `SnakeNamingStrategy` propia (`typeorm-naming-strategies` solo soporta 0.x) |
| BD | PostgreSQL 16 (≥ 15 requerido) |
| Migraciones | **Fuente de verdad: las entidades TypeORM**, cada una en el módulo de su contexto. Las migraciones se generan con `npm run migration:generate` y se revisan contra `docs/database/schema.sql` (que queda como documento de diseño y referencia exacta; no se lee en tiempo de ejecución). Por contexto hay hasta tres migraciones: la **generada** crea la estructura; la **escrita a mano** agrega lo que TypeORM no genera (extensiones, funciones, triggers) con `queryRunner.query` y su `down`; la **de datos** (`Reference<Algo>`) carga los datos de referencia de `schema.sql` §14, corre en todos los ambientes, es idempotente y su `down` borra exactamente lo que insertó. Los datos de referencia de una tabla llegan en la fase que la crea. Los seeds (`npm run seed`) solo siembran datos de demostración. La deriva entidades ↔ migraciones se verifica con `npm run migration:check` y en la e2e `database.e2e-spec.ts`. Las tablas se crean fase a fase. **`synchronize: false` siempre** |
| Validación | `class-validator` + `class-transformer` (DTOs), `ValidationPipe` global con `whitelist` y `forbidNonWhitelisted` |
| Auth | `@nestjs/jwt` + guard propio (`JwtAuthGuard` global con `@Public()`, `@Roles()`, `@CurrentUser()`); access de 15 min + refresh opaco rotativo en `auth_refresh_token`; `google-auth-library` para el ID token; `@nestjs/throttler` en login y forgot |
| Hash | argon2id |
| Documentación de la API | `@nestjs/swagger` (OpenAPI en `/docs`) |
| Configuración | `@nestjs/config` + validación del `.env` con Zod |
| Logs | `nestjs-pino` (JSON, con id de petición) |
| Pruebas | Vitest (unitarias) + Supertest (e2e) + Testcontainers (PostgreSQL real) |
| Archivos | S3 compatible (MinIO en local) para fotos de reseñas, con URLs firmadas |
| Tareas programadas | `@nestjs/schedule` (expiración de pagos pendientes, limpieza de tokens) |
| Pagos | Wompi (widget o checkout web para el recaudo; webhook de eventos con verificación de firma) |
| Mapas y distancias | **Provisional (D-3):** línea recta (haversine) detrás del puerto `DistanceService` (`src/common/geo`), sin APIs externas; el cliente marca la ubicación de la dirección (latitud y longitud) y no hay geocodificación de texto. Más adelante: Google Routes u OSRM propio con una clave **de servidor**, distinta de `NEXT_PUBLIC_GOOGLE_MAPS_EMBED_KEY` del frontend, cambiando solo el adaptador |
| QR | Tokens con `crypto.randomBytes(20)`; la imagen se genera en el frontend, nunca en un servicio externo |
| Contenedores | Docker Compose para local (api, postgres, minio) |

**Convenciones de API:** REST con prefijo `/v1`, recursos en inglés y plural, errores en
formato `{ statusCode, code, message, details }` con mensajes en español (el frontend los muestra
tal cual), paginación por cursor en los listados grandes, y `Idempotency-Key` obligatorio en
`POST /checkouts`. **Dinero:** COP en `numeric(12,0)`, que en TypeScript se maneja como `bigint` (transformer `moneyTransformer`) y se serializa como `string` en JSON; nunca `number`.

## 3. Arquitectura de módulos

```
src/
├── main.ts
├── app.module.ts
├── config/                  # Carga y validación de variables de entorno
├── database/                # DataSource, migrations/, seeds/, transformers (numeric → bigint)
├── common/                  # Guards (JwtAuth, Roles, Ownership), decoradores (@CurrentUser),
│                            # filtros de error, interceptores, utilidades de zona horaria
└── modules/
    ├── identity/            # auth, users, google, refresh y reset de contraseña
    ├── territory/           # cities
    ├── restaurants/         # restaurant, services, schedules, availability
    ├── catalog/             # products, allergens, promotions, custom options
    ├── customer-account/    # addresses, saved payment methods, cart
    ├── ordering/            # checkout, orders, order state machine, order events
    ├── logistics/           # couriers, companies, incidents, deliveries, dispatch
    ├── payments/            # order payments, Wompi adapter, webhooks, collection confirmation
    ├── finance/             # commission rules, fee tiers, platform promotions, payouts, reports
    ├── reviews/             # reviews, photos, moderation
    ├── notifications/       # notification center + listeners de eventos de dominio
    └── admin/               # endpoints del superadmin que orquestan otros módulos
```

**Reglas de diseño:**
- Cada módulo expone **servicios de aplicación**. Los controladores no tienen lógica.
- La comunicación entre contextos usa servicios exportados o **eventos de dominio**
  (`@nestjs/event-emitter`): `OrderCreated`, `OrderStatusChanged`, `CourierAssigned`,
  `DeliveryCompleted`, `DeliveryFailed`, `PaymentApproved`… Las notificaciones y la
  contabilización escuchan esos eventos.
- Las operaciones de varios pasos (checkout, transiciones, entrega) se ejecutan en **una
  transacción** (`DataSource.transaction`) y los eventos se emiten **después del commit**.
- Las reglas puras (máquina de estados, disponibilidad horaria, tarifa, puntaje de asignación,
  cálculo de comisiones) se escriben como funciones o clases **sin dependencias de NestJS**, con
  pruebas unitarias exhaustivas. Son el equivalente servidor de `lib/corrientazo.ts`.

## 4. Matriz de autorización

| Guard | Regla |
|---|---|
| `JwtAuthGuard` | Todas las rutas excepto login, registro, Google, refresh, reset, catálogo público y webhooks |
| `RolesGuard` + `@Roles()` | CUSTOMER, RESTAURANT, COURIER, SUPERADMIN |
| Ownership (en el servicio) | Cliente → `customer_id = user.id`; restaurante → `restaurant.owner_user_id = user.id`; domiciliario → `delivery.courier_id = courier.id` |
| Proyecciones (DTO de salida) | `operational_address` no sale en el catálogo público; `pickup_qr_token` sale **solo** al restaurante y `delivery_qr_token` **solo** al cliente; la ubicación del domiciliario sale solo al cliente del pedido EN_CAMINO; `gateway_token` nunca sale |
| Transiciones por rol | Restaurante: CONFIRMED, REJECTED, PREPARING, READY. Domiciliario: READY → ON_THE_WAY (con QR de recogida), ON_THE_WAY → DELIVERED (con QR del cliente) o NOT_RECEIVED. Cliente: PENDING → CANCELLED |

## 5. Fases de trabajo

Tamaño relativo: **S** (≤ 2 días), **M** (3-5 días), **L** (1-2 semanas) para una persona.
Cada fase termina con sus pruebas, la documentación Swagger al día y una demo.

### Fase 0 · Fundaciones (M) · **terminada**
- [x] Repositorio `corrientazo-api` (o carpeta `api/` en un monorepo; ver decisión pendiente D-1).
- [x] NestJS + TypeScript estricto, ESLint y Prettier (alineado con `.prettierrc.json` del frontend).
- [x] Docker Compose: postgres:16, minio, api.
- [x] Configuración validada (`DATABASE_URL`, `JWT_*`, `GOOGLE_CLIENT_ID`, `S3_*`, `WOMPI_PUBLIC_KEY`, `WOMPI_PRIVATE_KEY`, `WOMPI_EVENTS_SECRET`, `WOMPI_INTEGRITY_SECRET`, `GOOGLE_MAPS_SERVER_KEY`).
- [x] DataSource de TypeORM con `SnakeNamingStrategy` y transformer para `numeric`. (La migración
      inicial que ejecutaba `schema.sql` se reemplazó por migraciones desde código; ver §2.)
- [x] Seeds de desarrollo equivalentes a `createSeed()`. Se ejecutan por fase: hoy solo los usuarios de
      demostración; el resto de `demo-data.ts` queda en `pending-phase-seeds.ts` hasta que existan sus tablas.
- [x] Filtro global de errores, logs, `/health`, Swagger, CORS para el origen del frontend.
- [x] CI: lint, typecheck, pruebas unitarias y e2e con Testcontainers, build.

**Criterio de aceptación:** `docker compose up` levanta la API con la BD migrada y sembrada, y
`/health` responde 200.

### Fase 1 · Identidad y acceso (M) · **terminada** (pendiente: proveedor de correo real)
- [x] `POST /auth/register` (solo CUSTOMER, RN-01), `POST /auth/login`, `POST /auth/refresh`, `POST /auth/logout`.
- [x] `POST /auth/google`: verifica el ID token (lógica de `app/api/auth/google/route.ts`), vincula
      por `provider_subject` o por correo, **rechaza roles distintos de CUSTOMER**.
- [x] `POST /auth/password/forgot` y `POST /auth/password/reset` (token con hash, de un solo uso y con expiración).
- [x] `GET/PATCH /me` (nombre y correo con unicidad, como en `customer-profile.tsx`).
- [x] Bloqueo de cuentas inactivas; `last_login_at`; límite de intentos de login.
- [x] Invitación de proveedores: el admin crea la cuenta sin contraseña utilizable y se envía un enlace de un solo uso para fijarla (reutiliza `password_reset_token`; reemplaza la clave de demostración del frontend).
- [x] Tablas `app_user`, `user_identity`, `auth_refresh_token`, `password_reset_token` (migración generada) y trigger `updated_at`.
- [ ] Proveedor de correo real detrás del puerto `MailService` (hoy un adaptador que solo registra en desarrollo).

**Aceptación:** pruebas e2e de los flujos del `Login` del frontend, incluidos los mensajes de error.

### Fase 2 · Territorio, restaurantes y horarios (M) · **terminada**
- [x] `GET /cities`.
- [x] `GET /restaurants?cityId=` (público, sin dirección operativa), `GET /restaurants/:slug`.
- [x] Restaurante: `GET/PATCH /restaurant/me` (perfil y reglas de programación).
- [x] `GET/PUT /restaurant/me/services`: servicios y franjas por día (decisión 7), con
      validación de inicio < fin y al menos un día si está activo.
- [x] `AvailabilityService.check(restaurantId, mealServices[], at)` en `America/Bogota`
      (equivalente a `serviceAvailability`), con pruebas de bordes (cambio de día, fin de franja inclusivo).
- [x] `GET /restaurants/:id/availability` (para "Disponible ahora / Fuera de horario").
- [x] Tablas `city`, `restaurant`, `restaurant_service`, `service_schedule` (migración generada) y triggers `updated_at`; seeds de restaurantes (con dueños de r3 a r6), servicios y franjas. (Las ciudades pasaron en la Fase 3 a la migración de datos `ReferenceCities`.)
- [x] Calificación del catálogo (`v_restaurant_rating`): `rating` en el listado, el detalle y `/restaurant/me` (Fase 8).

### Fase 3 · Catálogo y oferta (L)
- [x] Público: `GET /products?cityId=&mealService=&type=&q=&limit=&offset=` (solo restaurantes y productos
      activos y no agotados), `GET /products/:id` (con alérgenos, ingredientes y promoción vigente).
- [x] Reseñas en el detalle del producto (Fase 8): `rating` en `GET /products/:id` y la lista en `GET /products/:id/reviews`.
- [x] Restaurante: CRUD de productos (`meal_service` + `product_type`, decisión 2), agotar u ocultar, inventario, ingredientes y alérgenos.
      Sin `DELETE` (ADR-19): se oculta.
- [x] Promociones: ligada a producto (máximo una) e independiente; pausar o activar; vigencia.
      `GET /promotions/current?cityId=` para "Promociones para hoy".
- [x] Menú al gusto: `GET /menu-option-groups`, CRUD de `custom_menu_option`, activar o desactivar.
- [x] `PricingService.currentUnitPrice(product, at)` (promoción vigente ligada o precio base; vigencia por fecha de Bogotá).
- [x] Tablas `allergen`, `product`, `product_ingredient`, `product_allergen`, `promotion`,
      `menu_option_group`, `custom_menu_option` (migración generada), triggers `updated_at` y migraciones
      de datos `ReferenceCities` y `ReferenceMenuOptionGroups`; seeds de productos, promociones y opciones.
- [ ] Opciones del menú al gusto visibles para el cliente (constructor del carrito): con el carrito (Fase 4).
- [ ] Subida de imágenes de productos a S3: pendiente (hoy `imageUrl` recibe una URL). El puerto
      `ObjectStorage` de la Fase 8 (fotos de reseñas) ya sirve para hacerlo.

### Fase 4 · Cuenta del cliente y carrito (M)
- [x] Direcciones (`/me/addresses`): CRUD con ciudad del catálogo, una principal (cambio atómico),
      ubicación marcada en el mapa (D-3, sin geocodificación) y borrado físico (ADR-19).
- [ ] Billetera: **pendiente de D-11** (no se creó `saved_payment_method`; ninguna tabla de la
      fase la necesita).
- [x] Carrito: `GET /cart`, `POST /cart/items` (PRODUCT, PROMOTION o CUSTOM_MEAL con `optionIds`),
      `PATCH /cart/items/:id` (cantidad y nota), `DELETE`. El precio se calcula en el servidor
      (`PricingService`); las líneas que dejan de estar disponibles se marcan.
- [x] `GET /cart/quote?addressId=&mode=&requestedFor=`: vista previa por restaurante (subtotal,
      distancia, tarifa por tramos, disponibilidad y programación, motivos de bloqueo). Equivale a
      `groups` y `explainWhyCheckoutIsBlocked` del checkout.
- [x] Domiciliario disponible en la cotización: hecho en la Fase 6 (`courierAvailable` y el bloqueo
      `NO_COURIER_AVAILABLE`, RN-06).
- [x] Promociones de plataforma en la vista previa: hechas en la Fase 5.
- [x] Tablas `customer_address`, `cart`, `cart_item`, `cart_item_option` y `delivery_fee_tier`
      (migración generada), triggers y `uq_delivery_fee_tier` NULLS NOT DISTINCT (a mano), tramos
      globales (migración de datos `ReferenceDeliveryFeeTiers`); seeds de direcciones y carritos.

### Fase 5 · Checkout y pedidos (L) · núcleo
- [x] `POST /checkouts` con `Idempotency-Key` (misma clave → mismo checkout con 200; con otra
      compra u otro cliente → 409), en **una transacción** serializada por cliente (fila del carrito):
  1. [x] Revalidar todo lo de RN-06, RN-07 y RN-08 con la misma función de la cotización
     (`CartQuoteService.prepare`); con bloqueos, 422 `CHECKOUT_BLOCKED`. Un precio cambiado
     actualiza el carrito y responde 409 `PRICES_CHANGED`, como el frontend.
  2. [x] Crear `checkout`, un `customer_order` por restaurante con los snapshots, la comisión del
     restaurante y la promoción de Corrientazo de cada tipo (`settle`/`platformDiscountFor` en
     `finance/settlement.ts`); `order_item` y `order_item_option`. La comisión de domicilio es,
     hasta la Fase 6, la regla por defecto de la ciudad (`commission_rule`), como el frontend sin
     domiciliario.
  3. [x] Descontar stock con `UPDATE … WHERE stock >= q` (en orden de id).
  4. [x] Crear `delivery` y asignar automáticamente: hecho en la Fase 6 con
     `OrderLifecycleHooks.ordersCreated` (`DeliveryLifecycleHooks`).
  5. [x] Crear `order_payment` e iniciar el cobro: hecho en la Fase 7 con el mismo punto de
     extensión (`PaymentLifecycleHooks`, compuesto con la logística en `CompositeOrderLifecycleHooks`).
  6. [x] Insertar `order_event` CREATED y vaciar el carrito.
  7. [x] Después del commit: emitir `OrderCreated` (`@nestjs/event-emitter`; hoy solo un oyente
     que deja constancia en el log; las notificaciones llegaron en la Fase 8).
- [x] `OrderStateMachine` (`order-state-machine.ts`, tabla de `allowedTransition`) con bloqueo
      optimista (`version`) y eventos `STATUS_CHANGED`.
- [x] Cliente: `GET /orders`, `GET /orders/:id` (con historia; el QR de entrega es de la Fase 6),
      `POST /orders/:id/cancel` (solo PENDING, libera stock una vez).
- [x] Restaurante: `GET /restaurant/me/orders?filter=&q=` (cola FIFO y filtros del panel),
      `POST /restaurant/me/orders/:id/transitions` (`CONFIRMED`, `REJECTED`, `PREPARING`, `READY`),
      `GET /restaurant/me/orders/:id`. El `pickup_qr_token` vive en `delivery`: **Fase 6**.
- [x] Al RECHAZAR o CANCELAR (D-6): devolver el stock una sola vez (`stock_released_at`). Liberar la
      entrega y avisar al domiciliario: `OrderLifecycleHooks.orderReleased` (en la transacción) y el
      evento `order.status-changed` (después del commit), que implementa la Fase 6.
- [x] La cotización muestra los descuentos de Corrientazo y el total final con el mismo cálculo.
- [x] Tablas `commission_rule`, `platform_payment_method`, `platform_promotion`, `checkout`,
      `customer_order`, `order_item`, `order_item_option` y `order_event` (generada), secuencia
      `order_number_seq` y triggers, solo inserción, NULLS NOT DISTINCT, índices DESC y
      `v_current_commission_rule` (a mano); WOMPI y la regla global (`ReferencePlatformConfig`).
- [ ] Pedidos de demostración en el seed: no se agregaron (dependen de domiciliarios y pagos).

**Aceptación:** prueba de concurrencia en la que dos checkouts compran la última unidad y uno
falla; pruebas de todas las transiciones permitidas y prohibidas por rol. **Cumplida.**

### Fase 6 · Logística (L) · **terminada** (D-4, D-5 y D-8 provisionales, ver §9)
- [x] `DispatchService.candidates` (`logistics/dispatch/`): misma ciudad, disponible, sin novedad
      abierta y cuenta activa; puntaje `distancia + 1,5 × carga activa` con los desempates de
      `courierCandidates` (`rankCandidates`). Sin posición guardada, el domiciliario va después de
      los que sí la tienen (no se puede medir la distancia; inferencia). En el checkout los
      candidatos se bloquean `FOR UPDATE` en orden de id hasta el commit: **no** `SKIP LOCKED`,
      porque un domiciliario lleva varios pedidos y saltarlo dejaría sin candidato al checkout
      simultáneo (diverge de 03-modelo-fisico §3.5).
- [x] Checkout (`OrderLifecycleHooks`, ahora `DeliveryLifecycleHooks`): la cotización elige el
      primer candidato y la comisión del domicilio es la suya; el checkout crea `delivery` con el
      destino copiado y lo asigna (COURIER_ASSIGNED). Sin candidato, la cotización y el checkout se
      bloquean (`NO_COURIER_AVAILABLE`, RN-06 y `confirmOrder` del frontend). Los eventos de los
      ganchos se emiten después del commit (`DeferredEvent`).
- [x] READY genera `pickup_qr_token`; REJECTED o CANCELLED liberan al domiciliario (D-6).
- [x] Domiciliario (`/courier/me`): perfil, `PATCH availability` (409 con novedad abierta; el
      trigger lo respalda), `PUT/DELETE location` (solo con un pedido recogido EN_CAMINO; se borra
      al entregar o no completar si no lleva otro en camino), `GET deliveries?scope=active|history`
      (FIFO, sin tokens), `GET deliveries/:orderId`, `accept`, `navigation`, `pickup`,
      `complete` (DELIVERED + `finances_posted_at`) y `fail` (NOT_RECEIVED). QR
      `corrientazo:v1:<etapa>:<orderId>:<token>` comparado en tiempo constante; la entrega se
      bloquea `FOR UPDATE` y el `UPDATE` exige `picked_up_at`/`delivered_at IS NULL`.
- [x] Novedades: `POST /courier/me/incidents` (desconecta por trigger), `POST …/:id/resolve`
      (sigue fuera de línea), `GET /courier/me/incidents`.
- [x] QR por rol: `GET /restaurant/me/orders/:id` → `delivery.pickupQr` desde READY hasta la
      recogida; `GET /orders/:id` → `delivery.deliveryQr` solo EN_CAMINO.
- [x] Seguimiento: `GET /orders/:id/courier-location` (solo el cliente del pedido EN_CAMINO; 404 si
      la posición tiene más de 15 min o no hay).
- [x] Admin: `PUT /admin/orders/:id/courier` (asignar, retirar con `null` o reasignar; no EN_CAMINO
      ni terminal; recalcula `delivery_commission_pct`; D-8), `GET/POST/PATCH
      /admin/courier-companies`, `GET/POST/PATCH /admin/couriers` (alta con la invitación de la
      Fase 1, teléfono obligatorio y empresa de la lista: hallazgo 47; conectar con novedad es 409:
      hallazgo 50).
- [x] Casos NO_RECIBIDO (adelantado de la Fase 8, sin dinero): `GET /admin/delivery-failures?status=`
      y `POST /admin/delivery-failures/:orderId/resolve` (nota + DELIVERY_FAILURE_RESOLVED).
- [x] Eventos de dominio después del commit (`delivery.courier-assigned`,
      `delivery.courier-unassigned`, `delivery.failed`) con un oyente que solo deja constancia en
      el log; las notificaciones llegaron en la Fase 8 (`NotificationsListener`).
- [x] Tablas `courier_company`, `courier`, `courier_incident` y `delivery` (migración generada
      `LogisticsSchema`); triggers de disponibilidad, de novedad y `updated_at`, y
      `ix_courier_incident_courier` DESC (`LogisticsTriggers`). Sin datos de referencia (§14).
- [x] Seeds: la empresa y los cuatro domiciliarios de `createSeed()`, con su posición como última
      conocida.
- [x] Pedidos de demostración en el seed: hechos en la Fase 7 (`seedDemoOrders`, solo `npm run seed`).
- [ ] Los pedidos creados antes de la Fase 6 no tienen `delivery` (el destino no se guardó en otra
      tabla): no se pueden asignar (409 `DELIVERY_MISSING`).

**Aceptación:** flujo completo checkout → asignación → recogida → entrega con QR; doble escaneo
simultáneo; dos checkouts simultáneos con un solo domiciliario; D-6, D-8 y D-4; aislamiento entre
domiciliarios y tokens por rol. **Cumplida** (`test/logistics.e2e-spec.ts`).

### Fase 7 · Pagos (L) · **terminada** (con simulador; Wompi sin verificar contra el sandbox)
- [x] Puerto `PaymentGateway` + adaptador **Wompi** (`WompiPaymentGateway`) + simulador **fake**
      (`FakePaymentGateway`), elegidos con `PAYMENT_GATEWAY`; `fake` está prohibido en producción y
      `wompi` exige las cuatro llaves al arrancar. Formatos tomados de docs.wompi.co; **no verificados
      contra el sandbox** (no hay llaves de prueba).
- [x] Cobro único por compra (D-9): `PaymentLifecycleHooks.ordersCreated` crea `order_payment` FOOD y
      DELIVERY en PENDING por pedido y un `payment_transaction` CHARGE (`gateway = 'WOMPI'`) por la
      suma de los totales calculados en el servidor. La respuesta del checkout (y `GET /checkouts/:id`)
      trae `payment.session`: llave pública, referencia (id del cobro), monto en centavos, moneda y
      firma de integridad, que sirven al widget y al checkout web (D-2).
- [x] `POST /webhooks/wompi` (público): firma (`signature.checksum` y `X-Event-Checksum`) y frescura
      (401 si fallan; 400 si el formato no es el esperado); monto y moneda deben coincidir con el cobro;
      idempotente (cobro bloqueado + transición condicional: duplicados y concurrentes se aplican una
      vez); transiciones inválidas (APPROVED → DECLINED) se ignoran y se registran; 200 a todo evento
      válido. Los eventos de Wompi no traen id propio: la clave natural es (referencia, estado).
- [x] Recaudo manual por compra (inconsistencia 46): `POST /admin/checkouts/:id/collection`
      (`{ reference }`, única sin distinguir mayúsculas) → `confirmed_by_user_id`, `confirmed_at` y
      aprueba los pagos de todos los pedidos; un webhook posterior es DUPLICATE. También
      `GET /admin/checkouts/pending-collection` y `GET /admin/checkouts/:id/payment`.
- [x] Reembolsos: un pedido rechazado o cancelado ya pagado deja un REFUND PENDING con `order_id`
      (sin llamar a la API de la pasarela); `GET /admin/refunds?status=` y
      `POST /admin/refunds/:id/execution` (`{ reference }`) lo registran como ejecutado y pasan los
      pagos del pedido a REFUNDED. Sin pago, los conceptos pendientes pasan a REJECTED (D-14).
- [x] Tarea programada (`@nestjs/schedule`, cada minuto): expira los CHARGE PENDING más viejos que
      `PAYMENT_PENDING_TTL` (VOIDED + `EXPIRED_DETAIL`) con un `UPDATE` condicional, seguro con varias
      instancias (D-12, D-13).
- [x] Consultas: el cliente ve `payment` (`food`, `delivery`) en sus pedidos y el cobro en su compra;
      restaurante y domiciliario no ven nada del cobro; el admin ve al pagador.
- [x] Simulador en desarrollo: `POST /dev/payments/checkouts/:id/events` (`{ status }`; cliente de la
      compra o SUPERADMIN; 404 con `PAYMENT_GATEWAY=wompi`) entra por el mismo camino que el webhook.
- [x] Tablas `order_payment` y `payment_transaction` (migración generada `PaymentsSchema`; triggers
      `updated_at` en `PaymentsTriggers`). Sin datos de referencia nuevos (WOMPI ya estaba sembrado).
- [x] Logs: se ocultan `Idempotency-Key` y `X-Event-Checksum`; nunca se registran el cuerpo del
      webhook, los secretos ni las llaves.
- [x] Seeds: tres pedidos de demostración (entregado y pagado con recaudo manual, en preparación
      pagado por webhook, pendiente de pago) con `seedDemoOrders`, solo desde `npm run seed`.
- [ ] Tokenización de tarjetas para la billetera: **pendiente de D-11** (provisional: sin billetera;
      no existe `saved_payment_method` ni `payment_transaction.saved_payment_method_id`).
- [ ] Verificar el adaptador de Wompi contra el sandbox (firma de integridad, eventos, consulta de
      transacciones) cuando haya llaves de prueba.
- [ ] Reintento de pago de una compra rechazada o expirada desde el frontend (D-16).

**Aceptación:** checkout → webhook APPROVED → todos los pedidos aprobados; duplicados y concurrentes
una vez; firma inválida 401; monto o referencia distintos sin cambios; recaudo manual y webhook sin
duplicar; referencia repetida 409; cancelación pagada → REFUND, no pagada → REJECTED; expiración;
solo SUPERADMIN cobra. **Cumplida con el simulador** (`test/payments.e2e-spec.ts`).

### Fase 8 · Finanzas, reseñas, notificaciones y administración (L) · **terminada** (D-17 a D-27 provisionales, ver §9)

**Parte A: finanzas, configuración, proveedores, promociones, liquidaciones y administración.**
- [x] Finanzas del proveedor: `GET /restaurant/me/finance` y `GET /courier/me/finance` (`FinancePanel`):
      bruto, comisión y neto de los pedidos con `finances_posted_at` (porcentaje histórico de cada uno),
      neto pendiente (sin pago registrado) y pagado (`provider_payout`), y la lista paginada con el
      estado de pago (PENDING, AUTHORIZED, PAID).
- [x] `GET /admin/metrics?restaurantId=`: pedidos activos, restaurantes activos, "Ingreso plataforma"
      (comisiones − descuentos de Corrientazo de los pedidos consolidados) y entregados, cancelados,
      rechazados y no recibidos, como el panel del admin.
- [x] Configuración: `GET/POST /admin/commission-rules` (solo inserción; la nueva rige desde ya para
      proveedores y pedidos nuevos, general o por ciudad) y CRUD de `/admin/delivery-fee-tiers` (límites
      positivos y únicos, tarifas enteras ≥ 0; la tabla general no queda vacía, D-21).
- [x] Proveedores: `GET/POST/PATCH /admin/restaurants` (RN-31: usuario por invitación de la Fase 1,
      comisión por defecto vigente en la ciudad, tres servicios inactivos, coordenadas marcadas por el
      admin; sin geocodificar, D-3, y sin copiar las de otro restaurante, hallazgo 48). `PATCH` de la
      comisión (restaurante y domiciliario: solo pedidos futuros) y suspensión del restaurante.
      `GET/PUT /admin/{restaurants|couriers}/:id/payout-account` (beneficiario Wompi + cuenta
      enmascarada; desactiva la anterior en la misma transacción; sin máscara es 400, D-17). El alta de
      domiciliarios (Fase 6) ya copiaba la comisión vigente: se comprobó.
- [x] Promociones de Corrientazo: `GET/POST/PATCH /admin/platform-promotions` (vigencia, pausar o
      activar). Cuál aplica a un pedido sigue en `platformDiscountFor` (`settlement.ts`).
- [x] Liquidaciones (`PayoutService` y `payoutReadiness` puro en `finance/payouts/payout-rules.ts`):
      `GET /admin/payouts?status=PENDING|PAID`, `GET /admin/orders/:id/payouts`,
      `POST /admin/orders/:id/delivery-review` (DELIVERY_REVIEWED), `POST …/payouts/:beneficiary/authorize`
      (copia cuenta, monto y comisión; PAYOUT_AUTHORIZED) y `POST …/paid` (`{ wompiReference }`, única sin
      distinguir mayúsculas; PAYOUT_PAID). Pedido bloqueado `FOR UPDATE`, `uq_provider_payout_order` y
      `UPDATE … WHERE paid_at IS NULL`: dos autorizaciones o dos pagos simultáneos se aplican una vez.
      No se liquida un NO_RECIBIDO (D-4) ni un pedido con REFUND (D-18). No mueve dinero.
- [x] Admin: `GET /admin/orders?restaurantId=&status=` (un estado o ACTIVE), `GET /admin/users`,
      `PATCH /admin/users/:id/status` (suspender corta el acceso en la siguiente petición y revoca los
      refresh tokens; ni a sí mismo ni al último superadmin activo) y `POST /admin/users/superadmins`.
- [x] Tablas `payout_account` y `provider_payout` (migración generada `FinanceSchema`; índice
      `lower(wompi_reference)` y triggers en `FinanceTriggers`). `v_current_commission_rule` ya existía.
- [x] Seeds: cuentas vinculadas de r1 y d1 (`createSeed()`); el pedido entregado de demostración queda
      con finanzas consolidadas y entrega corroborada, listo para liquidar, como `demoPayableOrder` (sin
      liquidaciones: el frontend no siembra ninguna).

**Parte B: reseñas, notificaciones y endurecimiento acotado.**
- [x] Reseñas (`ReviewsService`, `review-rules.ts` puro): `POST /orders/:id/review` (solo DELIVERED del
      propio cliente; otro cliente 404, no entregado 409; una por pedido con `uq_review_order`, 409 también
      con dos envíos simultáneos), `GET /orders/:id/review`, `GET /restaurants/:id/reviews` y
      `GET /products/:id/reviews` (públicas, paginadas, solo visibles, autor abreviado, D-24).
- [x] Fotos (hasta 3): subida directa a S3/MinIO con URL firmada (`POST /reviews/photo-uploads`: tipo y
      tamaño exactos firmados; clave `reviews/<usuario>/<uuid>.<ext>`). Al crear la reseña se verifica
      con HEAD que el objeto exista, sea del cliente, tenga el tipo firmado, pese ≤ 8 MB y no esté en otra
      reseña (422 `INVALID_REVIEW_PHOTO`). Lectura con URL firmadas de vida corta. Puerto
      `ObjectStorage` con el adaptador `S3ObjectStorage` (`@aws-sdk/client-s3` y
      `s3-request-presigner`); la API crea el bucket al arrancar (`S3_CREATE_BUCKET`), lo que cierra el
      pendiente de la Fase 0.
- [x] Restaurante: `GET /restaurant/me/reviews`, respuesta única y reporte (y retirarlo), solo de sus
      pedidos (otro restaurante 404). Admin: cola `GET /admin/reviews?status=REPORTED|HIDDEN|ALL`,
      `POST …/hide` y `POST …/restore` (D-25). Cada cambio es un `UPDATE … WHERE <estado esperado>`.
- [x] Calificación: `v_restaurant_rating` (solo visibles) en el catálogo, el detalle del restaurante y
      `/restaurant/me`; la del producto, de los pedidos que lo incluyen (hallazgo 22).
- [x] Notificaciones (`NotificationsListener`, después del commit; un fallo se registra en el log y no
      revierte nada): pedido nuevo → restaurante; cambios de estado → cliente (y el restaurante si otro
      cancela, hallazgo 8); asignación y liberación → domiciliario (D-6); NO_RECIBIDO → cliente,
      restaurante y superadmins; pago aprobado o no aprobado → cliente (evento nuevo
      `payment.checkout-not-approved`); liquidación pagada → proveedor (evento nuevo
      `finance.payout-paid`). Textos del frontend donde existen (D-26). `GET /notifications` (paginado,
      `unreadCount`), `GET /notifications/unread-count`, `POST /notifications/:id/read` (idempotente) y
      `POST /notifications/read-all`. Sin push, correo ni websockets (ADR: fuera de alcance).
- [x] Rate limiting por IP y por usuario (`RateLimitModule`, `@RateLimit('sensitive')`): checkout, QR de
      recogida y entrega, crear reseña, URL de subida y webhook (solo IP). Límites configurables
      (`SENSITIVE_THROTTLE_*`). `TRUST_PROXY` para la IP real detrás de un proxy.
- [x] Tablas `review`, `review_photo` y `notification` (migración generada `ReviewsNotificationsSchema`);
      `trg_review_updated_at`, `ix_notification_user` DESC y `v_restaurant_rating` en
      `ReviewsNotificationsTriggers`.
- [x] Seeds: la reseña de Camila de `createSeed()` (rv3, con respuesta) en el pedido entregado y avisos
      coherentes de los tres pedidos de demostración (solo `npm run seed`).
- [ ] Casos NO_RECIBIDO: `GET /admin/delivery-failures` y `POST …/resolve` ya existen (Fase 6, solo
      registran la revisión); falta lo que decida D-4 sobre el dinero.
- [ ] No se hizo (decidido): **RLS** en PostgreSQL. La autorización por propiedad vive en los servicios
      y está probada; RLS exigiría fijar el usuario por transacción (`SET LOCAL`) en cada consulta. Queda
      como opción futura. **`pg_trgm` + `unaccent`**: la búsqueda ya ignora mayúsculas y tildes
      (`translate(lower(…))`, Fase 3); `pg_trgm` solo aportaría un índice para `LIKE '%…%'`, que con
      el volumen actual no hace falta. Se agrega cuando la búsqueda lo pida.
- [ ] Pendientes: limpiar las fotos subidas que nunca se usaron y las de reseñas ocultas (regla de
      ciclo de vida del bucket, D-27); contadores del rate limiting compartidos (Redis) si hay varias
      réplicas. (La subida de imágenes de restaurante, productos y promociones quedó en la Fase 9.)

### Fase 9 · Integración con el frontend (M)
- [x] Huecos de la API que encontró la integración (D-28 a D-32 provisionales, ver §9): login sin
      bloquear a los usuarios detrás del intermediario de Next (IP real con `X-Proxy-Secret`, límite
      por correo + IP solo para fallos, `Retry-After`); menú al gusto público por restaurante;
      destino en el detalle del pedido; `GET /products?restaurantId=`; perfil editable del
      restaurante (hallazgo 26); subida de imágenes del catálogo al bucket; `allowedTransitions`;
      tipos de OpenAPI y esquema de error común.
- [ ] Cliente HTTP tipado (generado desde OpenAPI) en el frontend.
- [ ] Reemplazar `loadState`, `saveState` y `commit(...)` por llamadas a la API, módulo por módulo
      (primero auth, luego el catálogo, el carrito, el checkout y los paneles).
- [ ] Ajustar el frontend a los cambios del modelo: servicio + tipo de producto, opciones del
      menú al gusto, ciudades desde la API, `Idempotency-Key` en el checkout, nota visible para el restaurante,
      corroboración del recaudo por compra, teléfono y empresa en el alta de domiciliarios.
- [ ] Generar la imagen QR en el navegador (quitar `api.qrserver.com`, inconsistencia 45).
- [ ] Reemplazar `lib/tracking.ts` (`localStorage`) por los endpoints de ubicación.
- [ ] Eliminar los datos de demostración del bundle y la opción "Restablecer demostración".

### Fase 10 · Salida a producción (M)
- [ ] Infraestructura: PostgreSQL gestionado con backups y PITR, almacenamiento de objetos, gestor de secretos.
- [ ] Roles de BD separados (`corrientazo_migrator` y `corrientazo_app` sin DDL).
- [ ] Observabilidad: métricas (latencia, errores, checkouts fallidos), alertas, trazas.
- [ ] Pruebas de carga del checkout y de la cola del restaurante.
- [ ] Revisión de seguridad (OWASP ASVS nivel 2) y de privacidad (Ley 1581 de 2012, Habeas Data, Colombia).

## 6. Dependencias entre fases

```mermaid
flowchart LR
    F0[0 Fundaciones] --> F1[1 Identidad]
    F1 --> F2[2 Restaurantes y horarios]
    F2 --> F3[3 Catálogo]
    F3 --> F4[4 Cuenta y carrito]
    F4 --> F5[5 Checkout y pedidos]
    F2 --> F6[6 Logística]
    F6 --> F5
    F5 --> F7[7 Pagos]
    F5 --> F8[8 Finanzas, reseñas, notificaciones, admin]
    F7 --> F8
    F8 --> F9[9 Integración frontend]
    F9 --> F10[10 Producción]
```

La logística (fase 6) se puede desarrollar en paralelo con el catálogo (fases 3 y 4), porque el
checkout necesita `DispatchService` listo.

## 7. Estrategia de pruebas

| Nivel | Qué cubre | Herramienta |
|---|---|---|
| Unitarias | Máquina de estados, disponibilidad horaria (zona horaria y bordes), tarifa por tramos con sustitución por ciudad, puntaje de asignación, cálculo de comisiones y descuentos de plataforma (igual a `settlementFor` y `platformDiscountFor`), validación de QR, requisitos de liquidación | Vitest |
| Integración | Repositorios contra PostgreSQL real: restricciones, triggers, columnas generadas, índices únicos parciales | Vitest + Testcontainers |
| E2E | Flujos completos por rol: registro → carrito → checkout → aceptar → preparar → QR de recogida → QR de entrega → reseñar → corroborar → autorizar → pagar; cancelación; NO_RECIBIDO; novedad; QR de otro pedido o de otra etapa rechazado | Supertest |
| Concurrencia | Última unidad de stock; doble checkout con la misma clave; transiciones simultáneas; doble escaneo de QR; doble autorización o registro de pago | Vitest + `Promise.all` |
| Contrato | OpenAPI ↔ cliente del frontend | Generador + typecheck del frontend |

Meta de cobertura: 90 % en los servicios de dominio (`ordering`, `logistics`, `payments`) y 70 % global.

## 8. Riesgos

| Riesgo | Impacto | Mitigación |
|---|---|---|
| Distancias en línea recta (D-3 provisional) | La distancia real por calles es mayor: tarifa algo baja | Puerto `DistanceService`; pasar a Google Routes u OSRM cambiando el adaptador |
| Integración con Wompi (sandbox, firmas, webhook) | Retrasa la fase 7 | Puerto `PaymentGateway` + adaptador fake desde la fase 5; corroboración manual como respaldo |
| Frecuencia de actualizaciones GPS | Carga de escritura en `courier` | Limitar a una actualización cada 10-15 s por domiciliario; mover a Redis si crece |
| Reglas de negocio no definidas (NO_RECIBIDO, descuentos, rechazo de asignación) | Retrabajo | Lista de decisiones pendientes (sección 9) antes de la fase 5 |
| Zona horaria en horarios y programación | Pedidos aceptados fuera de franja | Toda la lógica horaria en `America/Bogota` con pruebas de bordes |
| Migración del frontend muy acoplada al estado global | Integración larga | Integrar módulo a módulo detrás de una capa de servicios |

## 9. Decisiones pendientes antes de implementar

| Id | Pregunta | Fase |
|---|---|---|
| D-1 | ¿Repositorio separado `corrientazo-api` o monorepo (pnpm workspaces) con el frontend? | 0 |
| ~~D-2~~ | **Resuelta: Wompi** (el frontend ya lo usa). Queda por confirmar si se usa el widget o el checkout web, y si se tokenizan tarjetas. **Implementado provisionalmente:** el backend solo prepara lo que necesitan los dos (referencia, monto en centavos, moneda, firma de integridad y llave pública en `payment.session`); no impone ninguno. Tokenización: ver D-11 | 7 |
| ~~D-3~~ | **Resuelta provisionalmente: línea recta (haversine) detrás de un puerto** (`DistanceService`). La dirección guarda latitud y longitud que envía el frontend; sin geocodificación. Queda abierto pasar a distancias por ruta (Google Routes con clave de servidor u OSRM propio): solo cambia el adaptador | 4 |
| D-4 | ¿Qué pasa con el pago y el inventario en un NO_RECIBIDO? ¿Quién asume el costo? **Pendiente; implementado provisionalmente:** no se mueve nada automáticamente (sin reembolso, sin devolver inventario, sin `finances_posted_at`, sin tocar pagos). El caso queda pendiente de revisión (`delivery.failed_at` sin `failure_resolved_at`); el admin lo ve en `GET /admin/delivery-failures` y lo marca revisado con una nota (`POST …/resolve`, evento DELIVERY_FAILURE_RESOLVED). Quién asume el costo y el movimiento de dinero quedan para las Fases 7 y 8. Código: `CourierDeliveriesService.fail` y `DeliveryFailuresService` (`src/modules/logistics/`) | 6 |
| D-5 | ¿El domiciliario puede rechazar una asignación? **Pendiente; implementado provisionalmente:** no puede (como el frontend, hallazgo 7). Si no puede hacer el pedido, reporta una novedad (`POST /courier/me/incidents`, lo desconecta) y el admin reasigna (`PUT /admin/orders/:id/courier`). Reportar la novedad no retira sus pedidos. Código: `CourierDeliveriesService.accept` | 6 |
| ~~D-6~~ | **Resuelta: sí.** Al rechazar o cancelar se devuelve el stock una sola vez, se libera la entrega y se avisa al domiciliario asignado (lo que depende de domiciliarios llega en la Fase 6 por `OrderLifecycleHooks` y `order.status-changed`) | 5 |
| ~~D-7~~ | **Resuelta por el frontend:** la comisión se calcula antes del descuento y el descuento de plataforma sale de ella | 5 |
| ~~D-10~~ | **Resuelta: fecha de la compra** (en Bogotá), también en pedidos programados, para las promociones de Corrientazo y las del restaurante. La cotización muestra los mismos descuentos que aplica el checkout | 5 |
| D-11 | ¿Se conserva la billetera de tarjetas si el checkout ya no la usa? **Pendiente; implementado provisionalmente:** sin billetera ni tokenización. No existen `saved_payment_method`, `checkout.saved_payment_method_id` ni `payment_transaction.saved_payment_method_id` (divergencia documentada con schema.sql) | 7 |
| D-8 | ¿El admin puede asignar un domiciliario no disponible o con novedad? **Pendiente; implementado provisionalmente:** no. `PUT /admin/orders/:id/courier` responde 409 `COURIER_UNAVAILABLE` (fuera de línea o cuenta suspendida), `COURIER_HAS_INCIDENT` o `COURIER_OTHER_CITY`. Conectar a un domiciliario con novedad también es 409 (`trg_courier_availability_guard` lo respalda). Código: `CourierAssignmentService` (`src/modules/logistics/admin/`) | 6 |
| D-9 | ¿Se cobra el domicilio en el mismo cobro que la comida (`deliveryPaidWithFood`)? **Pendiente; implementado provisionalmente:** sí, un solo cobro por compra (comida + domicilio de todos sus pedidos), como el frontend (`deliveryPaidWithFood: true` en `createSeed()`, y `recordWompiCollection` aprueba los dos conceptos juntos). Código: `PaymentLedger.openForOrders` (`src/modules/payments/payment-ledger.service.ts`) | 7 |
| D-12 | ¿Qué pasa con los pedidos y el inventario cuando un cobro expira o la pasarela lo rechaza? El frontend no lo define (no tiene expiración ni rechazo de pagos). **Pendiente; implementado provisionalmente:** solo se marca la transacción (expirada: VOIDED con `EXPIRED_DETAIL`; rechazada: DECLINED o ERROR). Los pedidos, el inventario y los `order_payment` no se tocan, y el admin los ve en `GET /admin/checkouts/pending-collection` (`expired: true`). El restaurante puede seguir confirmando (ver D-15). Tiempo: `PAYMENT_PENDING_TTL`, provisional **1h**. Código: `PaymentExpiryTask` (`src/modules/payments/payment-expiry.task.ts`) y `PaymentWebhookService` | 7 |
| D-13 | ¿Qué se hace si el dinero llega después (un APPROVED tras un rechazo, una expiración o la cancelación del pedido)? **Pendiente; implementado provisionalmente:** el dinero manda: APPROVED gana sobre PENDING, DECLINED, ERROR y VOIDED (nunca al revés). Los pedidos ya rechazados o cancelados quedan APPROVED y con un REFUND pendiente. Lo mismo con el recaudo manual. Código: `chargeTransition` (`src/modules/payments/payment-state.ts`) y `PaymentLedger.approveCharge` | 7 |
| D-14 | `order_payment` no tiene estado CANCELLED: ¿cómo queda el cobro de un pedido rechazado o cancelado antes de pagarse? ¿Quién ejecuta los reembolsos? **Pendiente; implementado provisionalmente:** los conceptos PENDING pasan a REJECTED (no se cobrarán), con quien rechazó o canceló en `status_changed_by_user_id` y un evento PAYMENT_STATUS_CHANGED. El CHARGE de la compra no se toca (puede cubrir otros pedidos vivos; si nadie paga, expira). Si ya se pagó: REFUND pendiente; el admin lo ejecuta fuera del sistema y lo registra (`POST /admin/refunds/:id/execution`); no se llama a la API de reembolsos. Código: `PaymentLedger.orderReleased` y `PaymentAdminService.executeRefund` | 7 |
| D-15 | ¿El restaurante puede confirmar un pedido cuyo pago no está aprobado? ¿Qué antigüedad máxima se acepta en un evento de Wompi (reintenta hasta 24 h después y no está documentado si conserva el `timestamp` original)? **Pendiente; implementado provisionalmente:** el restaurante puede confirmar sin pago aprobado, como el frontend (no lo condiciona), y no ve el estado del cobro; `PAYMENT_WEBHOOK_MAX_AGE` = **25h**. Código: `OrderTransitionsService` (sin cambios) y `WompiFormatGateway.parseEvent` | 7 |
| D-16 | ¿Cómo reintenta el cliente el pago de una compra rechazada o expirada? Wompi podría aceptar otro intento con la misma referencia. **Pendiente; implementado provisionalmente:** no hay reintento: `payment.session` solo sale mientras el cobro está PENDING; si después llega un APPROVED con la misma referencia, se acepta (D-13). Código: `CheckoutPaymentsService.forCheckout` | 7 |
| D-17 | ¿Cómo se valida que la cuenta vinculada esté enmascarada? El frontend solo exige `•` o `*` (`/[•*]/`). **Pendiente; implementado provisionalmente:** además de la máscara, a lo sumo **cuatro dígitos visibles** en total, para que nunca se guarde un número completo con un asterisco; si no, 400. Código: `isMaskedDestination` (`src/modules/finance/payouts/payout-rules.ts`) | 8 |
| D-18 | ¿Se liquida a los proveedores un pedido con reembolso? El frontend no lo contempla. **Pendiente; implementado provisionalmente:** no: con cualquier transacción REFUND del pedido (pendiente o ejecutada) la autorización es 409 `PAYOUT_NOT_READY` (`REFUND_INVOLVED`). Registrar el pago de algo ya autorizado no se bloquea (el admin ya pagó en Wompi). Junto con D-4: un NO_RECIBIDO nunca llega a DELIVERED y no se liquida. Código: `payoutReadiness` | 8 |
| D-19 | ¿Qué cobro hay que corroborar para liquidar? El frontend mira `foodPaymentStatus` para los dos proveedores. **Pendiente; implementado provisionalmente:** los dos conceptos del pedido (comida y domicilio) APPROVED, para cualquiera de los dos proveedores (con D-9 se cobran juntos). Código: `PayoutService.contexts` (`src/modules/finance/payouts/payout.service.ts`) | 8 |
| D-20 | ¿Qué pasa con los pedidos en curso al suspender un domiciliario, un restaurante o su cuenta? **Pendiente; implementado provisionalmente:** nada automático: la suspensión corta el acceso (y el restaurante deja de recibir pedidos), pero las entregas asignadas y los pedidos abiertos siguen como están; el admin reasigna (`PUT /admin/orders/:id/courier`) o gestiona. Código: `UsersService.setActive` y `AdminRestaurantsService.update` | 8 |
| D-21 | ¿Se pueden borrar tramos de la tarifa? **Pendiente; implementado provisionalmente:** sí (como el frontend, que reemplaza la lista; ningún pedido los referencia: copian la tarifa), salvo el último de la tabla general (409 `LAST_FEE_TIER`). Código: `FinanceConfigService.deleteTier` (`src/modules/finance/admin/finance-config.service.ts`) | 8 |
| D-22 | ¿Quién ve los eventos de liquidación en la historia del pedido? El frontend los muestra a todos. **Pendiente; implementado provisionalmente:** PAYOUT_AUTHORIZED y PAYOUT_PAID (montos y referencias de Wompi) solo los ve el admin; DELIVERY_REVIEWED sí aparece al cliente y al restaurante. Código: `ADMIN_ONLY_EVENTS` (`src/modules/ordering/orders/order.mapper.ts`) | 8 |
| D-23 | ¿Hay un plazo para reseñar un pedido entregado? ¿Se puede editar o borrar una reseña? El frontend no pone plazo ni deja editar. **Pendiente; implementado provisionalmente:** sin plazo; una reseña por pedido que no se edita ni se borra (la respuesta del restaurante tampoco). Código: `reviewBlock` (`src/modules/reviews/review-rules.ts`) y `ReviewsService.create` | 8 |
| D-24 | ¿Qué dato del cliente se muestra en las reseñas públicas? El frontend muestra el nombre completo. **Pendiente; implementado provisionalmente:** en público, nombre e inicial del apellido ("Camila R."); el restaurante (en su panel) y el admin ven el nombre completo y el número de pedido. Código: `publicReviewerName` (`src/modules/reviews/review-rules.ts`) y `ReviewPresenter` | 8 |
| D-25 | ¿Cómo es el ciclo de reporte y moderación? El frontend solo marca `reported` y nadie modera. **Pendiente; implementado provisionalmente:** el restaurante reporta (o retira el reporte) mientras el admin no lo haya revisado; el admin oculta (sale del público y de la calificación) o mantiene visible (`restore`, que también vuelve a mostrar una oculta); las dos fijan `moderated_*`. Ya moderada, no se vuelve a reportar (409 `REVIEW_ALREADY_MODERATED`). El admin puede ocultar sin reporte previo. El restaurante puede responder una oculta; el cliente ve la suya con `hidden: true`. No se avisa a nadie de la moderación. Código: `ReviewModerationService` (`src/modules/reviews/review-moderation.service.ts`) | 8 |
| D-26 | ¿Qué avisos llegan a quién y con qué texto, donde el frontend no los tiene? **Pendiente; implementado provisionalmente:** nadie recibe aviso de lo que hizo él mismo; si otro cancela, también el restaurante ("COR-x: Cancelado"); liberación del domiciliario: "Ya no tienes asignado el pedido COR-x."; pago: "COR-x: pago aprobado." / "COR-x: el pago no fue aprobado." (DECLINED, VOIDED o ERROR de la pasarela; la expiración no avisa); liquidación: "COR-x: Corrientazo registró el pago de tu liquidación." (sin monto ni referencia). NO_RECIBIDO solo por `delivery.failed` (sin duplicar el cambio de estado). Sin avisos de reseñas, respuestas ni moderación, y sin política de retención. Código: `NotificationMessages` y `statusChangeRecipients` (`src/modules/notifications/notification-messages.ts`) y `NotificationsListener` | 8 |
| D-27 | ¿Qué se hace con las fotos subidas que no terminan en una reseña, y con las de reseñas ocultas? ¿Se valida el contenido? El frontend reducía la foto a 1200 px en JPEG. **Pendiente; implementado provisionalmente:** no se borran (sin regla de ciclo de vida); solo se valida el tipo y el tamaño firmados (HEAD), sin revisar el contenido ni redimensionar; el bucket es privado y las fotos se leen solo con URL firmadas (10 min). Código: `ReviewsService.verifyPhotos` (`src/modules/reviews/reviews.service.ts`) y `S3ObjectStorage` (`src/common/storage/s3-object-storage.ts`) | 8 |
| D-28 | ¿Cómo se limita el login sin bloquear a los usuarios que llegan por el intermediario de Next (todos con la misma IP)? **Pendiente; implementado provisionalmente:** IP real del cliente solo con `X-Proxy-Secret` = `TRUSTED_PROXY_SECRET` (última IP de `X-Forwarded-For`) o con `TRUST_PROXY`; por IP, 100 por minuto en login y otros 100 en forgot; fallos de credenciales por correo + IP, 5 en 15 min (un acierto reinicia; bloqueado, también se rechaza la contraseña correcta); forgot por correo + IP, 5 en 15 min. Sin bloqueo global de la cuenta (para no permitir que un atacante bloquee a la víctima desde todas partes), sin CAPTCHA y en memoria (una instancia). Código: `LoginAttemptsService` (`src/modules/identity/auth/login-attempts.ts`), `RateLimitModule` (`src/common/rate-limit/rate-limit.module.ts`) y `clientIpMiddleware` (`src/common/http/client-ip.ts`) | 9 |
| D-29 | ¿En qué orden y con qué reglas se muestra el menú al gusto público? **Pendiente; implementado provisionalmente:** solo opciones activas de restaurantes activos en ciudades activas (404 si no); por servicio, grupo (`sort_order`) y nombre, como el carrito (no hay columna de orden por opción; el frontend usaba el orden de su arreglo). No se filtra por si el servicio del restaurante está activo ni por horario: eso lo avisa la cotización. Código: `CustomMenuService.listPublic` (`src/modules/catalog/custom-menu/custom-menu.service.ts`) | 9 |
| D-30 | ¿Qué puede editar el restaurante de su perfil (hallazgo 26)? **Pendiente; implementado provisionalmente:** nombre, descripción, imagen, sector público, dirección operativa y coordenadas (juntas), además de las reglas de programación. El slug no cambia al renombrar (los enlaces `/restaurante/:slug` siguen sirviendo); la ciudad, el estado, la comisión y el dueño siguen siendo del admin. Las coordenadas nuevas solo afectan las cotizaciones y pedidos futuros (los pedidos guardan su distancia). Sin geocodificación (D-3) ni aprobación del admin. Código: `RestaurantsService.updateProfile` (`src/modules/restaurants/restaurants.service.ts`) y `UpdateRestaurantProfileDto` | 9 |
| D-31 | ¿Cómo se guardan y sirven las imágenes del catálogo? **Pendiente; implementado provisionalmente:** `image_url` guarda una URL externa (como hoy) o una clave `restaurants/<id>/<restaurant\|product\|promotion>/<uuid>.<ext>` del bucket privado; JPG, PNG o WebP de máximo 8 MB, verificados con HEAD al guardar; al leer, URL firmada de 12 h (`S3_IMAGE_URL_TTL`). No se valida el contenido, no se redimensiona y no se borran las imágenes reemplazadas o sin usar (igual que D-27). El `target` solo organiza la clave: una imagen subida como PRODUCT se puede usar en la promoción del mismo restaurante. Código: `RestaurantImagesService` (`src/modules/restaurants/images/restaurant-images.service.ts`) e `image-keys.ts` | 9 |
| D-32 | ¿Quién ve el destino del pedido? **Pendiente; implementado provisionalmente:** el cliente, con coordenadas; el restaurante, solo el texto (etiqueta, dirección, sector y referencia), porque el frontend le mostraba `addressSnapshot`; el domiciliario asignado, con coordenadas (ya estaba). Se lee de la copia en `delivery`, no de la dirección actual. Código: `toCustomerOrderDetail` y `toRestaurantOrderDetail` (`src/modules/ordering/orders/order.mapper.ts`) | 9 |

## 10. Definición de terminado (por historia)

- Endpoint documentado en Swagger, con DTOs validados y errores con `code` estable.
- Autorización por rol y por propiedad probada (casos positivos y negativos).
- Pruebas unitarias y e2e en verde en CI.
- Migración incluida si cambia el esquema (generada desde las entidades y revisada contra `schema.sql`; nunca `synchronize`), `npm run migration:check` sin cambios y `docs/database` actualizado.
- Eventos de dominio y notificaciones emitidos después del commit.
- Sin datos sensibles en los logs (contraseñas, tokens de sesión, tokens QR, ubicaciones, referencias de cuentas).

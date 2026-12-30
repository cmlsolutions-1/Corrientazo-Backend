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
      instancias (D-12, D-13). **Reemplazada en la Fase 11** por `CheckoutExpiryTask`
      (`src/modules/ordering/checkout/checkout-expiry.task.ts`), que además cancela los pedidos.
- [x] Consultas: el cliente ve `payment` (`food`, `delivery`) en sus pedidos y el cobro en su compra;
      el domiciliario no ve nada del cobro; el admin ve al pagador. Desde la Fase 11 el restaurante ve
      solo si está pagado (D-15).
- [x] Simulador en desarrollo: `POST /dev/payments/checkouts/:id/events` (`{ status }`; cliente de la
      compra o SUPERADMIN; 404 con `PAYMENT_GATEWAY=wompi`) entra por el mismo camino que el webhook.
- [x] Tablas `order_payment` y `payment_transaction` (migración generada `PaymentsSchema`; triggers
      `updated_at` en `PaymentsTriggers`). Sin datos de referencia nuevos (WOMPI ya estaba sembrado).
- [x] Logs: se ocultan `Idempotency-Key` y `X-Event-Checksum`; nunca se registran el cuerpo del
      webhook, los secretos ni las llaves.
- [x] Seeds: tres pedidos de demostración (entregado y pagado con recaudo manual, en preparación
      pagado por webhook, pendiente de pago) con `seedDemoOrders`, solo desde `npm run seed`.
- [ ] Tokenización de tarjetas para la billetera: **D-11 decidido (sí se conserva)**; se hace en la
      Fase 11, bloque D.
- [ ] Verificar el adaptador de Wompi contra el sandbox (firma de integridad, eventos, consulta de
      transacciones) cuando haya llaves de prueba.
- [x] Reintento de pago de una compra rechazada dentro de la hora (D-16): backend en la Fase 11,
      bloque A (`POST /checkouts/:id/payment-attempts`). Falta usarlo desde el frontend.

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

### Fase 11 · Decisiones de negocio del 2026-12-30 (L)

Aplica las respuestas de negocio a las decisiones D-x (§9). Cuatro bloques, en este orden: cada uno
depende del anterior o de algo externo.

#### Bloque A · Pagos, pedidos y ajustes pequeños · **terminado**
- [x] D-12: `CheckoutExpiryTask` (cada minuto). Pasada la hora desde la creación de la compra
      (`PAYMENT_PENDING_TTL`, 1h), sin ningún cobro aprobado: anula el intento PENDING (VOIDED +
      `EXPIRED_DETAIL`), cancela los pedidos PENDING (actor NULL, "Cancelado (el pago no se aprobó a
      tiempo)") y devuelve el inventario una vez. Cada compra en su transacción, con bloqueo de la
      compra, los cobros y los pedidos: dos pasadas a la vez no cancelan ni devuelven dos veces. Un
      rechazo de la pasarela no cancela nada (se puede reintentar). Solo se avisa al cliente.
- [x] D-16: `POST /checkouts/:id/payment-attempts` (cliente dueño; `Idempotency-Key` UUID
      obligatoria; 201 nuevo, 200 repetición). Abre otro CHARGE con referencia nueva por la suma de
      los pedidos (recalculada en el servidor). 409 `PAYMENT_ALREADY_APPROVED`, `PAYMENT_EXPIRED`
      (haz una compra nueva), `PAYMENT_STILL_PENDING` (hay un intento abierto) o
      `PAYMENT_RETRY_ORDERS_CLOSED` (algún pedido ya se rechazó o canceló: el monto ya no cuadra).
      Varios CHARGE por compra; el plazo es el de la compra, no el del intento. Si dos intentos llegan
      aprobados, el segundo queda como REFUND pendiente sin pedido (`reason: DUPLICATE_CHARGE`).
- [x] D-15: solo Wompi (`channel = GATEWAY`; otro medio es 422 `PAYMENT_METHOD_UNAVAILABLE`). El
      restaurante no puede pasar a CONFIRMED ni PREPARING sin los dos conceptos APPROVED: 409
      `ORDER_PAYMENT_PENDING` (gancho `beforeStatusChange` de `OrderLifecycleHooks`, dentro de la
      transacción). Ve `payment: { status, label }` ("Esperando pago", "Pagado", "Sin pago",
      "Reembolsado") y `allowedTransitions` sin CONFIRMED mientras no esté pagado. El aviso de pedido
      nuevo le llega al aprobarse el pago, no al crearse. Recaudo manual y 25 h de webhook, sin cambios.
- [x] D-13 (verificado con e2e): el dinero que llega a una compra expirada o cancelada no reactiva
      los pedidos; queda un REFUND pendiente por pedido.
- [x] D-5: `POST /courier/me/deliveries/:orderId/reject` (`{ reason }`, 3–300; 204). Solo antes de
      aceptar (después: 409 `ASSIGNMENT_REJECT_NOT_ALLOWED`, se reporta una novedad). Guarda la
      constancia (`delivery_assignment_rejection`, solo inserción) y un evento ASSIGNMENT_REJECTED
      (solo admin) y reasigna con las mismas reglas de candidatos del checkout, excluyendo a todos los
      que ya rechazaron ese pedido. Si no hay nadie, queda sin domiciliario y se avisa a los
      superadmins. `GET /admin/orders/:id/assignment-rejections` lista quién, cuándo y por qué.
- [x] D-20: suspender una cuenta (`PATCH /admin/users/:id/status`) o un restaurante
      (`PATCH /admin/restaurants/:id`) no cancela nada; si tiene pedidos en curso, los superadmins
      reciben un aviso con sus números.
- [x] D-22 (verificado): el cliente no ve liquidaciones; cada proveedor solo las suyas.
- [x] D-29: `activeMealServices` en `GET /restaurants`, `GET /restaurants/:slug` y
      `GET /restaurant/me`; el menú al gusto público solo trae grupos de servicios activos.
- [x] D-26: aviso al restaurante por cada reseña nueva.
- [x] Imágenes: se revisa el contenido real (firma JPG, PNG o WebP de los primeros bytes) de las
      fotos de reseñas y de las imágenes del catálogo y del perfil; si no coincide, 422 con
      `INVALID_CONTENT`.
- Migraciones: `AssignmentRejections` (generada) y `AssignmentRejectionTriggers` (manual: trigger de
  solo inserción, índice DESC y `ck_order_event_type` con ASSIGNMENT_REJECTED).
- **Cambios que rompen el contrato del frontend:** el restaurante recibe 409 `ORDER_PAYMENT_PENDING`
  al confirmar sin pago; `RestaurantOrderSummaryDto`/detalle tienen `payment` nuevo y
  `allowedTransitions` filtradas; el aviso "Nuevo pedido" llega al aprobarse el pago;
  `CheckoutPaymentDto.transactionId` cambia con cada intento, `expiresAt` sale de la compra y hay
  `attempts` y `retryAllowed`; `AdminRefundDto.order` puede ser `null` y tiene `reason`;
  `GET /admin/checkouts/pending-collection` da una fila por compra (el último intento); las compras
  sin pago se cancelan a la hora; tipo de evento nuevo ASSIGNMENT_REJECTED (solo admin); motivo
  `INVALID_CONTENT` en `INVALID_REVIEW_PHOTO` e `INVALID_IMAGE`; campo `activeMealServices`.

#### Bloque B · Contacto durante la entrega (punto 11) · **terminado**
- [x] Chat por pedido cliente ↔ domiciliario asignado (ADR-27), por sondeo:
      `GET/POST /orders/:orderId/chat/messages`, `GET …/chat/unread-count` y `POST …/chat/read`
      (cliente); los mismos bajo `/courier/me/deliveries/:orderId/chat/…` (domiciliario) y
      `GET /admin/orders/:orderId/chat/messages` (solo lectura).
      - Ventana: se abre al verificar la recogida (EN_CAMINO); antes, 409 `CHAT_NOT_OPEN`. Al
        entregar, no completar la entrega o cerrarse el pedido queda en solo lectura (escribir: 409
        `CHAT_CLOSED`) para el cliente y el último domiciliario asignado.
      - Solo el domiciliario asignado ahora: si se reasigna, el anterior recibe 404 (también al leer);
        otro cliente 404; el restaurante 403 por rol.
      - Mensajes rápidos con código fijo y texto en el servidor (5 del domiciliario, 3 del cliente) o
        texto libre de hasta 500 caracteres; sin archivos. Guarda autor, rol y fecha.
      - Aviso al otro participante por mensaje; lleva el texto solo si es un mensaje rápido.
      - Límite por usuario y pedido: `CHAT_MESSAGE_LIMIT` (15) por `CHAT_MESSAGE_WINDOW` (1 min), 429
        con `Retry-After`, en memoria.
      - Admin (provisional hasta el bloque C): solo si hay `delivery.failed_at` o una novedad del
        domiciliario asignado reportada entre la recogida y la entrega; si no, 403
        `CHAT_NOT_AVAILABLE`.
- [x] Llamada: `customer.phone` en `GET /courier/me/deliveries/:orderId` solo mientras el pedido va
      EN_CAMINO (null en la lista, el historial y fuera de la ventana);
      `POST /courier/me/deliveries/:orderId/call-attempts` registra quién y cuándo
      (`delivery_call_attempt`) para el bloque C.
- [x] Teléfono obligatorio para comprar: `app_user.phone` (perfil, no la dirección: es la persona a
      quien se llama), editable en `PATCH /me` (se normaliza a 10 dígitos; celular `3…` o fijo
      `60…`); el checkout sin teléfono es 422 `PHONE_REQUIRED`. El aviso de que se comparte lo
      muestra el frontend.
- [x] Dirección: `housingType` (HOUSE, APARTMENT, COMPLEX, OFFICE), `complexName`, `tower`,
      `apartment` y `gateInstructions`, opcionales, en `customer_address` y en la copia de
      `delivery`; los ven el cliente y el domiciliario (el restaurante, solo el texto como hoy).
- Migraciones: `ContactDuringDelivery` (generada) y `ContactDuringDeliveryTriggers` (manual:
  solo inserción de `order_chat_message` y `delivery_call_attempt`, `updated_at` de
  `order_chat_read`). El seed da teléfono a los clientes de demostración (también a bases ya
  sembradas).
- **Cambios que rompen el contrato del frontend:**
  1. `POST /checkouts` responde 422 `PHONE_REQUIRED` si el cliente no tiene teléfono.
  2. `UserResponseDto` (`/me`, login, admin) trae `phone`; `PATCH /me` acepta `phone`.
  3. `CourierDeliveryDto.customer` pasa de `{ name }` a `{ name, phone }` (phone null salvo en el
     detalle en camino).
  4. `AddressDto`, el destino del cliente (`GET /orders/:id`) y el del domiciliario traen los cinco
     campos de vivienda (null si no hay).
  5. Endpoints nuevos de chat y de intento de llamada; aviso nuevo por mensaje en `/notifications`.

#### Bloque C · Entrega fallida completa (D-4) · pendiente (depende del bloque B)
- [ ] Caso con estados ABIERTO, EN REVISIÓN, REEMBOLSO PENDIENTE y CERRADO; motivo, foto opcional,
      hora y ubicación; aviso a cliente, restaurante y superadmins.
- [ ] Antes de reportar "no aparece", un mensaje o intento de llamada registrado y una espera
      configurable (sugerido 10 min); los intentos quedan en el caso (usa el chat del bloque B).
- [ ] Alerta al superadmin si un pedido lleva demasiado tiempo en camino sin QR ni reporte (tiempo
      configurable).
- [ ] Devolución al restaurante con confirmación de recibido; la comida no vuelve al inventario.
- [ ] Decisión del superadmin con causa, responsable y justificación: si aprueba, REFUND pendiente
      (D-14) y el caso cierra cuando se ejecuta; el cliente ve en revisión, aprobado, reembolsado o
      negado. Si aprueba el reembolso, el pago al restaurante y al domiciliario lo maneja un encargado
      fuera del sistema con la información del caso. **Pendiente:** qué pasa con la liquidación si
      niega el reembolso (provisional: el pedido no queda liquidable automáticamente).
- **Rompe el contrato:** `GET /admin/delivery-failures` y `POST …/resolve` cambian de forma (estados y
  decisión); endpoints nuevos para el restaurante (recibido) y el cliente (estado del caso).

#### Bloque D · Billetera con tokenización de Wompi (D-11) · pendiente (después de probar Wompi)
- [ ] Antes: probar el pago normal contra el sandbox de Wompi. **Hoy no hay llaves de sandbox.**
- [ ] Confirmar en la documentación vigente de Wompi el flujo de tokenización, los permisos de la
      cuenta y las aceptaciones del cliente.
- [ ] `saved_payment_method` (id de Wompi cifrado, nunca devuelto; marca, últimos cuatro,
      vencimiento; autorización expresa y fecha) y las FK de `checkout` y `payment_transaction` que
      quedaron fuera (migración generada; vuelve a coincidir con schema.sql).
- [ ] `GET/POST/DELETE /me/payment-methods` y `PUT /me/payment-methods/:id/default`; en el checkout y
      en el reintento, elegir una tarjeta guardada (cobro con el token; sin cobros automáticos;
      `Idempotency-Key`). Pruebas de permisos, rechazo, eliminación y cobro duplicado.
- **Rompe el contrato:** campo opcional nuevo en el checkout y en el reintento; endpoints nuevos.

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

## 9. Decisiones de negocio

Estado al **2026-12-30**, con las respuestas de negocio. "Decidido" dice qué cambia frente a lo que
estaba implementado; lo que sigue abierto queda "Pendiente" con la opción conservadora implementada.

| Id | Pregunta | Fase |
|---|---|---|
| ~~D-1~~ | **Decidido: repositorios separados** (`corrientazo-api` y el frontend en su propio repositorio) | 0 |
| ~~D-2~~ | **Decidido: Wompi**, único medio de pago (D-15). Sigue pendiente elegir entre el widget y el checkout web; el backend sirve a los dos (`payment.session`). Sin verificar contra el sandbox: no hay llaves de prueba | 7 |
| D-3 | ¿Distancia en línea recta o por ruta? **Pendiente; implementado provisionalmente:** línea recta (haversine) detrás de `DistanceService`; pasar a rutas solo cambia el adaptador | 4 |
| D-4 | Entrega no completada. **Decidido (2026-12-30):** caso con estados ABIERTO, EN REVISIÓN, REEMBOLSO PENDIENTE y CERRADO, intentos de contacto previos, devolución al restaurante (sin volver al inventario), decisión del superadmin con causa y responsable, y reembolso por D-14. Si aprueba el reembolso, el pago al restaurante y al domiciliario lo maneja un encargado fuera del sistema con la información del caso. **Cambia:** todo lo anterior; **se implementa en la Fase 11, bloque C**; el bloque B ya guarda los mensajes del chat y los intentos de llamada que el caso usará, y el admin puede leer el chat si hay un NO_RECIBIDO o una novedad. **Sigue implementado** lo provisional: no se mueve nada automáticamente y el admin cierra el caso con una nota. **Pendiente:** qué pasa con la liquidación si niega el reembolso (conservador: no queda liquidable automáticamente) | 6, 11 |
| ~~D-5~~ | **Decidido (2026-12-30) e implementado:** el domiciliario rechaza antes de aceptar, con motivo; se reasigna automáticamente al siguiente disponible (mismas reglas del checkout), excluyendo a quien ya rechazó; sin nadie, queda sin asignar y se avisa al admin. Después de aceptar, reporta una novedad. **Cambia:** antes no podía rechazar. Código: `CourierDeliveriesService.reject` y `CourierAssignmentService.reassignAfterRejection` | 6, 11 |
| ~~D-6~~ | **Resuelta: sí.** Al rechazar o cancelar se devuelve el stock una sola vez, se libera la entrega y se avisa al domiciliario asignado | 5 |
| ~~D-7~~ | **Resuelta por el frontend:** la comisión se calcula antes del descuento y el descuento de plataforma sale de ella | 5 |
| ~~D-8~~ | **Decidido (2026-12-30), sin cambios:** no se asignan domiciliarios desconectados, suspendidos, con novedad o de otra ciudad (409 `COURIER_UNAVAILABLE`, `COURIER_HAS_INCIDENT`, `COURIER_OTHER_CITY`). Código: `CourierAssignmentService` | 6 |
| ~~D-9~~ | **Decidido (2026-12-30), sin cambios:** un solo cobro por compra, con comida y domicilio. Código: `PaymentLedger.openForOrders` | 7 |
| ~~D-10~~ | **Resuelta: fecha de la compra** (en Bogotá) para las promociones | 5 |
| D-11 | Billetera. **Decidido (2026-12-30): sí se conserva** y es requisito del lanzamiento, con tokenización de Wompi (el número y el CVV nunca pasan por el backend; el id de Wompi cifrado y nunca devuelto; autorización expresa y fecha; cada cliente solo las suyas; sin cobros automáticos). **Cambia:** todo; **se implementa en la Fase 11, bloque D**, después de probar el pago normal contra el sandbox (hoy sin llaves). **Sigue implementado:** sin billetera (divergencia con schema.sql) | 7, 11 |
| ~~D-12~~ | **Decidido (2026-12-30) e implementado:** a la hora sin pago (`PAYMENT_PENDING_TTL`, desde la creación de la compra) se anula el cobro, se cancelan los pedidos y se devuelve el inventario una sola vez; un rechazo de la pasarela conserva los pedidos hasta esa hora. **Cambia:** antes solo se marcaba el cobro. Código: `CheckoutExpiryTask` (`src/modules/ordering/checkout/checkout-expiry.task.ts`) | 7, 11 |
| ~~D-13~~ | **Decidido (2026-12-30), sin cambios (verificado):** el dinero que llega con el pedido cancelado no lo reactiva; queda un REFUND pendiente. Código: `PaymentLedger.approveCharge` | 7 |
| D-14 | Reembolsos. **Decidido por ahora (2026-12-30), sin cambios:** los ejecuta el superadmin en Wompi y registra la referencia (`POST /admin/refunds/:id/execution`). **Pendiente:** buscar una opción mejor (por ejemplo, la API de reembolsos de Wompi) | 7 |
| ~~D-15~~ | **Decidido (2026-12-30) e implementado:** solo Wompi, sin efectivo ni contra entrega; el restaurante no confirma ni prepara sin pago aprobado (409 `ORDER_PAYMENT_PENDING`), ve "Esperando pago"/"Pagado" y recibe el aviso del pedido al aprobarse el pago; el recaudo manual y las 25 h de `PAYMENT_WEBHOOK_MAX_AGE` siguen. **Cambia:** antes confirmaba sin pago y no veía el estado. Código: `PaymentLifecycleHooks.beforeStatusChange`, `restaurantPaymentOf` (`order.mapper.ts`) | 7, 11 |
| ~~D-16~~ | **Decidido (2026-12-30) e implementado:** reintento dentro de la hora con referencia nueva, sin duplicar pedidos ni cobros (`Idempotency-Key`); vencida, compra nueva. **Cambia:** antes no había reintento. Código: `CheckoutPaymentsService.retry`. Conservador: no se reintenta si algún pedido de la compra ya se cerró | 7, 11 |
| ~~D-17~~ | **Decidido (2026-12-30), sin cambios:** solo la cuenta enmascarada, con máximo cuatro dígitos visibles. Código: `isMaskedDestination` | 8 |
| ~~D-18~~ | **Decidido (2026-12-30), sin cambios:** no se liquida automáticamente un pedido con reembolso (409 `PAYOUT_NOT_READY`, `REFUND_INVOLVED`). Con D-4: si el reembolso se aprueba, el pago a los proveedores lo maneja un encargado fuera del sistema | 8 |
| ~~D-19~~ | **Decidido (2026-12-30), sin cambios:** para pagar a cualquiera de los dos, comida y domicilio aprobados. Código: `PayoutService.contexts` | 8 |
| ~~D-20~~ | **Decidido (2026-12-30) e implementado:** suspender no cancela los pedidos en curso; se avisa a los superadmins con la lista para que los reasignen o gestionen. **Cambia:** antes no se avisaba. Código: `UsersService.setActive`, `AdminRestaurantsService.update` y `NotificationsListener` | 8, 11 |
| ~~D-21~~ | **Decidido (2026-12-30), sin cambios:** se pueden borrar tramos, salvo el último de la tabla general (409 `LAST_FEE_TIER`) | 8 |
| ~~D-22~~ | **Decidido (2026-12-30), sin cambios (verificado):** el cliente no ve liquidaciones; cada proveedor solo el estado y el neto de las suyas; PAYOUT_AUTHORIZED y PAYOUT_PAID solo los ve el admin | 8 |
| ~~D-23~~ | **Decidido (2026-12-30), sin cambios:** sin plazo para reseñar; una reseña por pedido que no se edita ni se borra | 8 |
| ~~D-24~~ | **Decidido (2026-12-30), sin cambios:** en público, nombre e inicial del apellido | 8 |
| ~~D-25~~ | **Decidido (2026-12-30), sin cambios:** el ciclo de reporte y moderación actual | 8 |
| ~~D-26~~ | **Decidido (2026-12-30) e implementado:** además de los avisos actuales, el restaurante recibe uno por cada reseña nueva ("COR-x: recibiste una reseña nueva (comida: n de 5)."). **Cambia también por D-15/D-12/D-5/D-20:** pedido nuevo al aprobarse el pago; cancelación por pago vencido solo al cliente; sin candidato tras un rechazo y suspensiones con pedidos, a los superadmins; pedido listo (READY) → el domiciliario asignado, haya aceptado o no ("COR-x está listo. Ya puedes recogerlo en …"), y si se le asigna con el pedido ya listo, el aviso de asignación lo dice. Sin domiciliario, nadie más. El domiciliario no ve el estado del pago. **Bloque B:** cada mensaje del chat avisa al otro participante ("COR-x: tu domiciliario escribió «Ya llegué»." con mensajes rápidos; "COR-x: tienes un mensaje nuevo del cliente." con texto libre, que no va en el aviso) | 8, 11 |
| ~~D-27~~ | **Decidido (2026-12-30):** las fotos no se borran. **Cambia:** ahora se revisa el contenido real (firma JPG/PNG/WebP); si no coincide, `INVALID_CONTENT`. Código: `ReviewsService.verifyPhotos` y `detectImageType` | 8, 11 |
| D-28 | ¿Cómo se limita el login detrás del intermediario de Next? **Pendiente; implementado provisionalmente:** IP real con `X-Proxy-Secret`, límites por IP y por correo + IP, en memoria (una instancia). Código: `LoginAttemptsService` y `clientIpMiddleware` | 9 |
| ~~D-29~~ | **Decidido (2026-12-30) e implementado:** el orden de siempre, pero solo de los servicios que el restaurante tiene activos; la API publica `activeMealServices`. **Cambia:** antes salían los tres servicios. Código: `CustomMenuService.listPublic` y `RestaurantServicesRepository.activeFor` | 9, 11 |
| ~~D-30~~ | **Decidido (2026-12-30), sin cambios:** lo que hoy edita el restaurante de su perfil; el slug no cambia | 9 |
| ~~D-31~~ | **Decidido (2026-12-30):** las imágenes no se borran. **Cambia:** se revisa el contenido real al guardarlas (`INVALID_CONTENT`). Código: `RestaurantImagesService.assertUsable` | 9, 11 |
| ~~D-32~~ | **Decidido (2026-12-30), sin cambios:** cliente y domiciliario con coordenadas; restaurante solo el texto. **Bloque B:** el detalle de vivienda lo ven el cliente y el domiciliario (el restaurante no), y el domiciliario ve el teléfono del cliente solo en el detalle mientras va en camino | 9, 11 |

## 10. Definición de terminado (por historia)

- Endpoint documentado en Swagger, con DTOs validados y errores con `code` estable.
- Autorización por rol y por propiedad probada (casos positivos y negativos).
- Pruebas unitarias y e2e en verde en CI.
- Migración incluida si cambia el esquema (generada desde las entidades y revisada contra `schema.sql`; nunca `synchronize`), `npm run migration:check` sin cambios y `docs/database` actualizado.
- Eventos de dominio y notificaciones emitidos después del commit.
- Sin datos sensibles en los logs (contraseñas, tokens de sesión, tokens QR, ubicaciones, referencias de cuentas).

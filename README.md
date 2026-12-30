# Corrientazo API

Backend de Corrientazo, la plataforma de pedidos de almuerzos que conecta clientes, restaurantes,
domiciliarios y un administrador. NestJS + TypeORM + PostgreSQL.

- Modelo de datos (diseño de referencia): [`docs/database`](docs/database/README.md),
  en particular [`schema.sql`](docs/database/schema.sql) y las
  [decisiones arquitectónicas](docs/database/05-decisiones-arquitectonicas.md).
- Plan de trabajo, fases, endpoints y decisiones pendientes: [`spec/plan-backend.md`](spec/plan-backend.md).

## Inicio rápido: levantar el proyecto completo (API + frontend)

Requisitos: Docker Desktop abierto, Node.js 24 y Git. Los dos repositorios van uno al lado del
otro:

```text
Corrientaso/
├── corrientazo-api/   # este repositorio (NestJS)
└── corrientazo/       # el frontend (Next.js)
```

**1. Secreto compartido (opcional, recomendado).** Genera un valor aleatorio de 32 o más
caracteres, por ejemplo con
`node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`. Ponlo en
`corrientazo-api/.env` como `TRUSTED_PROXY_SECRET=<valor>`, y el mismo valor en el `.env.local`
del frontend (paso 3). Con él, los límites del login se aplican a cada navegador. Sin él, todo
funciona igual en local, pero la API ve a todos los usuarios con la IP del servidor de Next.

**2. API, base de datos y almacenamiento.** En `corrientazo-api/`:

```bash
docker compose up -d --build
curl http://localhost:3001/v1/health   # responde 200 cuando la API está lista
```

La primera vez tarda unos minutos, porque construye la imagen. Al arrancar, aplica las
migraciones y crea los datos de demostración ([cuentas](#cuentas-de-demostración)).

**3. Frontend.** En `corrientazo/`:

```bash
corepack pnpm install --frozen-lockfile
cp .env.example .env.local
corepack pnpm dev
```

En `.env.local` deja `NEXT_PUBLIC_API_URL=http://localhost:3001/v1` y descomenta
`NEXT_PUBLIC_PAYMENT_SIMULATOR=true` para pagar con el simulador. Pon `TRUSTED_PROXY_SECRET` si
hiciste el paso 1. Si no tienes las claves de Google, comenta `NEXT_PUBLIC_GOOGLE_CLIENT_ID` y
`NEXT_PUBLIC_GOOGLE_MAPS_EMBED_KEY`: no se podrá entrar con Google y los mapas no cargarán, pero
el resto funciona. El Client ID de Google debe ser el mismo que `GOOGLE_CLIENT_ID` en
`corrientazo-api/.env`.

**4. Probar.** Abre http://localhost:3000 y entra con cualquiera de las
[cuentas de demostración](#cuentas-de-demostración); todas usan la clave `Demo123!`.

**Apagar y reiniciar:**

- Detener el frontend: `Ctrl+C` en la terminal de `pnpm dev`.
- Detener la API conservando los datos: `docker compose down` en `corrientazo-api/`.
- Volver a dejar solo los datos de demostración, lo que borra cuentas, pedidos e imágenes
  creados al probar: `docker compose down -v` y luego `docker compose up -d --build`.

Sin proveedor de correo, los correos de verificación y de recuperación de clave no se envían. Con
`MAIL_DEV_LOG_LINKS=true` en `corrientazo-api/.env`, sus enlaces se escriben en el log de la API:
`docker compose logs -f api`.

Estado: **Fases 0 a 8 terminadas y el frontend integrado (Fase 9)**, con los pagos en el simulador
de la pasarela. D-2, D-4, D-5, D-8, D-9, D-11 y D-12 a D-32 están implementadas de forma provisional
(ver [§9 del plan](spec/plan-backend.md)). El adaptador de Wompi no está verificado contra el
sandbox. Existen:

- `GET /v1/health`, la autenticación (`/v1/auth/*`) y el perfil propio (`/v1/me`);
- la invitación de proveedores (`/v1/admin/users/invitations`);
- el catálogo de ciudades y restaurantes con su disponibilidad horaria;
- la configuración del restaurante propio (`/v1/restaurant/me`);
- el catálogo público de productos y promociones, y la gestión de productos, promociones y menú
  al gusto del restaurante (`/v1/restaurant/me/*`);
- las direcciones del cliente (`/v1/me/addresses`), el carrito y su cotización (`/v1/cart`);
- el checkout (`/v1/checkouts`), los pedidos del cliente (`/v1/orders`) y los del restaurante
  (`/v1/restaurant/me/orders`);
- la logística: asignación automática, la ruta del domiciliario con QR (`/v1/courier/me`), el
  seguimiento en vivo y la administración de domiciliarios y empresas (`/v1/admin/*`);
- los pagos: cobro único por compra con Wompi (o el simulador), webhook, recaudo manual,
  reembolsos y expiración (`/v1/webhooks/wompi`, `/v1/admin/checkouts`, `/v1/admin/refunds`).
- las finanzas y liquidaciones (`/v1/admin/payouts`, `/v1/admin/metrics`, `/v1/admin/commission-rules`), las reseñas con fotos
  y las notificaciones (`/v1/reviews`, `/v1/notifications`).

Falta la Fase 10 (despliegue a producción).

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
- Límites de login y recuperación: ver [Rate limiting del login](#rate-limiting-del-login-y-el-intermediario-de-next).

### Rate limiting del login y el intermediario de Next

La protección contra fuerza bruta es **por cuenta**, no por IP compartida: frena al atacante sin
bloquear a los demás usuarios (D-28).

| Límite                                 | Variables                                     | Por defecto     |
| -------------------------------------- | --------------------------------------------- | --------------- |
| Login y forgot por IP real (cada ruta) | `AUTH_THROTTLE_LIMIT`, `AUTH_THROTTLE_TTL`    | 100 por minuto  |
| Login **fallido** por correo + IP      | `AUTH_FAILURE_LIMIT`, `AUTH_FAILURE_WINDOW`   | 5 en 15 minutos |
| Forgot por correo + IP                 | `AUTH_RECOVERY_LIMIT`, `AUTH_RECOVERY_WINDOW` | 5 en 15 minutos |

- Solo cuentan los fallos de credenciales (401 `INVALID_CREDENTIALS`); un login exitoso reinicia
  el contador. Bloqueada la combinación correo + IP, también se rechaza la contraseña correcta
  hasta que pase la ventana; la misma cuenta desde otra red y las demás cuentas siguen entrando.
- 429 `TOO_MANY_REQUESTS` con mensaje en español ("Demasiados intentos fallidos con este correo.
  Espera 15 minutos…"), `details.retryAfterSeconds` y el encabezado estándar `Retry-After`
  (segundos).
- Contadores en memoria (una instancia; con varias réplicas hace falta Redis).

**IP real del cliente.** Login, registro, Google, refresh y logout pasan por el intermediario de
Next (`corrientazo/app/api/session/[action]/route.ts`): sin más, todas las peticiones llegarían
con la IP del servidor de Next. La API toma la IP del cliente de `X-Forwarded-For` solo si la
petición viene de alguien de confianza; si no, la ignora (un navegador no puede falsificarla):

1. **Secreto compartido (recomendado, sirve en desarrollo y producción).** Define el mismo valor
   (32 caracteres o más, por ejemplo `openssl rand -hex 32`) en la API como `TRUSTED_PROXY_SECRET`
   y en Next como variable **de servidor** (sin `NEXT_PUBLIC_`). El intermediario debe enviar en
   cada petición a la API:
   - `X-Proxy-Secret: <secreto>`
   - `X-Forwarded-For: <IP del navegador>`: la IP con la que el navegador llegó a Next. La API
     usa la **última** IP válida de la lista, así que el intermediario debe **agregar** la IP del
     cliente al final (o reemplazar la cabecera), nunca reenviar solo la que mandó el navegador.
     Detrás de un balanceador, la IP del cliente es la que ese balanceador agregó.
   - `X-Request-Id` (opcional, como hoy).
     La API compara el secreto en tiempo constante, borra el encabezado antes de registrar la
     petición y nunca lo escribe en el log.
2. **`TRUST_PROXY`** (Express `trust proxy`): número de saltos o lista de IP/subredes de los
   proxies (`10.0.0.0/8`, `loopback`…). Útil cuando un balanceador propio está delante de la API.
   En desarrollo no sirve para Next: la API en Docker ve la IP de la puerta de enlace de Docker y
   cualquiera en la máquina llega desde la misma IP.

En desarrollo con `docker compose`: agrega `TRUSTED_PROXY_SECRET=<secreto>` al `.env` de la API
(el compose lo pasa al contenedor) y el mismo valor en el `.env.local` de Next. Sin secreto, todo
el tráfico del intermediario cuenta como una sola IP (100 logins por minuto en total), pero el
bloqueo por cuenta sigue funcionando.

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
- El alta de restaurantes la hace el admin (`POST /v1/admin/restaurants`, RN-31).
- `rating` es la calificación de las reseñas visibles (`v_restaurant_rating`); sin reseñas,
  `reviewCount: 0` y promedios `null` (el frontend muestra "Nuevo").

## Catálogo y oferta

| Endpoint                                                              | Acceso     | Qué hace                                                                                |
| --------------------------------------------------------------------- | ---------- | --------------------------------------------------------------------------------------- |
| `GET /v1/products?cityId=&mealService=&type=&q=&limit=&offset=`       | público    | Productos visibles y no agotados de restaurantes activos en ciudades activas, paginados |
| `GET /v1/products/:id`                                                | público    | Detalle con ingredientes, alérgenos y promoción vigente                                 |
| `GET /v1/promotions/current?cityId=&limit=&offset=`                   | público    | "Promociones para hoy" (vigencia en `America/Bogota`)                                   |
| `GET /v1/menu-option-groups?mealService=`                             | público    | Grupos del menú al gusto (datos de referencia)                                          |
| `GET/POST /v1/restaurant/me/products`, `GET/PATCH …/products/:id`     | RESTAURANT | Productos propios: datos, agotar (`soldOut`), ocultar (`active`), inventario (`stock`)  |
| `GET/POST /v1/restaurant/me/promotions`, `GET/PATCH …/promotions/:id` | RESTAURANT | Promociones ligadas a un producto (máximo una) o independientes; pausar con `active`    |
| `GET/POST /v1/restaurant/me/custom-menu-options`, `GET/PATCH …/:id`   | RESTAURANT | Opciones del menú al gusto; activar o desactivar con `active`                           |

- Es el filtro del catálogo del frontend: `restaurante activo && producto activo && !agotado`. Un
  producto sin inventario sigue en la lista (el frontend lo muestra pero no deja agregarlo).
- `q` busca sin tildes ni mayúsculas en nombre, descripción, ingredientes y nombre del
  restaurante.
- El detalle de un producto oculto es 404. Uno agotado sale con `soldOut: true` y uno de un
  restaurante suspendido, con `restaurant.active: false`. El detalle trae `rating` (reseñas de los
  pedidos que incluyen el producto) y las reseñas, paginadas, salen de `GET /v1/products/:id/reviews`.
- Precio: `currentPrice` es el de la promoción ligada si está activa y vigente hoy en Bogotá;
  si no, el precio base. `PricingService.currentUnitPrice()` lo calcula para el carrito y el
  checkout. Los montos viajan como texto (`"18000"`) y se reciben como enteros JSON.
- Promociones (RN-24): el precio promocional debe ser menor que el habitual (ligada) o que el
  original (independiente), y el fin no puede ser anterior al inicio (400 `INVALID_PROMOTION`).
  Una ligada hereda descripción, imagen, servicio y precio del producto: enviarlos es 400. Solo se
  promocionan productos visibles y no agotados (409 `PRODUCT_NOT_PROMOTABLE`), y una segunda
  promoción para el mismo producto es 409 `PROMOTION_ALREADY_EXISTS`.
- No hay `DELETE`: los productos se ocultan, las promociones se pausan y las opciones se
  desactivan (ADR-19; el frontend tampoco borra).
- Un recurso de otro restaurante responde **404** (no 403), igual que uno inexistente.
- `ingredients` y `allergens`, si se envían, reemplazan la lista completa. Los alérgenos son un
  catálogo global por nombre: uno nuevo se agrega y uno existente se reutiliza sin distinguir
  mayúsculas.
- `imageUrl` recibe una URL http(s) externa o la `key` de una imagen subida al bucket (ver
  [Imágenes del catálogo](#imágenes-del-catálogo)).
- `stock` es un valor absoluto, editado bajo bloqueo de fila. El checkout lo descuenta y el
  rechazo o la cancelación lo devuelven.

## Cuenta del cliente y carrito

Todo es solo para el rol **CUSTOMER** (otro rol: 403). Una dirección o una línea de otro cliente
responde **404**.

| Endpoint                                              | Qué hace                                                                                                                 |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `GET/POST /v1/me/addresses`, `GET/PATCH/DELETE …/:id` | Direcciones propias; `isDefault: true` la vuelve principal                                                               |
| `GET /v1/cart`                                        | Carrito con precios vigentes; las líneas no disponibles salen marcadas                                                   |
| `POST /v1/cart/items`                                 | Agrega `PRODUCT` (`productId`), `PROMOTION` (`promotionId`) o `CUSTOM_MEAL` (`restaurantId`, `mealService`, `optionIds`) |
| `PATCH/DELETE /v1/cart/items/:id`                     | Cambia cantidad o nota; quita la línea                                                                                   |
| `GET /v1/cart/quote?addressId=&mode=&requestedFor=`   | Vista previa del checkout por restaurante y motivos de bloqueo                                                           |

**Direcciones**

- La ciudad sale del catálogo (`INVALID_CITY` si no está activa).
- La ubicación (`latitude` y `longitude`, ambas o ninguna) la marca el cliente en el mapa; no hay
  geocodificación de texto (D-3).
- Siempre hay una sola principal: la primera dirección lo es, marcar otra quita la anterior en la
  misma transacción (serializada por cliente) y al borrar la principal pasa a serlo la más antigua.
  Desmarcarla es 409 `DEFAULT_ADDRESS_REQUIRED`.
- El borrado es físico (ADR-19: el pedido guarda su copia).

**Carrito**

- **El precio lo calcula siempre el servidor**:
  - producto: `PricingService`, con su promoción ligada vigente;
  - promoción independiente: su precio promocional;
  - comida al gusto: la suma de sus opciones.

  Un precio en el cuerpo es 400 (campo no permitido). `unitPrice` guarda el precio visto al
  agregar; `currentUnitPrice` y `priceChanged` muestran el vigente, que es el que suman el
  subtotal y la cotización.

- **Producto:** exige lo mismo que el botón "Agregar" del frontend:
  - visible (si no, 404);
  - restaurante abierto, no agotado y con inventario para la cantidad elegida (si no, 409);
  - disponible ahora o programable (`allowsScheduling` y el servicio activo).

  Si ya estaba en el carrito, suma la cantidad y toma el precio vigente. Lo mismo vale para una
  promoción independiente. Una promoción ligada se agrega como su producto (400
  `LINKED_PROMOTION`).

- **Comida al gusto:** al menos una opción, todas activas, del restaurante y del servicio elegido
  (400 `INVALID_CUSTOM_MEAL`). El frontend no define grupos obligatorios ni mínimos o máximos por
  grupo. Cada comida al gusto es una línea nueva.
- **Líneas que dejan de estar disponibles:** si un producto se agota, se oculta o le falta
  inventario, o si una promoción vence, una opción se desactiva o el restaurante cierra, la línea
  no desaparece. Sale con `available: false` e `issue` y no suma al subtotal; el checkout se
  bloquea.

**Cotización**

- `mode` es `ASAP` (por defecto, se evalúa ahora) o `SCHEDULED`, que exige `requestedFor` (ISO 8601).
- Por restaurante devuelve:
  - el subtotal a precio vigente;
  - la distancia en **línea recta** (haversine, detrás del puerto `DistanceService`; D-3), con
    2 decimales;
  - la tarifa de domicilio por tramos (`delivery_fee_tier`: los de la ciudad del restaurante o,
    si no tiene, los globales; el límite del tramo está incluido; más allá del último, fuera de
    cobertura);
  - la disponibilidad (`AvailabilityService`) en el momento pedido;
  - los descuentos de Corrientazo y el total (ver Checkout y pedidos);
  - sus motivos de bloqueo.
- Motivos, en el orden en que el frontend los avisa: `ADDRESS_REQUIRED`, `CART_EMPTY`,
  `RESTAURANT_CLOSED`, `CITY_MISMATCH`, `SCHEDULE_TOO_SOON` (`minNoticeMinutes`),
  `SCHEDULE_TOO_FAR` (`maxScheduleDays`), `OUTSIDE_SCHEDULE`, `ADDRESS_WITHOUT_LOCATION`,
  `OUT_OF_COVERAGE` e `ITEMS_UNAVAILABLE`. `blocker` es el principal.
- Aún no incluye el domiciliario disponible (Fase 6).

## Checkout y pedidos

| Endpoint                                         | Rol        | Qué hace                                                        |
| ------------------------------------------------ | ---------- | --------------------------------------------------------------- |
| `POST /v1/checkouts` (`Idempotency-Key: <uuid>`) | CUSTOMER   | Confirma el carrito: un pedido por restaurante                  |
| `GET /v1/orders`, `GET /v1/orders/:id`           | CUSTOMER   | Mis pedidos (del más reciente) y el detalle con su historial    |
| `POST /v1/orders/:id/cancel`                     | CUSTOMER   | Cancela mientras está `PENDING`                                 |
| `GET /v1/restaurant/me/orders?filter=&q=`        | RESTAURANT | Cola y filtros del panel                                        |
| `GET /v1/restaurant/me/orders/:id`               | RESTAURANT | Detalle con su comisión, su neto y el historial                 |
| `POST /v1/restaurant/me/orders/:id/transitions`  | RESTAURANT | `{ "to": "CONFIRMED" \| "REJECTED" \| "PREPARING" \| "READY" }` |

Un pedido de otro cliente o de otro restaurante responde **404**.

**Checkout** (`confirmOrder` del frontend), en **una sola transacción**:

1. Revalida con las mismas reglas de `GET /v1/cart/quote` (la misma función, `CartQuoteService.prepare`):
   restaurante y ciudad activos, misma ciudad, cobertura, horario, anticipación, máximo de días,
   precios vigentes e inventario. Con algún motivo de bloqueo: 422 `CHECKOUT_BLOCKED`, con
   `details.blockers` iguales a los de la cotización.
2. Si un precio cambió desde que se agregó, actualiza el carrito y responde 409 `PRICES_CHANGED`
   (como el frontend: "revísalo y confirma de nuevo"). La clave queda libre para reintentar.
3. Crea el `checkout` y un `customer_order` por restaurante con las copias: subtotal, tarifa,
   comisión del restaurante (`restaurant.service_commission_pct`), comisión de domicilio y las
   promociones de Corrientazo. Total, comisiones y netos los calculan columnas generadas de la BD.
4. Copia las líneas (`order_item`, `order_item_option`) con nombre, servicio y precio vigentes.
5. Descuenta el inventario con `UPDATE … WHERE stock >= q`: si otro pedido se llevó las últimas
   unidades, se revierte todo (409 `INSUFFICIENT_STOCK`).
6. Registra el evento `CREATED` y vacía el carrito.
7. Crea la entrega (`delivery`) y la asigna al domiciliario elegido (ver Logística).
8. Después del commit emite `order.created` y `delivery.courier-assigned` (hoy solo se registran
   en el log).

- **Idempotencia:** repetir la misma `Idempotency-Key` devuelve el mismo checkout con 200 sin
  crear nada. La misma clave con otro modo, otra hora, otro medio de pago u otro cliente es 409
  `IDEMPOTENCY_KEY_REUSED`. Sin clave (o si no es un UUID): 400.
- Medio de pago: solo `WOMPI` (el cobro llega en la Fase 7).

**Descuentos de Corrientazo** (`platformDiscountFor`, RN-28 y ADR-24):

- Se aplica la mayor promoción vigente que cabe en la comisión, como máximo una de comida y una de
  domicilio. La comisión se calcula antes del descuento y el descuento sale de ella (D-7): los
  netos del restaurante y del domiciliario no cambian.
- La vigencia se evalúa con la **fecha de la compra** en Bogotá, también en pedidos programados (D-10).
- La cotización (`GET /v1/cart/quote`) los muestra con el mismo cálculo: `foodDiscount`,
  `deliveryDiscount`, `platformPromotionNames` y `total` por restaurante y en total.
- Comisión de domicilio: la del domiciliario que se asigna (`courier.service_commission_pct`), como
  el frontend; sin domiciliario, la regla por defecto de la ciudad (`commission_rule`). El admin
  la recalcula al reasignar.

**Estados** (`allowedTransition` del frontend):

| De           | A                          | Quién                                     |
| ------------ | -------------------------- | ----------------------------------------- |
| `PENDING`    | `CONFIRMED` o `REJECTED`   | restaurante (CONFIRMED solo pagado, D-15) |
| `CONFIRMED`  | `PREPARING`                | restaurante                               |
| `PREPARING`  | `READY`                    | restaurante                               |
| `READY`      | `ON_THE_WAY`               | domiciliario, con el QR                   |
| `ON_THE_WAY` | `DELIVERED`/`NOT_RECEIVED` | domiciliario                              |
| `PENDING`    | `CANCELLED`                | cliente                                   |

- Bloqueo optimista con `version`: de dos peticiones simultáneas, una cambia el pedido y la otra
  recibe 409 `ORDER_CONCURRENT_UPDATE`. Una transición no permitida es 409
  `ORDER_INVALID_TRANSITION`. Cada transición registra un `STATUS_CHANGED`.
- **Pago antes de preparar (D-15):** sin los dos conceptos del pago APPROVED, `CONFIRMED` y
  `PREPARING` son 409 `ORDER_PAYMENT_PENDING` (la API lo valida, no solo el botón). El restaurante
  ve `payment: { status, label }` (`AWAITING_PAYMENT` "Esperando pago", `PAID` "Pagado",
  `NOT_PAID`, `REFUNDED`) y `allowedTransitions` sin `CONFIRMED` mientras no esté pagado.
- **Compra sin pagar a la hora (D-12):** `CheckoutExpiryTask` (cada minuto) anula el cobro, cancela
  los pedidos PENDING (actor del sistema) y devuelve el inventario una vez.
- Al **rechazar o cancelar** (D-6): el inventario vuelve **una sola vez** (`stock_released_at`) y
  se libera al domiciliario (`COURIER_UNASSIGNED`, dentro de la transacción) y después del commit
  se emite `delivery.courier-unassigned` para avisarle.
- Filtros del restaurante: `ACTIVE` (por defecto; FIFO, del más antiguo), `NEW`, `PREPARING`
  (confirmados y en preparación), `READY` (listos y en camino), `DELIVERED` e `INCIDENTS` (no
  recibidos); los dos últimos, del más reciente. `q` busca en el número y el nombre del cliente.
- El detalle trae `delivery`: el restaurante recibe `pickupQr` desde `READY` hasta la recogida y el
  cliente, `deliveryQr` solo mientras el pedido va `ON_THE_WAY`.

## Logística

| Endpoint                                                        | Rol        | Qué hace                                                        |
| --------------------------------------------------------------- | ---------- | --------------------------------------------------------------- |
| `GET /v1/courier/me`, `PATCH /v1/courier/me/availability`       | COURIER    | Perfil y conectarse/desconectarse (no con una novedad abierta)  |
| `PUT`/`DELETE /v1/courier/me/location`                          | COURIER    | Compartir la última posición (solo con un pedido en camino)     |
| `GET /v1/courier/me/deliveries?scope=active\|history`           | COURIER    | Ruta (FIFO) o historial, **sin** tokens QR                      |
| `POST /v1/courier/me/deliveries/:orderId/accept`                | COURIER    | Aceptar la asignación                                           |
| `POST /v1/courier/me/deliveries/:orderId/reject` (`{ reason }`) | COURIER    | Rechazarla antes de aceptar: se reasigna sola (D-5)             |
| `GET /v1/admin/orders/:id/assignment-rejections`                | SUPERADMIN | Quién rechazó el pedido, cuándo y por qué                       |
| `POST …/:orderId/navigation` (`{ provider }`)                   | COURIER    | Deja `NAVIGATION_STARTED` en el historial                       |
| `POST …/:orderId/pickup` (`{ qr }`)                             | COURIER    | QR del restaurante: `READY → ON_THE_WAY`, nace el QR de entrega |
| `POST …/:orderId/complete` (`{ qr }`)                           | COURIER    | QR del cliente: `DELIVERED` y `finances_posted_at`              |
| `POST …/:orderId/fail` (`{ reason }`)                           | COURIER    | `NOT_RECEIVED`, pendiente de revisión (D-4 provisional)         |
| `POST /v1/courier/me/incidents`, `…/:id/resolve`, `GET …`       | COURIER    | Novedades: reportar (desconecta), resolver e historial          |
| `GET /v1/orders/:id/courier-location`                           | CUSTOMER   | Posición del domiciliario de mi pedido en camino (≤ 15 min)     |
| `PUT /v1/admin/orders/:id/courier` (`{ courierId \| null }`)    | SUPERADMIN | Asignar, retirar o reasignar (D-8 provisional)                  |
| `GET/POST/PATCH /v1/admin/courier-companies`                    | SUPERADMIN | Empresas de domiciliarios                                       |
| `GET/POST/PATCH /v1/admin/couriers`                             | SUPERADMIN | Domiciliarios (alta con invitación, sin contraseña)             |
| `GET /v1/admin/delivery-failures`, `POST …/:orderId/resolve`    | SUPERADMIN | Casos NO_RECIBIDO pendientes y marcarlos revisados              |

- **Asignación automática** (`courierCandidates`, RN-13): domiciliarios de la ciudad del
  restaurante, disponibles, sin novedad abierta y con la cuenta activa; gana el menor
  `distancia + 1,5 × pedidos activos`, luego la menor carga y la menor distancia. La distancia es
  en línea recta desde su última posición; quien no tiene posición va después de los que sí
  (inferencia: el frontend siempre la tiene). Sin candidato, la cotización y el checkout se
  bloquean con `NO_COURIER_AVAILABLE` (RN-06, como `confirmOrder`).
- **Concurrencia:** en el checkout los candidatos se bloquean `FOR UPDATE` hasta el commit, así
  que dos checkouts simultáneos de la misma ciudad se serializan y el segundo ve la carga del
  primero. No se usa `SKIP LOCKED`: un domiciliario puede llevar varios pedidos. Cada acción del
  domiciliario bloquea su `delivery` y el `UPDATE` exige `picked_up_at`/`delivered_at IS NULL`: de
  dos escaneos simultáneos, uno gana y el otro recibe 409 sin cambiar nada.
- **QR** (ADR-22): `corrientazo:v1:<pickup|delivery>:<orderId>:<token>`, tokens de 40 hex de
  `crypto.randomBytes`, comparados en tiempo constante. Solo los recibe quien los muestra y nunca
  se escriben en el log.
- **Ubicación** (ADR-25): solo la última, sin historial; se borra al entregar o no completar la
  entrega, salvo que el domiciliario lleve otro pedido en camino. El cliente no la ve si tiene
  más de 15 minutos.
- **D-4 (provisional):** un NO_RECIBIDO no reembolsa, no devuelve inventario, no marca finanzas y
  no toca pagos; queda pendiente de revisión hasta que el admin lo marca revisado con una nota.
- **Rechazo (D-5):** solo antes de aceptar (después, 409 `ASSIGNMENT_REJECT_NOT_ALLOWED`: se
  reporta una novedad). Queda la constancia en `delivery_assignment_rejection` y un evento
  ASSIGNMENT_REJECTED (solo admin); el pedido pasa al siguiente candidato con las reglas de arriba,
  sin nadie que ya lo haya rechazado. Sin candidato queda sin domiciliario y se avisa a los
  superadmins.
- **D-8:** el admin no puede asignar a un domiciliario fuera de línea, con novedad
  abierta o de otra ciudad (409 `COURIER_UNAVAILABLE`, `COURIER_HAS_INCIDENT`,
  `COURIER_OTHER_CITY`). Tampoco puede conectarlo con una novedad abierta.
- Eventos de dominio después del commit: `delivery.courier-assigned`,
  `delivery.courier-unassigned` y `delivery.failed`. Un oyente los registra en el log y
  `NotificationsListener` crea los avisos (ver «Reseñas y notificaciones»).

## Contacto durante la entrega (chat y llamada)

| Endpoint                                                                           | Rol        | Qué hace                                                          |
| ---------------------------------------------------------------------------------- | ---------- | ----------------------------------------------------------------- |
| `GET /v1/orders/:orderId/chat/messages?after=&limit=`                              | CUSTOMER   | Conversación con el domiciliario (sondeo por cursor)              |
| `POST /v1/orders/:orderId/chat/messages` (`{ quickReply }` o `{ text }`)           | CUSTOMER   | Escribir al domiciliario                                          |
| `GET …/chat/unread-count`, `POST …/chat/read`                                      | CUSTOMER   | No leídos y marcar como leído                                     |
| `GET/POST /v1/courier/me/deliveries/:orderId/chat/messages` (+ unread-count, read) | COURIER    | Lo mismo para el domiciliario asignado ahora                      |
| `POST /v1/courier/me/deliveries/:orderId/call-attempts`                            | COURIER    | Registra que tocó "Llamar al cliente" (quién y cuándo)            |
| `GET /v1/admin/orders/:orderId/chat/messages`                                      | SUPERADMIN | Solo lectura, si hay NO_RECIBIDO o una novedad durante la entrega |

- **Ventana:** se abre al verificar el QR de recogida (EN_CAMINO). Antes: 409 `CHAT_NOT_OPEN`. Al
  entregar, no completar la entrega o cerrarse el pedido, queda en solo lectura (`window: CLOSED`,
  `canWrite: false`; escribir es 409 `CHAT_CLOSED`).
- **Quién:** el cliente del pedido y el domiciliario asignado **ahora** (si se reasigna, el anterior
  recibe 404, también al leer). Otro cliente: 404. El restaurante no lo ve.
- **Mensajes:** rápidos con código fijo (domiciliario: `ON_MY_WAY`, `ARRIVED`, `AT_GATE`,
  `CANT_FIND_ADDRESS`, `COME_OUT`; cliente: `COMING_DOWN`, `LET_IN`, `ONE_MOMENT`; la respuesta trae
  los de tu rol en `quickReplies`) o texto de hasta 500 caracteres, sin archivos. Cada mensaje avisa
  al otro participante; el aviso lleva el texto solo si es un mensaje rápido.
- **Límite:** `CHAT_MESSAGE_LIMIT` (15) mensajes por usuario y pedido en `CHAT_MESSAGE_WINDOW` (1 min):
  429 `TOO_MANY_REQUESTS` con `Retry-After`. En memoria (una instancia).
- **Sondeo:** la respuesta trae `nextAfter`; la siguiente consulta usa `?after=<nextAfter>` y solo
  recibe lo nuevo. Sin WebSocket.
- **Teléfono:** `GET /v1/courier/me/deliveries/:orderId` trae `customer.phone` solo mientras el pedido
  va en camino; en la lista, el historial y fuera de esa ventana es `null`.
- **Teléfono obligatorio para comprar:** `PATCH /v1/me { phone }` (celular `3…` o fijo `60…`, 10
  dígitos; acepta `+57`, espacios y guiones). Sin teléfono, `POST /v1/checkouts` responde 422
  `PHONE_REQUIRED`. Los clientes de demostración ya tienen uno.
- **Vivienda:** las direcciones aceptan `housingType` (`HOUSE`, `APARTMENT`, `COMPLEX`, `OFFICE`),
  `complexName`, `tower`, `apartment` y `gateInstructions` (opcionales; `null` o vacío los borra).
  Se copian a la entrega y los ven el cliente y el domiciliario; el restaurante no.

## Pagos

| Endpoint                                                      | Rol                  | Qué hace                                                            |
| ------------------------------------------------------------- | -------------------- | ------------------------------------------------------------------- |
| `POST /v1/checkouts` y `GET /v1/checkouts/:id`                | CUSTOMER             | La compra trae `payment`: estado y `session` firmada para Wompi     |
| `POST /v1/checkouts/:id/payment-attempts` (`Idempotency-Key`) | CUSTOMER             | Otro intento tras un rechazo, dentro de la hora (D-16)              |
| `POST /v1/webhooks/wompi`                                     | Público (firma)      | Eventos `transaction.updated`: 200 si es válido, 401 si la firma no |
| `GET /v1/admin/checkouts/pending-collection`                  | SUPERADMIN           | Compras con el cobro sin aprobar (pendiente, rechazado, expirado)   |
| `GET /v1/admin/checkouts/:id/payment`                         | SUPERADMIN           | El cobro de una compra, con el pagador                              |
| `POST /v1/admin/checkouts/:id/collection` (`{ reference }`)   | SUPERADMIN           | Recaudo corroborado en Wompi: aprueba toda la compra (inc. 46)      |
| `GET /v1/admin/refunds?status=PENDING\|EXECUTED`              | SUPERADMIN           | Reembolsos de pedidos pagados que se rechazaron o cancelaron        |
| `POST /v1/admin/refunds/:id/execution` (`{ reference }`)      | SUPERADMIN           | Registra un reembolso ya hecho: pagos del pedido a REFUNDED         |
| `POST /v1/dev/payments/checkouts/:id/events` (`{ status }`)   | CUSTOMER, SUPERADMIN | Solo con `PAYMENT_GATEWAY=fake`: simula el resultado del pago       |

- **Solo Wompi** (D-15): sin efectivo ni contra entrega; otro medio es 422
  `PAYMENT_METHOD_UNAVAILABLE`.
- **Un cobro por compra** (D-9): el checkout crea, por pedido, `order_payment` FOOD y
  DELIVERY en PENDING y un solo `payment_transaction` CHARGE por la suma de los totales. Ningún
  monto viene del cliente. La referencia que va a Wompi es el id del cobro (`payment.transactionId`).
- **`payment.session`** (D-2): `publicKey`, `reference`, `amountInCents` (COP × 100), `currency`,
  `integritySignature` y `webCheckoutUrl`. Sirve tanto al widget como al checkout web; solo sale
  mientras el cobro está PENDING.
- **Webhook:** verifica `signature.checksum` (y `X-Event-Checksum` si llega) con el secreto de
  eventos y la frescura del `timestamp` (`PAYMENT_WEBHOOK_MAX_AGE`). El monto y la moneda deben
  coincidir con el cobro. Duplicados y entregas simultáneas se aplican una vez. APPROVED es final;
  un APPROVED tardío (tras un rechazo, una expiración o una cancelación) se acepta y, si el pedido
  ya no sigue, deja un reembolso pendiente (D-13). Si dos intentos de la misma compra llegan
  aprobados, el segundo queda como reembolso pendiente sin pedido (`reason: DUPLICATE_CHARGE`).
- **Reintento (D-16):** tras un rechazo, dentro de la hora, `POST /v1/checkouts/:id/payment-attempts`
  abre un cobro nuevo (referencia nueva, mismo monto recalculado). La misma `Idempotency-Key`
  devuelve el mismo intento (200). 409 `PAYMENT_ALREADY_APPROVED`, `PAYMENT_EXPIRED` (compra
  nueva), `PAYMENT_STILL_PENDING` o `PAYMENT_RETRY_ORDERS_CLOSED`. `payment` trae `attempts` y
  `retryAllowed`; `expiresAt` es el de la compra.
- **Reembolsos** (D-14, por ahora): no se llama a la API de la pasarela. El admin hace el
  reembolso fuera del sistema y lo registra con su referencia. Un pedido cancelado o rechazado sin
  pagar deja sus conceptos en REJECTED.
- **Expiración** (D-12): cada minuto, las compras sin pago aprobado con más de
  `PAYMENT_PENDING_TTL` (1h) desde su creación: el intento PENDING pasa a VOIDED (`expired: true`),
  los pedidos se cancelan y el inventario vuelve una vez. Un rechazo de la pasarela no cancela nada
  antes de la hora.
- El restaurante solo ve si el pedido está pagado (D-15); el domiciliario no ve nada del cobro. Los logs nunca incluyen el cuerpo del
  webhook, los secretos, las llaves, `Idempotency-Key` ni `X-Event-Checksum`.
- El adaptador de Wompi sigue la documentación pública, pero **no está verificado contra el
  sandbox** todavía (no hay llaves de prueba).

### Simular pagos en desarrollo

Con `PAYMENT_GATEWAY=fake` (el valor por defecto fuera de producción) la API firma con llaves de
prueba propias y no habla con Wompi. Después de un checkout, el cliente de la compra (o el admin)
simula el resultado; el evento firmado entra por el mismo camino que el webhook real:

```bash
# Pago aprobado: todos los pedidos de la compra quedan con el pago APPROVED.
curl -X POST http://localhost:3001/v1/dev/payments/checkouts/<checkoutId>/events \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"status":"APPROVED"}'

# Rechazado por la pasarela (también VOIDED o ERROR): el cobro queda DECLINED y los pedidos igual.
curl -X POST http://localhost:3001/v1/dev/payments/checkouts/<checkoutId>/events \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"status":"DECLINED"}'
```

La respuesta es `{ "outcome": "APPLIED" | "DUPLICATE" | "IGNORED" | "REJECTED", "gatewayTransactionId" }`.
Las pruebas firman sus propios eventos con `signFakeEvent` (`src/modules/payments/gateway/fake.gateway.ts`).
Para usar Wompi de verdad: `PAYMENT_GATEWAY=wompi`, las cuatro llaves `WOMPI_*` y, en producción,
`WOMPI_API_URL=https://production.wompi.co/v1`. En el dashboard de Wompi, la URL de eventos es
`https://<host>/v1/webhooks/wompi`.

## Finanzas, liquidaciones y administración

| Endpoint                                                           | Rol        | Qué hace                                                             |
| ------------------------------------------------------------------ | ---------- | -------------------------------------------------------------------- |
| `GET /v1/restaurant/me/finance` y `GET /v1/courier/me/finance`     | Proveedor  | Bruto, comisión y neto consolidados; neto pendiente y pagado         |
| `GET /v1/admin/metrics?restaurantId=`                              | SUPERADMIN | Pedidos activos, restaurantes activos, ingreso de la plataforma      |
| `GET/POST /v1/admin/commission-rules`                              | SUPERADMIN | Comisiones por defecto (solo inserción; la nueva rige desde ya)      |
| `GET/POST/PATCH/DELETE /v1/admin/delivery-fee-tiers`               | SUPERADMIN | Tramos de distancia y tarifa (la tabla general no queda vacía)       |
| `GET/POST/PATCH /v1/admin/platform-promotions`                     | SUPERADMIN | Promociones de Corrientazo: vigencia, pausar o activar               |
| `GET/POST/PATCH /v1/admin/restaurants`                             | SUPERADMIN | Alta (RN-31, por invitación), comisión y suspensión                  |
| `GET/PUT /v1/admin/{restaurants,couriers}/:id/payout-account`      | SUPERADMIN | Cuenta vinculada: beneficiario Wompi y cuenta enmascarada            |
| `GET /v1/admin/payouts?status=PENDING\|PAID`                       | SUPERADMIN | Pedidos entregados con el estado de liquidación de cada proveedor    |
| `POST /v1/admin/orders/:id/delivery-review`                        | SUPERADMIN | Corroborar la entrega (DELIVERY_REVIEWED)                            |
| `POST /v1/admin/orders/:id/payouts/{restaurant,courier}/authorize` | SUPERADMIN | Autorizar el pago: copia cuenta, neto y comisión (PAYOUT_AUTHORIZED) |
| `POST /v1/admin/orders/:id/payouts/{restaurant,courier}/paid`      | SUPERADMIN | Registrar el pago hecho en Wompi (`{ wompiReference }`, PAYOUT_PAID) |
| `GET /v1/admin/orders?restaurantId=&status=`                       | SUPERADMIN | Pedidos de la plataforma (un estado o `ACTIVE`)                      |
| `GET /v1/admin/users`, `PATCH /v1/admin/users/:id/status`          | SUPERADMIN | Usuarios; activar o suspender (revoca las sesiones)                  |
| `POST /v1/admin/users/superadmins`                                 | SUPERADMIN | Alta de otro superadministrador por invitación                       |

- **Liquidar** (RN-29, ADR-23): requiere el pedido DELIVERED con los dos QR y las finanzas
  consolidadas, la entrega corroborada, el cobro de comida y domicilio aprobado (D-19), sin
  reembolsos (D-18), cuenta vinculada y neto positivo; los motivos son los de `payoutReadiness` del
  frontend (`blockedReason` en la respuesta, `details.reason` en el 409 `PAYOUT_NOT_READY`). Un
  NO_RECIBIDO no se liquida (D-4). **No se mueve dinero:** el admin paga en "Pagos a terceros" de
  Wompi y registra la referencia (única sin distinguir mayúsculas).
- **Cuenta vinculada:** nunca el número completo; con `•` o `*` y a lo sumo cuatro dígitos visibles
  (D-17). Una nueva desactiva la anterior; lo ya autorizado conserva su copia.
- **Comisiones:** cada pedido guarda sus porcentajes. Una regla por defecto nueva solo afecta a los
  proveedores que se creen después; cambiar la comisión de un proveedor, solo a sus pedidos futuros.
- **Suspender** una cuenta corta el acceso desde la siguiente petición (403 `ACCOUNT_INACTIVE`, el
  contrato de la Fase 1) y revoca sus refresh tokens. Nadie se suspende a sí mismo y siempre queda
  un superadministrador activo. Los pedidos en curso no se tocan (D-20).
- Los eventos PAYOUT_AUTHORIZED y PAYOUT_PAID solo los ve el admin (D-22).
- Demostración: r1 y d1 tienen cuenta vinculada y el pedido entregado (COR-1050) queda corroborado,
  listo para autorizar, como `demoPayableOrder` del frontend.

## Reseñas y notificaciones

| Endpoint                                                          | Rol        | Qué hace                                                                          |
| ----------------------------------------------------------------- | ---------- | --------------------------------------------------------------------------------- |
| `POST /v1/reviews/photo-uploads`                                  | CUSTOMER   | URL firmada para subir una foto directo a S3/MinIO (`{ contentType, sizeBytes }`) |
| `POST /v1/orders/:id/review`                                      | CUSTOMER   | Reseña de un pedido DELIVERED propio, con hasta tres `photoKeys`                  |
| `GET /v1/orders/:id/review`                                       | CUSTOMER   | La reseña propia del pedido (404 si no hay)                                       |
| `GET /v1/restaurants/:id/reviews`, `GET /v1/products/:id/reviews` | Público    | Reseñas visibles, de la más reciente, paginadas                                   |
| `GET /v1/restaurant/me/reviews`                                   | RESTAURANT | Reseñas propias (también las ocultas), con el cliente y el pedido                 |
| `POST /v1/restaurant/me/reviews/:id/response`                     | RESTAURANT | Respuesta pública (una sola)                                                      |
| `POST` y `DELETE /v1/restaurant/me/reviews/:id/report`            | RESTAURANT | Reportar para moderación o retirar el reporte                                     |
| `GET /v1/admin/reviews?status=REPORTED\|HIDDEN\|ALL`              | SUPERADMIN | Cola de moderación (reportadas sin revisar, la más antigua primero)               |
| `POST /v1/admin/reviews/:id/hide`, `POST …/restore`               | SUPERADMIN | Ocultar, o volver a mostrar / descartar el reporte                                |
| `GET /v1/notifications?unread=`, `GET …/unread-count`             | Todos      | Avisos propios, paginados, con el contador de no leídas                           |
| `POST /v1/notifications/:id/read`, `POST …/read-all`              | Todos      | Marcar una (idempotente) o todas como leídas                                      |

- **Reseñar:** solo el cliente del pedido y solo DELIVERED (otro cliente o inexistente: 404;
  no entregado: 409 `ORDER_NOT_REVIEWABLE`). Una por pedido (`uq_review_order`: 409
  `REVIEW_ALREADY_EXISTS`, también con dos envíos simultáneos). Calificaciones de comida y entrega
  de 1 a 5, comentario obligatorio y `recommendations` opcional. Sin plazo y sin edición (D-23).
- **Fotos:** el navegador pide la URL (JPG, PNG o WebP, máximo 8 MB), sube con `PUT` y los
  `headers` devueltos (tipo y tamaño exactos van firmados; vence en `S3_UPLOAD_URL_TTL`), y envía
  la `key` en `photoKeys`. Al crear la reseña se verifica que cada objeto exista, esté bajo el
  prefijo del cliente (`reviews/<usuario>/`), tenga el tipo firmado, su contenido real sea de ese
  tipo (firma de los primeros bytes: `INVALID_CONTENT` si no) y no esté en otra reseña; si no,
  422 `INVALID_REVIEW_PHOTO` con el motivo por foto. Las lecturas devuelven URL firmadas de vida
  corta (`S3_DOWNLOAD_URL_TTL`). Si el almacenamiento no responde: 503 `STORAGE_UNAVAILABLE`.
- **Público:** sin datos del cliente salvo `reviewerName` ("Camila R.", D-24). La calificación
  (`rating: { foodRatingAvg, deliveryRatingAvg, reviewCount }`) sale de `v_restaurant_rating` en el
  catálogo, el detalle del restaurante y `/restaurant/me`; la del producto, de las reseñas de los
  pedidos que lo incluyen (directo o por su promoción; la reseña es del pedido, hallazgo 22).
- **Moderación (D-25):** reportar deja la reseña en la cola; el admin la oculta (sale del público y
  de la calificación) o la mantiene visible (`restore`). Ya moderada, el restaurante no la vuelve a
  reportar. El cliente ve la suya con `hidden: true`.
- **Notificaciones (D-26):** se crean después del commit a partir de los eventos de dominio. Pedido
  nuevo → restaurante, cuando el pago queda aprobado (D-15); reseña nueva → restaurante; cambios de
  estado → cliente (y el restaurante si otro cancela; la cancelación por pago vencido, solo al
  cliente); rechazo sin otro domiciliario y suspensión con pedidos en curso (D-20) → superadmins; asignación y
  liberación → domiciliario; pedido listo (READY) → también el domiciliario asignado, haya aceptado
  o no ("COR-x está listo. Ya puedes recogerlo en …"; si se asigna con el pedido ya listo, el aviso
  de asignación lo dice); NO_RECIBIDO → cliente, restaurante y superadmins; pago aprobado o no
  aprobado → cliente; liquidación pagada → proveedor. Nadie recibe aviso de lo que hizo él mismo. Si
  guardar el aviso falla, se registra en el log y el pedido no se revierte. Sin push, correo ni
  websockets: el frontend consulta `/notifications`.
- **Rate limiting:** checkout, QR de recogida y entrega, crear reseña, URL de subida y webhook
  tienen un límite por IP (`SENSITIVE_THROTTLE_IP_LIMIT`, 120/min) y, con sesión, por usuario
  (`SENSITIVE_THROTTLE_USER_LIMIT`, 30/min): 429 `TOO_MANY_REQUESTS`. Los contadores viven en
  memoria (una instancia). Detrás de un proxy, configura `TRUST_PROXY` (número de proxies o lista
  de subredes) para que cuente la IP real.

### Ver las fotos en MinIO

La API crea el bucket (`S3_BUCKET`, por defecto `corrientazo-reviews`) al arrancar si no existe
(`S3_CREATE_BUCKET=true`; en producción, `false` y el bucket ya creado). Para verlo:

1. Abre la consola en http://localhost:9001 e inicia sesión con `S3_ACCESS_KEY_ID` y
   `S3_SECRET_ACCESS_KEY` (en docker-compose, los valores por defecto de `docker-compose.yml`).
2. Entra a **Object Browser → corrientazo-reviews → reviews/<id del cliente>/**.

En docker-compose la API habla con `http://minio:9000`, pero firma las URL del navegador con
`S3_PUBLIC_ENDPOINT` (`http://localhost:9000`). El bucket es privado: las fotos solo se leen con
las URL firmadas que devuelven las reseñas.

## Huecos de la integración (Fase 9)

Lo que el frontend necesitaba y la API no tenía.

| Endpoint                                                   | Acceso     | Qué hace                                                                         |
| ---------------------------------------------------------- | ---------- | -------------------------------------------------------------------------------- |
| `GET /v1/restaurants/:id/custom-menu-options?mealService=` | público    | Menú al gusto: opciones activas agrupadas por grupo, con precio                  |
| `GET /v1/products?restaurantId=`                           | público    | Productos de un restaurante; se combina con `cityId`, `mealService`, `type`, `q` |
| `PATCH /v1/restaurant/me`                                  | RESTAURANT | Perfil (nombre, descripción, imagen, sector, dirección, coordenadas) y reglas    |
| `POST /v1/restaurant/me/images/uploads`                    | RESTAURANT | URL firmada para subir una imagen del restaurante, un producto o una promoción   |

- **Menú al gusto:** `[{ group: { id, mealService, name, sortOrder }, options: [{ id, name,
description, price }] }]`, por servicio (desayuno, almuerzo, cena), grupo (`sort_order`) y
  nombre, solo de los servicios que el restaurante tiene activos (D-29; los restaurantes traen
  `activeMealServices`). 404 `RESTAURANT_NOT_FOUND` si el restaurante no existe o está suspendido. Con los `id`
  elegidos: `POST /v1/cart/items { type: "CUSTOM_MEAL", restaurantId, mealService, optionIds }`.
- **Destino del pedido:** `GET /v1/orders/:id` trae `destination { label, addressLine, sector,
reference, latitude, longitude }`, la copia guardada en `delivery` al pagar.
  `GET /v1/restaurant/me/orders/:id` trae `destination` **sin coordenadas** (el frontend solo
  mostraba el texto). El domiciliario ya lo veía en sus entregas.
- **Acciones válidas:** los pedidos del cliente y del restaurante traen `allowedTransitions` (los
  estados a los que ese rol puede llevarlo ahora; `["CANCELLED"]` = el cliente puede cancelar).
- **Perfil:** solo cambia lo enviado. `latitude` y `longitude` van juntas. Renombrar no cambia el
  slug; la ciudad, el estado y la comisión son del admin (400 si se envían) (D-30).

### Imágenes del catálogo

1. `POST /v1/restaurant/me/images/uploads { target: RESTAURANT | PRODUCT | PROMOTION, contentType:
image/jpeg | image/png | image/webp, sizeBytes }` (máximo 8 MB) → `{ key, uploadUrl, method,
headers, expiresAt }`.
2. `PUT` del archivo a `uploadUrl` con los `headers` indicados, antes de `expiresAt`.
3. Enviar `key` como `imageUrl` en `PATCH /v1/restaurant/me`, o al crear o editar el producto
   (`/v1/restaurant/me/products`) o la promoción independiente (`/v1/restaurant/me/promotions`).

- La clave es `restaurants/<restaurante>/<restaurant|product|promotion>/<uuid>.<ext>`. Al guardar,
  la API verifica que sea del restaurante y que el objeto exista con el tipo y el tamaño
  permitidos y un contenido real de ese tipo: si no, 422 `INVALID_IMAGE` con `details.reason`
  (`NOT_OWNED`, `NOT_UPLOADED`, `INVALID_TYPE`, `INVALID_CONTENT`, `TOO_LARGE`). Si el almacenamiento no responde, 503 `STORAGE_UNAVAILABLE`.
- Las URL externas http(s) se siguen aceptando y se devuelven tal cual.
- Al leer (catálogo, perfil, promociones, carrito), una clave sale como URL firmada de
  `S3_IMAGE_URL_TTL` (12 h por defecto). El frontend debe usar `imageUrl` tal como llega y no
  guardarla: al recargar los datos recibe una nueva.

### OpenAPI

Cada respuesta de error documentada usa el esquema común `ApiErrorResponseDto` (`{ statusCode,
code, message, details }`). `limit` y `offset` son `number`; `customer` (entregas del
domiciliario y fallas del admin) y `city` (restaurantes del admin) tienen su tipo.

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

### Cuentas de demostración

Son las únicas 15 cuentas que se crean, todas con la clave `Demo123!`
(ver [`demo-data.ts`](src/database/seeds/demo-data.ts)):

| Rol                | Correo                           | Quién / qué                  |
| ------------------ | -------------------------------- | ---------------------------- |
| Cliente            | `cliente@corrientazo.demo`       | Camila Ramírez (con pedidos) |
| Cliente            | `laura@corrientazo.demo`         | Laura Gómez                  |
| Cliente            | `mariana@corrientazo.demo`       | Mariana Torres               |
| Cliente            | `juan.c@corrientazo.demo`        | Juan Camilo                  |
| Restaurante        | `restaurante@corrientazo.demo`   | Cocina de Doña María         |
| Restaurante        | `restaurante2@corrientazo.demo`  | El Fogón de la Abuela        |
| Restaurante        | `restaurante3@corrientazo.demo`  | Sazón del Barrio             |
| Restaurante        | `restaurante4@corrientazo.demo`  | La Olla de Doña Luz          |
| Restaurante        | `restaurante5@corrientazo.demo`  | El Buen Almuerzo             |
| Restaurante        | `restaurante6@corrientazo.demo`  | Desayunos de Casa            |
| Domiciliario       | `domiciliario@corrientazo.demo`  | Juan David                   |
| Domiciliario       | `domiciliario2@corrientazo.demo` | Andrea López                 |
| Domiciliario       | `moto3@corrientazo.demo`         | Carlos Ruiz                  |
| Domiciliario       | `moto4@corrientazo.demo`         | Diana Torres                 |
| Superadministrador | `admin@corrientazo.demo`         | Santiago Admin               |

Camila (`cliente@`) tiene tres pedidos de demostración en Cocina de Doña María: entregado, en
preparación y pendiente de pago (`seed-orders.ts`, solo con `npm run seed` o
`SEED_DEMO_DATA=true`; las pruebas no los siembran).

Las cuentas que se registren mientras pruebas quedan guardadas en el volumen de Docker. Para
volver a dejar solo estas 15, borra los volúmenes y levanta de nuevo (también borra las imágenes
subidas a MinIO):

```bash
docker compose down -v
docker compose up -d --build
```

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
- Cada contexto tiene hasta tres tipos de migración, en este orden:
  1. **Generada** (`<Contexto>Schema`): crea la estructura (tablas, CHECK, índices, FK) desde las
     entidades.
  2. **A mano** (`<Contexto>Triggers`): lo que TypeORM no genera (extensiones, funciones,
     triggers), con `queryRunner.query` y siempre con `down`.
  3. **De datos** (`Reference<Algo>`): los datos de referencia de la plataforma (schema.sql §14).
     Corren en todos los ambientes, son idempotentes (`ON CONFLICT DO NOTHING`) y su `down`
     borra exactamente lo que insertaron. Si hay filas que los referencian, la FK impide el `down`.
- Los datos de referencia de una tabla llegan con la migración de datos de la fase que la crea.
- Las columnas generadas (`GENERATED ALWAYS … STORED`) se declaran en la entidad con
  `generatedType` y `asExpression`; TypeORM guarda sus expresiones en `typeorm_metadata` para
  detectar deriva.
- `schema.sql` ya no se ejecuta: es el documento de diseño. Nunca se edita una migración ya
  aplicada; se crea otra.
- Los comandos de migración fuera de Docker leen `DATABASE_URL` del `.env`: créalo antes con
  `cp .env.example .env` (sus valores apuntan al PostgreSQL de `docker compose`).
- Deriva: `npm run migration:check` (y la e2e `test/database.e2e-spec.ts`, que también corre en CI)
  fallan si las entidades y las migraciones no coinciden. La e2e verifica además que el `down` de
  todas las migraciones deja la base vacía.

| Migración                                 | Origen   | Contenido                                                                                                                                                                                                       |
| ----------------------------------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `1798070400000-DatabaseFoundations`       | a mano   | Extensión `citext` y función `fn_set_updated_at()`                                                                                                                                                              |
| `1798116404111-IdentitySchema`            | generada | `app_user`, `user_identity`, `auth_refresh_token`, `password_reset_token`                                                                                                                                       |
| `1798116500000-IdentityTriggers`          | a mano   | Trigger `trg_app_user_updated_at`                                                                                                                                                                               |
| `1798117394022-RestaurantsSchema`         | generada | `city`, `restaurant`, `restaurant_service`, `service_schedule`                                                                                                                                                  |
| `1798117500000-RestaurantsTriggers`       | a mano   | Triggers `trg_<tabla>_updated_at` de esas cuatro tablas                                                                                                                                                         |
| `1798117600000-ReferenceCities`           | de datos | Armenia, Pereira y Manizales (ids fijos)                                                                                                                                                                        |
| `1798126667524-CatalogSchema`             | generada | `allergen`, `product`, `product_ingredient`, `product_allergen`, `promotion`, `menu_option_group`, `custom_menu_option`                                                                                         |
| `1798126700000-CatalogTriggers`           | a mano   | Triggers `trg_<tabla>_updated_at` de `product`, `promotion` y `custom_menu_option`                                                                                                                              |
| `1798126800000-ReferenceMenuOptionGroups` | de datos | Los 23 grupos del menú al gusto (`groupsByService` del frontend)                                                                                                                                                |
| `1798141028087-CustomerAccountSchema`     | generada | `customer_address`, `cart`, `cart_item`, `cart_item_option`, `delivery_fee_tier`                                                                                                                                |
| `1798141100000-CustomerAccountTriggers`   | a mano   | Triggers `trg_<tabla>_updated_at` de esas tablas y `uq_delivery_fee_tier` como UNIQUE NULLS NOT DISTINCT                                                                                                        |
| `1798141200000-ReferenceDeliveryFeeTiers` | de datos | Los 5 tramos globales de la tarifa de domicilio (`config.rates`)                                                                                                                                                |
| `1798144000000-OrderingSequences`         | a mano   | Secuencia `order_number_seq` (desde 1050), que usa el DEFAULT de `customer_order.order_number`                                                                                                                  |
| `1798144178908-OrderingSchema`            | generada | `commission_rule`, `platform_payment_method`, `platform_promotion`, `checkout`, `customer_order`, `order_item`, `order_item_option`, `order_event`                                                              |
| `1798144300000-OrderingTriggers`          | a mano   | `fn_forbid_mutation()` y triggers de solo inserción (`order_event`, `commission_rule`), `updated_at`, `uq_commission_rule` NULLS NOT DISTINCT, índices `created_at DESC` y la vista `v_current_commission_rule` |
| `1798144400000-ReferencePlatformConfig`   | de datos | Medio de pago `WOMPI` y regla global de comisiones (15 % comida, 10 % domicilio)                                                                                                                                |
| `1798151371950-LogisticsSchema`           | generada | `courier_company`, `courier`, `courier_incident`, `delivery`                                                                                                                                                    |
| `1798151500000-LogisticsTriggers`         | a mano   | `trg_courier_availability_guard`, `trg_courier_incident_goes_offline`, `updated_at` e índice `ix_courier_incident_courier` DESC                                                                                 |

Seeds: `npm run seed` siembra **solo datos de demostración**, nunca de referencia (esos están en
las migraciones de datos). Solo inserta en tablas que ya existen. Hoy siembra:

- los usuarios de demostración;
- los 6 restaurantes, con sus dueños `restaurante@…` y `restaurante2…6@corrientazo.demo`, y sus
  servicios y franjas;
- los 24 productos, con sus ingredientes y alérgenos;
- las 2 promociones independientes de Cocina de Doña María;
- sus 20 opciones del menú al gusto;
- las 2 direcciones de Camila (`cliente@corrientazo.demo`): Casa (principal) y Oficina, con las
  coordenadas que ya trae el frontend;
- un carrito vacío por cliente demo;
- la empresa Rápidos del Eje y los 4 domiciliarios (`domiciliario@`, `domiciliario2@`, `moto3@`,
  `moto4@`), con la posición del frontend como última conocida.

Es idempotente y no sobrescribe lo editado: las franjas de un servicio solo se siembran al crearlo,
los ingredientes y alérgenos, al crear el producto, y una dirección sembrada no se impone como
principal si el cliente ya eligió otra. Todavía no siembra pedidos de demostración
(dependen de los pagos, Fase 7).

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
│   │   ├── geo/            # Puerto DistanceService y adaptador haversine (D-3)
│   │   ├── logging/        # pino con id por petición (X-Request-Id)
│   │   ├── mail/           # Puerto MailService y adaptador de desarrollo
│   │   ├── pagination/     # PageQueryDto (limit/offset) y forma de página
│   │   ├── time/           # Hora y fecha de Bogotá (día, minuto del día, AAAA-MM-DD)
│   │   └── validation/     # ValidationPipe global con mensajes en español
│   ├── database/
│   │   ├── data-source.ts  # DataSource del CLI de TypeORM
│   │   ├── migrations/     # Migraciones versionadas
│   │   ├── seeds/          # Datos de demostración (equivalentes a createSeed() del frontend)
│   │   └── transformers/   # numeric(12,0) ↔ bigint para el dinero en COP
│   └── modules/            # Un módulo por contexto de dominio (hoy: health, identity, territory, restaurants, catalog, customer-account, finance, ordering, logistics, payments, admin, reviews, notifications)
└── test/                   # Pruebas e2e (Testcontainers)
```

## Convenciones

- Prefijo global `/v1`. Errores siempre con el formato
  `{ statusCode, code, message, details? }`; `message` en español.
- Violaciones de integridad de PostgreSQL: `23505` → 409, `23514` → 422, `23503` y `23502` → 400.
  Solo se expone el nombre de la restricción, la tabla o la columna, nunca los valores.
- Dinero en COP como `bigint` en TypeScript (`moneyTransformer`), nunca `number`.
- Logs JSON por stdout con `X-Request-Id`; las cabeceras con credenciales, `Idempotency-Key` y
  `X-Event-Checksum` se ocultan. Nunca se
  registran contraseñas, tokens ni enlaces con token (salvo el adaptador de correo de desarrollo).
- Errores de validación: 400 `VALIDATION_ERROR` con `details: [{ field, messages }]` en español.

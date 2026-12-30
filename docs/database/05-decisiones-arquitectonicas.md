# 5. Justificación de las decisiones arquitectónicas

Cada decisión tiene el formato contexto → decisión → alternativas descartadas → consecuencias.

## ADR-01 · PostgreSQL relacional como única fuente de verdad
- **Contexto:** el dominio es transaccional (inventario, dinero, estados) y tiene relaciones fuertes.
- **Decisión:** PostgreSQL ≥ 15, con la integridad en la BD siempre que sea declarable.
- **Descartado:** NoSQL documental (replicaría el `localStorage` actual sin garantías de integridad).
- **Consecuencia:** se usan CHECK, FK compuestas, índices parciales y columnas generadas, y la
  lógica que depende del contexto (máquina de estados, horarios) queda en NestJS.

## ADR-02 · Inglés y `snake_case` en el modelo físico
- **Decisión:** tablas y columnas en inglés (decisión del product owner); documentación en español.
- **Consecuencia:** el [glosario](02-modelo-logico.md#21-glosario-de-nombres) mapea los términos.
  Las entidades TypeORM usan `camelCase` con `SnakeNamingStrategy`.

## ADR-03 · UUID como clave primaria
- **Decisión:** `uuid` (`gen_random_uuid()`) en las entidades de negocio.
- **Por qué:** los ids aparecen en URLs (`/pedidos/:id`); un UUID no se puede adivinar ni revela
  volumen. Además se pueden generar en el cliente para idempotencia.
- **Excepciones:** `order_event` usa `bigint identity` (alto volumen, interno, ordenable);
  los catálogos pequeños, `smallint`; `platform_payment_method`, una clave natural (`code`).
- **Contra:** índices algo más grandes. Es aceptable a esta escala.

## ADR-04 · Enumeraciones como `varchar + CHECK`
- **Por qué:** agregar un valor a un `ENUM` nativo es incómodo en migraciones y no se puede
  quitar. Un CHECK se reemplaza en una sola migración y TypeORM lo maneja como `varchar`.
- **Descartado:** tablas de catálogo para todos los estados (más JOINs sin beneficio). Sí se usan
  tablas cuando el valor lleva atributos propios (`platform_payment_method`, `menu_option_group`,
  `allergen`).

## ADR-05 · Dinero en `numeric(12,0)` COP
- **Por qué:** el frontend redondea a pesos enteros; `numeric` evita los errores de coma
  flotante; 12 dígitos alcanzan para 999 mil millones.
- **Consecuencia:** si algún día se opera en otra moneda con centavos, se migra a `numeric(14,2)`
  con columna `currency`.

## ADR-06 · Copias inmutables en el pedido
- **Contexto:** el frontend ya guarda `name`, `unitPrice`, `addressSnapshot` y los porcentajes en
  el pedido, y el admin advierte que "pedidos anteriores no cambiaron" [C].
- **Decisión:** el pedido, sus líneas, sus opciones y la entrega guardan copias de lo pactado.
  Las FKs al catálogo se conservan para análisis (y se ponen en NULL si la opción se elimina).
- **Consecuencia:** no es redundancia en el sentido de la 3FN, porque es otro hecho: *lo que se
  vendió*. El catálogo puede cambiar sin afectar el historial ni la contabilidad.

## ADR-07 · Montos derivados como columnas generadas
- **Decisión:** `total_amount`, comisiones, netos y `line_total` son `GENERATED ALWAYS … STORED`.
- **Por qué:** se leen todo el tiempo (finanzas, listados) y así **no pueden quedar
  inconsistentes**. Las fórmulas son las mismas del frontend (`Math.round`), verificado con
  datos de prueba.
- **Contra:** cambiar una fórmula exige una migración. Es lo correcto en datos financieros.

## ADR-08 · Compra (`checkout`) como agregado que agrupa pedidos
- **Contexto:** un carrito con N restaurantes genera N pedidos [C]; con pasarela el cobro es
  único (decisión 10).
- **Decisión:** `checkout` guarda medio de pago, modo y hora de entrega e idempotencia;
  `payment_transaction` cuelga de la compra; el estado de cobro por concepto cuelga de cada
  pedido (`order_payment`).
- **Consecuencia:** se puede reembolsar un solo pedido (`payment_transaction.order_id` en un
  REFUND) sin tocar los demás.

## ADR-09 · La entrega es una entidad propia (1:1 con el pedido)
- **Por qué:** tiene su propio ciclo (asignación y aceptación), su actor (el domiciliario), sus
  permisos (el domiciliario no debe poder modificar el pedido) y datos que solo le importan a la
  logística (código, destino, distancia, incidencia).
- **Descartado:** columnas en `customer_order` (mezcla responsabilidades y amplía los bloqueos).
- **Consecuencia:** la PK de `delivery` es `order_id`, lo que garantiza el 1:1 sin columnas extra.

## ADR-10 · Pago en dos niveles: estado por concepto y transacciones con la pasarela
- **Contexto:** el frontend tiene `foodPaymentStatus` y `deliveryPaymentStatus` [C], el admin
  aprueba pagos manuales [C] y se integrará una pasarela [D].
- **Decisión:** `order_payment` (2 filas por pedido) registra *si ya se pagó* cada concepto y
  quién lo aprobó; `payment_transaction` registra *cada interacción* con la pasarela (cobro,
  reintento, rechazo, reembolso) con idempotencia y la referencia externa.
- **Descartado:** guardar el monto en `order_payment`, porque se deriva del pedido (3FN).
- **Consecuencia:** el efectivo y las transferencias manuales no generan transacciones; las
  tarjetas sí.
- **Actualización (Wompi):** el frontend ya recauda solo por Wompi. El cobro de la compra es una
  `payment_transaction` con `gateway = 'WOMPI'`. Mientras no exista el webhook, el admin corrobora
  el recaudo en el dashboard de Wompi y lo registra (`confirmed_by_user_id`, `confirmed_at`); con el
  webhook esos campos quedan en NULL. El catálogo de medios conserva CASH y MANUAL_TRANSFER para
  el futuro, pero hoy solo se siembra WOMPI.

## ADR-11 · Servicio del producto separado de su tipo
- **Contexto:** las categorías `Combos` y `Promociones` se validaban siempre contra el horario
  del almuerzo, lo que rompe el combo "Desayuno para dos" [C].
- **Decisión:** `product.meal_service` (obligatorio, rige el horario) + `product.product_type`
  (DISH, COMBO). La categoría "Promociones" desaparece; una promoción es solo la entidad
  `promotion` (decisión 2).

## ADR-12 · Menú al gusto y promociones independientes como tipos de línea
- **Contexto:** el frontend crea un producto falso (`customOrder: true`, `stock: 999`) para
  meterlos al carrito [C].
- **Decisión:** `item_type` ∈ {PRODUCT, PROMOTION, CUSTOM_MEAL}, con CHECK de coherencia por
  tipo, y `cart_item_option` / `order_item_option` para las opciones elegidas.
- **Consecuencia:** el catálogo queda limpio y el restaurante ve exactamente qué eligió el cliente.

## ADR-13 · Horario normalizado por día
- **Decisión (7):** `restaurant_service` (servicio activo) + `service_schedule` (una franja por
  día). El "activo" depende del servicio y no del día, por eso está en otra tabla (3FN).
- **Fuera de alcance:** varias franjas en un mismo día (p. ej. un almuerzo partido). Se habilita
  quitando `UNIQUE (restaurant_service_id, weekday)` y agregando una validación de solapamiento.

## ADR-14 · Comisión por proveedor y configuración por defecto versionada
- **Contexto:** el frontend pasó a guardar `serviceCommissionPct` en cada restaurante y
  domiciliario; la comisión del pedido sale del proveedor y la configuración global solo da el
  valor inicial de los proveedores nuevos [C].
- **Decisión:** `restaurant.service_commission_pct` y `courier.service_commission_pct` (NOT NULL;
  se copian de la regla por defecto al crear). El pedido sigue congelando ambos porcentajes; si el
  admin reasigna el domiciliario, se recalcula el de domicilio con el del nuevo domiciliario.
  `commission_rule` queda como **comisión por defecto**: de solo inserción con `effective_from`
  (historia auditable de quién cambió qué y cuándo) y `city_id` opcional que sustituye a la global.
- **Descartado:** dejar la comisión del proveedor en NULL para heredar la regla vigente. El
  frontend copia el valor al crear, así que un cambio del valor por defecto no afecta a los
  proveedores existentes; NOT NULL refleja eso y evita una cadena de respaldo.
  `delivery_fee_tier` no se versiona, porque el pedido ya congela la tarifa aplicada.
- **Por qué `UNIQUE NULLS NOT DISTINCT`:** impide dos reglas globales con la misma fecha.

## ADR-15 · Ciudad como catálogo
- **Por qué:** la comparación por texto libre falla ("armenia " vs "Armenia") y el selector del
  catálogo tiene las ciudades fijas en el código [C]. Con FK la regla "misma ciudad" es exacta.

## ADR-16 · Rol simple en `app_user` + perfiles 1:1
- **Decisión:** cada usuario tiene **un** rol [C]. Los perfiles `restaurant` y `courier` se
  enlazan 1:1 y una **FK compuesta `(user_id, role)`** garantiza en la BD que el dueño tiene el
  rol correcto. De paso impide cambiarle el rol a un usuario que tiene un perfil asociado.
- **Descartado:** tablas de roles y permisos (RBAC). Los permisos del frontend dependen solo del
  rol, así que sería sobrediseño.
- **Evolución:** si un restaurante necesita varios usuarios (decisión 1, a futuro), se crea
  `restaurant_member` y se elimina `restaurant.owner_user_id` (una migración pequeña).

## ADR-17 · Novedades e incidencias con historia
- **Decisión:** la novedad del domiciliario es una tabla con `resolved_at` (índice único parcial:
  una abierta). Los triggers garantizan "con novedad no hay disponibilidad" (RN-22), porque es una
  regla de seguridad operativa que no debe depender de que el servicio la recuerde.
- El NO_RECIBIDO se guarda en `delivery` con campos mínimos de resolución (decisión 9).

## ADR-18 · Auditoría
- `created_at` y `updated_at` en todas las tablas (trigger).
- `order_event` de solo inserción (trigger que bloquea UPDATE y DELETE) con actor y `metadata jsonb`.
- Responsables explícitos en las acciones sensibles: `status_changed_by_user_id`,
  `resolved_by_user_id`, `moderated_by_user_id`, `created_by_user_id`.
- **Descartado:** auditoría genérica de todas las tablas (triggers con `jsonb` diff, pgAudit).
  Se puede agregar si un regulador o auditor lo exige.

## ADR-19 · Borrado
- Pedidos, productos, restaurantes y usuarios **no se borran**: se desactivan (`active`). Las FKs
  sin `ON DELETE` (RESTRICT) lo garantizan.
- Las direcciones se borran físicamente (el pedido guarda su copia).
- Las tarjetas guardadas usan borrado lógico (`deleted_at`), porque las referencian compras y
  transacciones.
- Las tablas hijas de valor (ingredientes, franjas, líneas de carrito) usan `ON DELETE CASCADE`.

## ADR-20 · Aislamiento multi-tenant en la aplicación (RLS opcional)
- **Decisión:** los guards y repositorios de NestJS filtran siempre por `restaurant_id`,
  `courier_id` o `customer_id` según el token.
- **Por qué no RLS desde el inicio:** con TypeORM y un pool de conexiones, RLS exige
  `SET LOCAL app.user_id` en cada transacción; es viable pero complica pruebas y migraciones.
  Queda documentado como refuerzo (fase 8 del plan).

## ADR-21 · Geografía sin PostGIS
- **Decisión:** `numeric(9,6)` + haversine en el servicio (lo mismo que `geoDistance` del frontend).
- **Por qué:** los candidatos se filtran primero por ciudad (decenas de domiciliarios), así que
  no hace falta un índice espacial.
- **Evolución:** si se necesitan zonas de cobertura con polígonos o búsquedas por radio a gran
  escala, se agrega PostGIS con una columna `geography(Point)` generada.

## ADR-22 · Verificación de recogida y entrega con QR
- **Contexto:** el código de 4 dígitos se reemplazó por dos QR con tokens aleatorios; la
  recogida la registra el domiciliario al escanear (ya no el restaurante) [C].
- **Decisión:** `delivery.pickup_qr_token` y `delivery.delivery_qr_token` (`char(40)` hex) con
  `picked_up_at` y `delivered_at` como momentos de verificación. Los CHECK impiden recoger sin
  asignación aceptada y entregar sin recoger.
- **Por qué en claro y no un hash:** el restaurante y el cliente deben poder volver a mostrar el QR
  (recargar la página, otro dispositivo). Un hash obligaría a regenerarlo. La protección está en
  la API: cada token solo se entrega a quien debe mostrarlo.
- **Alternativa válida:** derivar el token con HMAC(secreto, pedido, etapa) y no guardarlo. Se
  descartó por ahora porque complica rotarlo si se filtra.

## ADR-23 · Liquidación por pedido en dos pasos y cuenta vinculada sin datos bancarios
- **Contexto:** el admin autoriza el neto de cada proveedor y luego registra la referencia del
  pago hecho en Wompi; los datos bancarios se administran en Wompi [C]. Esto resuelve la fase
  posterior que dejó la decisión 5.
- **Decisión:** `provider_payout` (una fila por pedido y proveedor) con copia de la cuenta, el
  monto y la comisión al autorizar, y `wompi_reference` + `paid_at` al pagar. `payout_account` se
  simplifica a `beneficiary_label` + `destination_masked`: ya no se guardan números de cuenta
  cifrados.
- **Consecuencia:** menos datos sensibles en la BD (no hace falta gestionar llaves de cifrado).
  Los requisitos para autorizar (QR, corroboración, recaudo, cuenta) cruzan tablas y los valida
  `PayoutService`.

## ADR-24 · Promociones de Corrientazo como FK por tipo en el pedido
- **Contexto:** se aplica como máximo una promoción de comida y una de domicilio por pedido, y
  solo si la comisión la financia [C].
- **Decisión:** `platform_promotion` + dos pares (`*_platform_promotion_id`,
  `*_discount_amount`) en `customer_order`. Un CHECK limita cada descuento a su comisión, y el
  total generado lo resta. Los netos no cambian.
- **Descartado:** una tabla intermedia pedido–promoción: con máximo una por tipo, dos columnas son
  más simples y la BD puede validar el límite.

## ADR-25 · Ubicación en vivo sin historial
- **Decisión:** solo la última posición en `courier` (con precisión y momento). Se borra al
  entregar o al dejar de compartir; la regla de 15 minutos se aplica al leer.
- **Por qué no en una tabla de puntos:** el frontend no muestra recorridos y guardar trayectos es un
  dato personal sensible sin uso. Si el volumen de actualizaciones crece, la posición puede moverse
  a Redis sin cambiar el contrato de la API.

## ADR-27 · Chat del pedido por sondeo, en la base de datos
- **Decisión (Fase 11, bloque B):** `order_chat_message` (solo inserción, id `bigserial` como cursor),
  `order_chat_read` (marca de lectura por participante) y `delivery_call_attempt`. La ventana
  (recogida → cierre), quién participa (el cliente y el domiciliario asignado **ahora**) y el solo
  lectura se calculan con `delivery` y el estado del pedido: no se copian al chat. El cliente lo lee
  por sondeo (`?after=`), sin WebSocket.
- **Por qué:** el volumen es bajo (minutos por pedido) y el sondeo reutiliza la autenticación y los
  guards de siempre. Si hace falta inmediatez, SSE sobre el mismo cursor no cambia el modelo.
- **Descartado:** marcar `read_at` en el mensaje (rompería el solo inserción); guardar solo el
  código del mensaje rápido (si cambia el texto, la conversación pasada debe verse igual).

## ADR-26 · Lo que deliberadamente no se modeló
| Elemento | Motivo |
|---|---|
| Dispersión automática a terceros con Wompi | El pago se hace a mano en el dashboard de Wompi; `provider_payout` ya guarda la referencia si después se automatiza |
| Capacidad por franja aplicada | Decisión 6A: se guarda el parámetro; se puede aplicar luego en el servicio |
| Cupones de restaurante | Solo existen descuentos de Corrientazo (`platform_promotion`) |
| Varios usuarios por restaurante | Decisión 1 |
| Historial de ubicación GPS | Solo se usa la última posición (ADR-25) |
| Push, WhatsApp, correo | El frontend no los usa; `notification` cubre el centro de actividad |
| `deliveryPaidWithFood` | No se usa en el frontend (ver inconsistencias) |

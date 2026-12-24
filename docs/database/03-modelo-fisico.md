# 3. Modelo físico (PostgreSQL ≥ 15)

La implementación está en [`schema.sql`](schema.sql). Este documento explica cómo está
construida.

## 3.1 Convenciones físicas

| Aspecto | Decisión |
|---|---|
| Motor | PostgreSQL 15 o superior (se requiere `UNIQUE NULLS NOT DISTINCT`) |
| Extensiones | `citext` (correos). `gen_random_uuid()` viene incluida desde PostgreSQL 13 |
| Esquema | `public` (lo más simple para TypeORM) |
| Nombres | `snake_case`, en singular. Prefijos de restricciones: `pk_`, `fk_`, `uq_`, `ck_`, `ix_`, `trg_`, `fn_`, `v_` |
| Claves primarias | `uuid DEFAULT gen_random_uuid()`. Excepciones: `order_event.id` (`bigint identity`, tabla de alto volumen y solo inserción), catálogos pequeños (`smallint identity`) y `platform_payment_method.code` (clave natural) |
| Dinero | `numeric(12,0)`: pesos colombianos sin decimales, igual que el frontend (`maximumFractionDigits: 0`) |
| Porcentajes | `numeric(5,2)` entre 0 y 100 |
| Coordenadas | `numeric(9,6)` (precisión de unos 10 cm). PostGIS no se usa por ahora; ver [decisiones](05-decisiones-arquitectonicas.md) |
| Fechas | `timestamptz` (UTC). Las reglas de horario se evalúan en `America/Bogota` en el servicio |
| Horas de franja | `time` (hora local de la ciudad) |
| Enumeraciones | `varchar(n)` + `CHECK`, no `ENUM` nativo, para facilitar migraciones |
| Auditoría | `created_at` y `updated_at` en toda tabla mutable; `updated_at` lo mantiene un trigger |
| Concurrencia | Columna `version` en `customer_order` (TypeORM `@VersionColumn`) |

## 3.2 Diagrama entidad-relación

```mermaid
erDiagram
    city {
        uuid id PK
        varchar name UK "con department"
        varchar department UK
        boolean active
    }
    app_user {
        uuid id PK
        citext email UK
        varchar password_hash "NULL solo si CUSTOMER"
        varchar full_name
        varchar role "CUSTOMER RESTAURANT COURIER SUPERADMIN"
        varchar avatar_url
        boolean active
        timestamptz last_login_at
    }
    user_identity {
        uuid id PK
        uuid user_id FK
        varchar provider UK "GOOGLE"
        varchar provider_subject UK
    }
    auth_refresh_token {
        uuid id PK
        uuid user_id FK
        char token_hash UK
        timestamptz expires_at
        timestamptz revoked_at
    }
    password_reset_token {
        uuid id PK
        uuid user_id FK
        char token_hash UK
        timestamptz expires_at
        timestamptz used_at
    }
    restaurant {
        uuid id PK
        uuid owner_user_id FK,UK
        uuid city_id FK
        varchar name
        varchar slug UK
        varchar public_sector
        varchar operational_address
        numeric latitude
        numeric longitude
        boolean active
        smallint min_notice_minutes
        smallint max_schedule_days
        smallint capacity_per_slot
        numeric service_commission_pct
    }
    restaurant_service {
        uuid id PK
        uuid restaurant_id FK,UK
        varchar meal_service UK
        boolean active
    }
    service_schedule {
        uuid id PK
        uuid restaurant_service_id FK,UK
        smallint weekday UK "0 domingo a 6 sabado"
        time opens_at
        time closes_at
    }
    product {
        uuid id PK
        uuid restaurant_id FK
        varchar name
        varchar meal_service
        varchar product_type "DISH COMBO"
        numeric price
        integer stock
        smallint prep_minutes
        boolean active
        boolean sold_out
        boolean allows_scheduling
    }
    product_ingredient {
        uuid product_id PK,FK
        smallint sort_order PK
        varchar name
    }
    allergen {
        smallint id PK
        varchar name UK
    }
    product_allergen {
        uuid product_id PK,FK
        smallint allergen_id PK,FK
    }
    promotion {
        uuid id PK
        uuid restaurant_id FK
        uuid product_id FK,UK "NULL si independiente"
        varchar name
        varchar meal_service
        numeric original_price
        numeric promo_price
        date starts_on
        date ends_on
        boolean active
    }
    menu_option_group {
        smallint id PK
        varchar meal_service UK
        varchar name UK
        smallint sort_order
    }
    custom_menu_option {
        uuid id PK
        uuid restaurant_id FK
        smallint option_group_id FK
        varchar name
        numeric price
        boolean active
    }
    customer_address {
        uuid id PK
        uuid user_id FK
        uuid city_id FK
        varchar label
        varchar sector
        varchar address_line
        varchar reference
        numeric latitude
        numeric longitude
        boolean is_default
    }
    saved_payment_method {
        uuid id PK
        uuid user_id FK
        varchar card_type
        varchar brand
        varchar bank_name
        char last4
        varchar nickname
        varchar gateway_token
        timestamptz deleted_at
    }
    cart {
        uuid id PK
        uuid user_id FK,UK
    }
    cart_item {
        uuid id PK
        uuid cart_id FK
        varchar item_type "PRODUCT PROMOTION CUSTOM_MEAL"
        uuid product_id FK
        uuid promotion_id FK
        uuid restaurant_id FK
        varchar meal_service
        integer quantity
        numeric unit_price
        varchar note
    }
    cart_item_option {
        uuid cart_item_id PK,FK
        uuid custom_menu_option_id PK,FK
    }
    platform_payment_method {
        varchar code PK
        varchar label
        varchar channel "hoy solo GATEWAY (Wompi)"
        boolean active
    }
    checkout {
        uuid id PK
        uuid user_id FK
        varchar payment_method_code FK
        uuid saved_payment_method_id FK
        varchar delivery_mode "ASAP SCHEDULED"
        timestamptz requested_for
        uuid idempotency_key UK
    }
    customer_order {
        uuid id PK
        varchar order_number UK "COR-####"
        uuid checkout_id FK
        uuid customer_id FK
        uuid restaurant_id FK
        varchar status
        smallint prep_estimate_minutes
        numeric food_subtotal
        numeric delivery_fee
        numeric food_commission_pct
        numeric delivery_commission_pct
        uuid food_platform_promotion_id FK
        numeric food_discount_amount
        uuid delivery_platform_promotion_id FK
        numeric delivery_discount_amount
        numeric total_amount "generada"
        numeric restaurant_net_amount "generada"
        numeric courier_net_amount "generada"
        timestamptz stock_released_at
        timestamptz finances_posted_at
        integer version
    }
    order_item {
        uuid id PK
        uuid order_id FK
        varchar item_type
        uuid product_id FK
        uuid promotion_id FK
        varchar item_name
        varchar meal_service
        numeric unit_price
        integer quantity
        numeric line_total "generada"
    }
    order_item_option {
        uuid id PK
        uuid order_item_id FK
        uuid custom_menu_option_id FK
        varchar group_name
        varchar option_name
        numeric price
    }
    order_event {
        bigint id PK
        uuid order_id FK
        varchar event_type
        varchar from_status
        varchar to_status
        uuid actor_user_id FK "NULL = sistema"
        varchar description
        jsonb metadata
    }
    courier_company {
        uuid id PK
        varchar name UK
        varchar tax_id UK
        boolean active
    }
    courier {
        uuid id PK
        uuid user_id FK,UK
        uuid company_id FK
        uuid city_id FK
        varchar phone
        varchar vehicle_type
        boolean available
        numeric service_commission_pct
        numeric current_latitude
        numeric current_longitude
        numeric location_accuracy_m
        timestamptz location_updated_at
    }
    courier_incident {
        uuid id PK
        uuid courier_id FK
        varchar incident_type
        varchar note
        timestamptz reported_at
        timestamptz resolved_at
        uuid resolved_by_user_id FK
    }
    delivery {
        uuid order_id PK,FK
        uuid courier_id FK
        varchar assignment_status
        char pickup_qr_token
        char delivery_qr_token
        timestamptz picked_up_at
        timestamptz delivered_at
        timestamptz reviewed_at
        uuid reviewed_by_user_id FK
        uuid city_id FK
        varchar address_line
        numeric latitude
        numeric longitude
        numeric distance_km
        varchar failure_reason
        timestamptz failure_resolved_at
    }
    order_payment {
        uuid id PK
        uuid order_id FK,UK
        varchar concept UK "FOOD DELIVERY"
        varchar status
        uuid status_changed_by_user_id FK
    }
    payment_transaction {
        uuid id PK
        uuid checkout_id FK
        uuid order_id FK
        uuid saved_payment_method_id FK
        varchar transaction_type
        varchar gateway
        varchar gateway_reference UK
        uuid idempotency_key UK
        numeric amount
        varchar status
        jsonb gateway_payload
        uuid confirmed_by_user_id FK
        timestamptz confirmed_at
    }
    payout_account {
        uuid id PK
        uuid restaurant_id FK
        uuid courier_id FK
        varchar beneficiary_label
        varchar destination_masked
        boolean active
    }
    provider_payout {
        uuid id PK
        uuid order_id FK,UK
        varchar beneficiary_type UK "RESTAURANT COURIER"
        uuid payout_account_id FK
        varchar beneficiary_label
        varchar destination_masked
        numeric amount
        numeric commission_pct
        numeric commission_amount
        timestamptz authorized_at
        uuid authorized_by_user_id FK
        varchar wompi_reference UK
        timestamptz paid_at
        uuid paid_by_user_id FK
    }
    platform_promotion {
        uuid id PK
        varchar name
        varchar kind "FOOD DELIVERY"
        numeric percent
        boolean active
        date starts_on
        date ends_on
    }
    commission_rule {
        uuid id PK
        uuid city_id FK,UK "NULL = global"
        timestamptz effective_from UK
        numeric food_commission_pct
        numeric delivery_commission_pct
    }
    delivery_fee_tier {
        uuid id PK
        uuid city_id FK,UK "NULL = global"
        numeric max_km UK
        numeric fee
    }
    review {
        uuid id PK
        uuid order_id FK,UK
        smallint food_rating
        smallint delivery_rating
        varchar comment
        varchar restaurant_response
        timestamptz reported_at
        boolean hidden
    }
    review_photo {
        uuid id PK
        uuid review_id FK,UK
        smallint sort_order UK "1 a 3"
        varchar storage_key
    }
    notification {
        uuid id PK
        uuid user_id FK
        uuid order_id FK
        varchar message
        timestamptz read_at
    }

    app_user ||--o{ user_identity : ""
    app_user ||--o{ auth_refresh_token : ""
    app_user ||--o{ password_reset_token : ""
    app_user ||--o| restaurant : "owner 1:1"
    app_user ||--o| courier : "1:1"
    app_user ||--o{ customer_address : ""
    app_user ||--o{ saved_payment_method : ""
    app_user ||--o| cart : "1:1"
    app_user ||--o{ checkout : ""
    app_user ||--o{ notification : ""
    city ||--o{ restaurant : ""
    city ||--o{ courier : ""
    city ||--o{ customer_address : ""
    city ||--o{ delivery : "destino"
    city |o--o{ commission_rule : ""
    city |o--o{ delivery_fee_tier : ""
    restaurant ||--o{ restaurant_service : ""
    restaurant_service ||--o{ service_schedule : ""
    restaurant ||--o{ product : ""
    product ||--o{ product_ingredient : ""
    product ||--o{ product_allergen : ""
    allergen ||--o{ product_allergen : ""
    restaurant ||--o{ promotion : ""
    product |o--o| promotion : ""
    menu_option_group ||--o{ custom_menu_option : ""
    restaurant ||--o{ custom_menu_option : ""
    cart ||--o{ cart_item : ""
    cart_item ||--o{ cart_item_option : ""
    custom_menu_option ||--o{ cart_item_option : ""
    product |o--o{ cart_item : ""
    promotion |o--o{ cart_item : ""
    platform_payment_method ||--o{ checkout : ""
    saved_payment_method |o--o{ checkout : ""
    checkout ||--|{ customer_order : ""
    checkout ||--o{ payment_transaction : ""
    restaurant ||--o{ customer_order : ""
    customer_order ||--|{ order_item : ""
    order_item ||--o{ order_item_option : ""
    custom_menu_option |o--o{ order_item_option : ""
    product |o--o{ order_item : ""
    promotion |o--o{ order_item : ""
    customer_order ||--|{ order_event : ""
    customer_order ||--|| delivery : "1:1"
    customer_order ||--|{ order_payment : ""
    customer_order |o--o{ payment_transaction : "reembolso"
    customer_order ||--o| review : ""
    customer_order |o--o{ notification : ""
    review ||--o{ review_photo : ""
    courier_company |o--o{ courier : ""
    courier |o--o{ delivery : ""
    courier ||--o{ courier_incident : ""
    restaurant |o--o{ payout_account : ""
    courier |o--o{ payout_account : ""
    customer_order ||--o{ provider_payout : "0..2"
    payout_account ||--o{ provider_payout : ""
    platform_promotion |o--o{ customer_order : "descuento"
```

> Para no saturar el diagrama se omitieron `created_at`, `updated_at` y algunos atributos
> descriptivos. La lista completa está en el [diccionario de datos](04-diccionario-de-datos.md).

## 3.3 Índices

Además de los índices implícitos de PK y UNIQUE. Por cada consulta se indica el componente del
frontend donde aparece:

| Índice | Consulta que atiende | Origen |
|---|---|---|
| `ix_restaurant_city_active (city_id) WHERE active` | Catálogo por ciudad | `corrientazo-app.tsx` (filtro de ciudad) |
| `ix_product_catalog (restaurant_id, meal_service) WHERE active AND NOT sold_out` | Productos visibles por restaurante y servicio | Catálogo y página del restaurante |
| `uq_promotion_product (product_id) WHERE product_id IS NOT NULL` | Una promoción por producto y búsqueda del precio vigente | `ProductPromotionEditor` |
| `ix_promotion_current (restaurant_id, starts_on, ends_on) WHERE active` | Promociones vigentes ("Promociones para hoy") | `PromotionsShowcase` |
| `ix_custom_menu_option_restaurant (restaurant_id, option_group_id) WHERE active` | Constructor "al gusto" | `CustomMealBuilder` |
| `uq_customer_address_default (user_id) WHERE is_default` | Dirección principal única | Checkout |
| `ix_customer_order_customer (customer_id, created_at DESC)` | "Mis pedidos" | `CustomerOrdersView` |
| `ix_customer_order_restaurant_queue (restaurant_id, created_at) WHERE status activo` | Cola FIFO del restaurante | `RestaurantWorkspace` |
| `ix_customer_order_restaurant (restaurant_id, status, created_at DESC)` | Filtros del restaurante, finanzas y reseñas por restaurante | `RestaurantWorkspace` |
| `ix_customer_order_status (status, created_at DESC)` | Panel del admin por estado | `AdminArea` |
| `ix_delivery_courier (courier_id, assignment_status)` | Ruta del domiciliario y carga para la asignación automática | `CourierWorkspace`, `courierCandidates` |
| `ix_courier_dispatch (city_id) WHERE available` | Candidatos para la asignación | `courierCandidates` |
| `uq_courier_incident_open (courier_id) WHERE resolved_at IS NULL` | Una novedad abierta | Novedades |
| `ix_delivery_open_failures (failed_at) WHERE abierta` | Casos NO_RECIBIDO pendientes | Admin [D] |
| `ix_order_payment_pending (created_at) WHERE status='PENDING'` | Recaudos por corroborar | `AdminPayments` |
| `ix_provider_payout_pending (authorized_at) WHERE paid_at IS NULL` | Pagos autorizados pendientes de registrar | `AdminPayments` |
| `uq_provider_payout_wompi_ref (lower(wompi_reference))` | Impide registrar la misma referencia de Wompi dos veces | `recordProviderPayout` |
| `uq_payout_account_active_* WHERE active` | Una cuenta vinculada activa por proveedor | `AdminProviders` |
| `ix_platform_promotion_current (kind, starts_on, ends_on) WHERE active` | Promociones de Corrientazo vigentes en el checkout | `platformDiscountFor` |
| `ix_payment_transaction_pending` | Conciliación con la pasarela | [D] |
| `ix_order_event_order (order_id, created_at)` | Trazabilidad del pedido | Detalle del pedido |
| `ix_notification_user (user_id, created_at DESC)` y `ix_notification_unread (user_id) WHERE read_at IS NULL` | Centro de notificaciones y contador | `AppFrame` |
| `ix_review_reported WHERE reported_at IS NOT NULL AND moderated_at IS NULL` | Cola de moderación | [D] |

Además, toda FK tiene un índice (directo o como prefijo de otro) para evitar recorridos
completos en los `JOIN` y bloqueos al borrar filas padre.

**Búsqueda de texto** (*plato, ingrediente o cocina*). Con el volumen esperado basta `ILIKE`
sobre los productos de una ciudad, que se filtran primero por índice. Si el catálogo crece, el
paso siguiente es `pg_trgm` con `unaccent` en una columna generada (ver
[plan](../../spec/plan-backend.md), fase 8).

## 3.4 Triggers y vistas

| Objeto | Propósito |
|---|---|
| `fn_set_updated_at` + `trg_<tabla>_updated_at` | Mantiene `updated_at` (se crea en un bucle sobre todas las tablas que tienen la columna) |
| `trg_order_event_immutable`, `trg_commission_rule_immutable` | Tablas de solo inserción (auditoría e historia de configuración) |
| `trg_courier_availability_guard` | Impide `available = true` con una novedad abierta (RN-22) |
| `trg_courier_incident_goes_offline` | Al insertar una novedad pone `available = false` (RN-22) |
| `v_restaurant_rating` | Calificación media y número de reseñas visibles por restaurante |
| `v_current_commission_rule` | Comisión por defecto vigente por ciudad, que se copia a los proveedores nuevos (la de la ciudad tiene prioridad sobre la global) |

## 3.5 Concurrencia e integridad transaccional

| Riesgo | Mecanismo |
|---|---|
| Dos clientes compran la última unidad | `UPDATE product SET stock = stock - :q WHERE id = :id AND stock >= :q AND active AND NOT sold_out`. Si no actualiza ninguna fila, se aborta el checkout. Además está `CHECK (stock >= 0)` |
| Número de pedido duplicado (hoy se calcula con `1050 + cantidad de pedidos`) | `SEQUENCE order_number_seq` |
| Doble clic en "Confirmar" | `checkout.idempotency_key` UNIQUE (el frontend envía un UUID por intento) |
| Webhook de la pasarela repetido | UNIQUE `(gateway, gateway_reference)` + `idempotency_key` |
| Restaurante y admin cambian el pedido a la vez | `version` (bloqueo optimista) o `UPDATE … WHERE status = :esperado` |
| Liberar stock dos veces | `stock_released_at`: se libera solo si es NULL, en la misma transacción |
| Asignación automática simultánea | `SELECT … FOR UPDATE` en orden de id sobre los candidatos de la ciudad en `courier`, hasta el commit. **No** `SKIP LOCKED`: un domiciliario puede llevar varios pedidos y el segundo checkout debe ver la carga del primero |
| Escaneo del QR dos veces o desde dos teléfonos | `UPDATE delivery SET picked_up_at = now() WHERE order_id = :id AND picked_up_at IS NULL AND pickup_qr_token = :token` (lo mismo para la entrega) |
| Autorizar o registrar un pago dos veces | UNIQUE `(order_id, beneficiary_type)` y UNIQUE de la referencia de Wompi; `UPDATE … WHERE paid_at IS NULL` |

El checkout completo (compra, pedidos, líneas, entrega, pagos, eventos, descuento de stock,
notificaciones y vaciado del carrito) se ejecuta en **una sola transacción**.

## 3.6 Seguridad

| Aspecto | Medida |
|---|---|
| Contraseñas | Solo `password_hash` (argon2id o bcrypt), nunca la contraseña |
| Tokens de sesión y recuperación | Se guarda el hash SHA-256 del token, nunca el token en claro |
| Tarjetas | Solo marca, tipo, banco, `last4`, alias y el token de la pasarela. Nunca PAN, vencimiento ni CVV (se cumple PCI-DSS al delegar en la pasarela) |
| Cuentas vinculadas | Corrientazo **no guarda** números de cuenta: los datos bancarios viven en Wompi. Solo se guarda la referencia del beneficiario y una descripción enmascarada (un CHECK exige `•` o `*`) |
| Dirección operativa del restaurante | Columna separada de la ubicación pública (`public_sector`); la API la expone solo al restaurante, al domiciliario asignado y al admin [C] |
| Tokens QR | Aleatorios de 160 bits, en claro porque deben volver a mostrarse. La API entrega el de recogida **solo al restaurante** y el de entrega **solo al cliente**; el domiciliario envía lo que escanea y el servidor lo compara en tiempo constante. La imagen QR se genera en el cliente o en el servidor, **nunca** en un servicio externo (hoy el frontend usa api.qrserver.com) |
| Ubicación del domiciliario | Solo la última posición, sin historial; se borra al entregar. La API la expone solo al cliente del pedido EN_CAMINO y si tiene menos de 15 minutos |
| Aislamiento por tenant | Lo aplican los guards de NestJS (restaurante → `restaurant_id`, domiciliario → `courier_id`, cliente → `customer_id`). RLS de PostgreSQL queda como refuerzo opcional (ver [decisiones](05-decisiones-arquitectonicas.md)) |
| Usuario de BD de la aplicación | Rol `corrientazo_app` sin `DDL` ni `TRUNCATE`; las migraciones corren con otro rol |
| Payload de la pasarela | `gateway_payload` se guarda sin datos de tarjeta (se filtra antes de persistir) |
| Fotos de reseñas | En almacenamiento de objetos (S3/GCS); la BD guarda solo `storage_key`, tipo y tamaño. Hoy el frontend las guarda como data-URL base64 |

## 3.7 Correspondencia con TypeORM

| Elemento físico | TypeORM |
|---|---|
| Esquema | **Migraciones** (`synchronize: false`). La migración inicial ejecuta `schema.sql` |
| `uuid DEFAULT gen_random_uuid()` | `@PrimaryGeneratedColumn('uuid')` |
| `bigint identity` | `@PrimaryGeneratedColumn('identity', { type: 'bigint', generatedIdentity: 'ALWAYS' })` (llega como `string`) |
| `numeric(12,0)` | `@Column('numeric', { precision: 12, scale: 0, transformer: numericTransformer })`. El driver `pg` devuelve `numeric` como `string`; el transformer lo convierte a `number`, que es seguro porque no hay decimales |
| `citext` | `@Column({ type: 'citext' })` |
| Columnas generadas | `@Column({ type: 'numeric', generatedType: 'STORED', asExpression: '…', insert: false, update: false })` |
| `version` | `@VersionColumn()` |
| `created_at` / `updated_at` | `@CreateDateColumn({ type: 'timestamptz' })` / `@UpdateDateColumn({ type: 'timestamptz' })`. El trigger también lo mantiene, así que no hay conflicto |
| Enumeraciones | `@Column({ type: 'varchar', length: n })` + `enum` de TypeScript. No usar `type: 'enum'`, para que coincida con el CHECK |
| Índices parciales | `@Index('ix_…', ['col'], { where: '…' })`, solo como documentación: los crea la migración |
| FK compuestas | `@ManyToOne` + `@JoinColumn([{ name: 'checkout_id', referencedColumnName: 'id' }, { name: 'customer_id', referencedColumnName: 'userId' }])` |
| `jsonb` | `@Column({ type: 'jsonb' })` |
| Borrado lógico | `@DeleteDateColumn({ name: 'deleted_at' })` en `saved_payment_method` |
| Nombres | `SnakeNamingStrategy` (paquete `typeorm-naming-strategies`) para usar `camelCase` en las entidades |

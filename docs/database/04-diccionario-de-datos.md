# 4. Diccionario de datos

Columnas: **N** = admite NULL. **Origen**: [C] código del frontend · [I] inferido · [D] decisión
del product owner. Todas las tablas mutables tienen además `created_at timestamptz NOT NULL
DEFAULT now()` y `updated_at timestamptz NOT NULL DEFAULT now()` (mantenido por trigger), que no
se repiten en cada tabla. Los nombres de las restricciones están en [`schema.sql`](schema.sql).

---

## Territorio

### `city`: ciudades donde opera la plataforma [D]
| Columna | Tipo | N | Defecto | Descripción | Origen |
|---|---|---|---|---|---|
| id | uuid | | gen_random_uuid() | PK | [I] |
| name | varchar(80) | | | Nombre. UNIQUE junto con department | [C] Armenia/Pereira/Manizales |
| department | varchar(80) | | | Departamento | [I] |
| active | boolean | | true | Si la ciudad acepta operación | [I] |

---

## Identidad y acceso

### `app_user`: cuenta de acceso con un único rol [C]
| Columna | Tipo | N | Defecto | Descripción | Origen |
|---|---|---|---|---|---|
| id | uuid | | gen_random_uuid() | PK | [C] |
| email | citext | | | Correo único sin distinguir mayúsculas | [C] `normalize(email)` |
| password_hash | varchar(255) | ✓ | | Hash argon2id/bcrypt. NULL solo si role = CUSTOMER (ingreso exclusivo con Google) | [C] + [I] |
| full_name | varchar(120) | | | Nombre completo, ≥ 3 caracteres | [C] |
| role | varchar(20) | | | CUSTOMER, RESTAURANT, COURIER, SUPERADMIN | [C] |
| avatar_url | varchar(500) | ✓ | | Foto (de Google) | [C] |
| phone | varchar(10) | ✓ | | Celular o fijo colombiano (10 dígitos, `ck_app_user_phone`). Obligatorio para comprar (422 `PHONE_REQUIRED`); el domiciliario asignado lo ve solo mientras lleva el pedido | [D] Fase 11 B |
| active | boolean | | true | Las cuentas inactivas no inician sesión | [C] |
| last_login_at | timestamptz | ✓ | | Último inicio de sesión | [I] auditoría |

### `user_identity`: vínculo con un proveedor OAuth [C]
| Columna | Tipo | N | Defecto | Descripción | Origen |
|---|---|---|---|---|---|
| id | uuid | | gen_random_uuid() | PK | [I] |
| user_id | uuid | | | FK → app_user (CASCADE) | [C] |
| provider | varchar(20) | | | GOOGLE | [C] |
| provider_subject | varchar(255) | | | `sub` del ID token. UNIQUE con provider | [C] `googleSubject` |

### `auth_refresh_token`: sesiones JWT renovables [I]
| Columna | Tipo | N | Defecto | Descripción | Origen |
|---|---|---|---|---|---|
| id | uuid | | gen_random_uuid() | PK | [I] |
| user_id | uuid | | | FK → app_user (CASCADE) | [I] |
| token_hash | char(64) | | | SHA-256 del refresh token. UNIQUE | [I] |
| expires_at | timestamptz | | | Vencimiento | [I] |
| revoked_at | timestamptz | ✓ | | Cierre de sesión o rotación | [I] |
| user_agent | varchar(300) | ✓ | | Dispositivo | [I] |
| ip_address | inet | ✓ | | IP de origen | [I] |

### `password_reset_token`: recuperación de contraseña [C flujo simulado]
| Columna | Tipo | N | Defecto | Descripción | Origen |
|---|---|---|---|---|---|
| id | uuid | | gen_random_uuid() | PK | [I] |
| user_id | uuid | | | FK → app_user (CASCADE) | [C] |
| token_hash | char(64) | | | SHA-256 del enlace enviado. UNIQUE | [I] |
| expires_at | timestamptz | | | Vencimiento | [I] |
| used_at | timestamptz | ✓ | | Uso único | [I] |

---

## Restaurantes

### `restaurant`: cocina que vende en una ciudad [C]
| Columna | Tipo | N | Defecto | Descripción | Origen |
|---|---|---|---|---|---|
| id | uuid | | gen_random_uuid() | PK | [C] |
| owner_user_id | uuid | | | FK compuesta (owner_user_id, owner_role) → app_user(id, role). UNIQUE: un usuario por restaurante | [C] + [D] decisión 1 |
| owner_role | varchar(20) | | 'RESTAURANT' | Fijo; garantiza que el dueño tenga rol RESTAURANT | [I] |
| city_id | uuid | | | FK → city | [C] + [D] |
| name | varchar(120) | | | Nombre comercial | [C] |
| slug | varchar(140) | | | Identificador en la URL `/restaurante/:slug`. UNIQUE, kebab-case | [C] |
| description | varchar(500) | | '' | Lema o descripción | [C] |
| public_sector | varchar(120) | | | Barrio o sector público (ubicación aproximada) | [C] `sector` |
| operational_address | varchar(200) | | | Dirección real, de acceso restringido | [C] |
| latitude / longitude | numeric(9,6) | | | Punto de recogida | [C] |
| image_url | varchar(500) | ✓ | | Portada | [C] |
| active | boolean | | true | false = suspendido por el admin; no recibe pedidos | [C] |
| min_notice_minutes | smallint | | 30 | Anticipación mínima para programar (≥ 0) | [C] |
| max_schedule_days | smallint | | 7 | Días máximos para programar (1-30) | [C] |
| capacity_per_slot | smallint | ✓ | | Pedidos por franja. Se almacena, no se aplica | [C] + [D] decisión 6A |
| service_commission_pct | numeric(5,2) | | | Comisión de Corrientazo sobre la comida (0-100). Se copia de la regla por defecto al crear; el admin la edita | [C] `serviceCommissionPct` |

### `restaurant_service`: servicio que ofrece el restaurante [C]
| Columna | Tipo | N | Defecto | Descripción | Origen |
|---|---|---|---|---|---|
| id | uuid | | gen_random_uuid() | PK | [C] |
| restaurant_id | uuid | | | FK → restaurant (CASCADE). UNIQUE con meal_service | [C] |
| meal_service | varchar(10) | | | BREAKFAST, LUNCH, DINNER | [C] |
| active | boolean | | true | Interruptor del servicio | [C] |

### `service_schedule`: franja por día de la semana [D] decisión 7
| Columna | Tipo | N | Defecto | Descripción | Origen |
|---|---|---|---|---|---|
| id | uuid | | gen_random_uuid() | PK | [I] |
| restaurant_service_id | uuid | | | FK → restaurant_service (CASCADE). UNIQUE con weekday | [C] |
| weekday | smallint | | | 0 = domingo … 6 = sábado | [C] |
| opens_at | time | | | Hora de inicio (hora local) | [C] `start` |
| closes_at | time | | | Hora de fin; debe ser > opens_at | [C] `end` |

---

## Catálogo y oferta

### `product`: plato o combo preparado [C]
| Columna | Tipo | N | Defecto | Descripción | Origen |
|---|---|---|---|---|---|
| id | uuid | | gen_random_uuid() | PK. UNIQUE (id, restaurant_id) para FK compuesta | [C] |
| restaurant_id | uuid | | | FK → restaurant | [C] |
| name | varchar(120) | | | No vacío | [C] |
| description | varchar(1000) | | '' | Descripción | [C] |
| image_url | varchar(500) | ✓ | | Imagen por URL | [C] |
| meal_service | varchar(10) | | | Servicio cuyo horario lo gobierna | [D] decisión 2 |
| product_type | varchar(10) | | 'DISH' | DISH o COMBO (filtro de catálogo) | [D] decisión 2 |
| price | numeric(12,0) | | | COP > 0 | [C] |
| stock | integer | | 0 | Inventario ≥ 0; se descuenta al confirmar | [C] |
| prep_minutes | smallint | | 30 | Minutos de preparación > 0 | [C] |
| active | boolean | | true | Visible u oculto | [C] |
| sold_out | boolean | | false | Agotado manual | [C] |
| allows_scheduling | boolean | | true | Permite pedido programado | [C] |

### `product_ingredient`: "qué incluye" [C]
| Columna | Tipo | N | Defecto | Descripción | Origen |
|---|---|---|---|---|---|
| product_id | uuid | | | PK, FK → product (CASCADE) | [C] |
| sort_order | smallint | | | PK. Posición (> 0) | [I] |
| name | varchar(80) | | | Ingrediente o componente | [C] `ingredients[]` |

### `allergen`: catálogo de alérgenos [C]
| Columna | Tipo | N | Defecto | Descripción | Origen |
|---|---|---|---|---|---|
| id | smallint identity | | | PK | [I] |
| name | varchar(60) | | | UNIQUE (p. ej. "Huevo") | [C] |

### `product_allergen`: alérgenos de un producto [C]
| Columna | Tipo | N | Defecto | Descripción | Origen |
|---|---|---|---|---|---|
| product_id | uuid | | | PK, FK → product (CASCADE) | [C] |
| allergen_id | smallint | | | PK, FK → allergen | [C] |

### `promotion`: precio especial vigente [C]
| Columna | Tipo | N | Defecto | Descripción | Origen |
|---|---|---|---|---|---|
| id | uuid | | gen_random_uuid() | PK | [C] |
| restaurant_id | uuid | | | FK → restaurant | [C] |
| product_id | uuid | ✓ | | FK compuesta (product_id, restaurant_id) → product. UNIQUE parcial: una por producto | [C] |
| name | varchar(120) | | | Nombre visible | [C] |
| description | varchar(1000) | ✓ | | Obligatoria si es independiente; NULL si está ligada (se usa la del producto) | [C] |
| image_url | varchar(500) | ✓ | | Igual que description | [C] |
| meal_service | varchar(10) | ✓ | | Obligatorio si es independiente; NULL si está ligada | [C] `service` |
| original_price | numeric(12,0) | ✓ | | Obligatorio si es independiente; NULL si está ligada (se usa product.price) | [C] |
| promo_price | numeric(12,0) | | | > 0 y < precio original | [C] `price` |
| starts_on / ends_on | date | | | Vigencia inclusiva; ends_on ≥ starts_on | [C] |
| active | boolean | | true | Activa o pausada | [C] |

### `menu_option_group`: grupos del menú al gusto [C]
| Columna | Tipo | N | Defecto | Descripción | Origen |
|---|---|---|---|---|---|
| id | smallint identity | | | PK | [I] |
| meal_service | varchar(10) | | | Servicio al que pertenece el grupo | [C] `groupsByService` |
| name | varchar(40) | | | Base, Huevos, Proteína, … UNIQUE con meal_service | [C] |
| sort_order | smallint | | | Orden de presentación | [C] |

### `custom_menu_option`: componente seleccionable con precio [C]
| Columna | Tipo | N | Defecto | Descripción | Origen |
|---|---|---|---|---|---|
| id | uuid | | gen_random_uuid() | PK | [C] |
| restaurant_id | uuid | | | FK → restaurant | [C] |
| option_group_id | smallint | | | FK → menu_option_group (de él sale el servicio) | [C] |
| name | varchar(120) | | | Nombre de la opción | [C] |
| description | varchar(500) | | '' | Características | [C] |
| price | numeric(12,0) | | | > 0 | [C] |
| active | boolean | | true | Disponible | [C] |

---

## Cuenta del cliente

### `customer_address`: direcciones guardadas [C]
| Columna | Tipo | N | Defecto | Descripción | Origen |
|---|---|---|---|---|---|
| id | uuid | | gen_random_uuid() | PK | [C] |
| user_id | uuid | | | FK → app_user (CASCADE) | [C] |
| city_id | uuid | | | FK → city (antes texto libre) | [D] |
| label | varchar(60) | | | "Casa", "Oficina" | [C] |
| sector | varchar(120) | | | Barrio | [C] |
| address_line | varchar(200) | | | Dirección completa | [C] `address` |
| reference | varchar(300) | | '' | Indicaciones | [C] |
| latitude / longitude | numeric(9,6) | ✓ | | Ambas o ninguna | [C] |
| housing_type | varchar(12) | ✓ | | HOUSE, APARTMENT, COMPLEX, OFFICE | [D] Fase 11 B |
| complex_name / tower / apartment | varchar(120/30/30) | ✓ | | Conjunto, torre y apartamento | [D] Fase 11 B |
| gate_instructions | varchar(300) | ✓ | | Indicaciones para portería | [D] Fase 11 B |
| is_default | boolean | | false | Dirección principal (máximo una por usuario) | [C] "Principal" = primera |

### `saved_payment_method`: tarjeta enmascarada o tokenizada [C]
| Columna | Tipo | N | Defecto | Descripción | Origen |
|---|---|---|---|---|---|
| id | uuid | | gen_random_uuid() | PK | [C] |
| user_id | uuid | | | FK → app_user | [C] |
| card_type | varchar(10) | | | CREDIT, DEBIT | [C] |
| brand | varchar(20) | | | VISA, MASTERCARD, AMEX | [C] |
| bank_name | varchar(80) | | | Banco emisor | [C] |
| last4 | char(4) | | | Últimos 4 dígitos (`^[0-9]{4}$`) | [C] |
| nickname | varchar(60) | | | Alias | [C] |
| gateway | varchar(30) | ✓ | | Pasarela que emitió el token | [D] |
| gateway_token | varchar(255) | ✓ | | Token para cobros. UNIQUE con gateway | [D] |
| deleted_at | timestamptz | ✓ | | Borrado lógico | [I] |

### `cart`: carrito persistente [C]
| Columna | Tipo | N | Defecto | Descripción | Origen |
|---|---|---|---|---|---|
| id | uuid | | gen_random_uuid() | PK | [I] |
| user_id | uuid | | | FK → app_user (CASCADE). UNIQUE | [C] |

### `cart_item`: línea del carrito [C]
| Columna | Tipo | N | Defecto | Descripción | Origen |
|---|---|---|---|---|---|
| id | uuid | | gen_random_uuid() | PK | [I] |
| cart_id | uuid | | | FK → cart (CASCADE) | [C] |
| item_type | varchar(12) | | | PRODUCT, PROMOTION (independiente), CUSTOM_MEAL | [D] reemplaza el producto falso |
| product_id | uuid | ✓ | | Solo PRODUCT. UNIQUE parcial (cart_id, product_id) | [C] |
| promotion_id | uuid | ✓ | | Solo PROMOTION. UNIQUE parcial (cart_id, promotion_id) | [C] |
| restaurant_id | uuid | ✓ | | Solo CUSTOM_MEAL | [C] |
| meal_service | varchar(10) | ✓ | | Solo CUSTOM_MEAL | [C] |
| quantity | integer | | | > 0 | [C] |
| unit_price | numeric(12,0) | | | Precio visto al agregar; si cambió, el checkout lo recotiza | [C] |
| note | varchar(300) | | '' | Nota para el restaurante | [C] |

### `cart_item_option`: opciones elegidas de una línea al gusto [C]
| Columna | Tipo | N | Defecto | Descripción | Origen |
|---|---|---|---|---|---|
| cart_item_id | uuid | | | PK, FK → cart_item (CASCADE) | [C] |
| custom_menu_option_id | uuid | | | PK, FK → custom_menu_option (CASCADE) | [C] |

---

## Configuración de plataforma

### `platform_payment_method`: medios de pago aceptados [C]
| Columna | Tipo | N | Defecto | Descripción | Origen |
|---|---|---|---|---|---|
| code | varchar(20) | | | PK. Hoy solo WOMPI | [C] |
| label | varchar(60) | | | Texto visible | [C] |
| channel | varchar(20) | | | GATEWAY (Wompi). CASH y MANUAL_TRANSFER quedan para habilitarse después | [C] + [D] |
| active | boolean | | true | Habilitado | [I] |
| sort_order | smallint | | 0 | Orden en el checkout | [I] |

### `commission_rule`: comisiones por defecto para proveedores nuevos, versionadas, solo inserción [C] + [D]
| Columna | Tipo | N | Defecto | Descripción | Origen |
|---|---|---|---|---|---|
| id | uuid | | gen_random_uuid() | PK | [I] |
| city_id | uuid | ✓ | | NULL = global; con valor = sustituye a la global en esa ciudad | [D] |
| food_commission_pct | numeric(5,2) | | | 0-100 | [C] |
| delivery_commission_pct | numeric(5,2) | | | 0-100 | [C] |
| effective_from | timestamptz | | now() | Inicio de vigencia. UNIQUE NULLS NOT DISTINCT con city_id | [I] |
| created_by_user_id | uuid | ✓ | | FK → app_user (admin que la definió) | [I] auditoría |

### `delivery_fee_tier`: tarifa de domicilio por distancia [C] + [D]
| Columna | Tipo | N | Defecto | Descripción | Origen |
|---|---|---|---|---|---|
| id | uuid | | gen_random_uuid() | PK | [I] |
| city_id | uuid | ✓ | | NULL = tabla global | [D] |
| max_km | numeric(5,2) | | | Límite superior del tramo (> 0). UNIQUE NULLS NOT DISTINCT con city_id | [C] |
| fee | numeric(12,0) | | | Tarifa COP (≥ 0) | [C] |

### `platform_promotion`: promoción de Corrientazo [C]
| Columna | Tipo | N | Defecto | Descripción | Origen |
|---|---|---|---|---|---|
| id | uuid | | gen_random_uuid() | PK | [C] |
| name | varchar(80) | | | Nombre visible (≥ 3 caracteres) | [C] |
| kind | varchar(10) | | | FOOD (alimentos) o DELIVERY (domicilio) | [C] |
| percent | numeric(5,2) | | | Descuento: > 0 y ≤ 100 | [C] |
| active | boolean | | true | Activa o pausada | [C] |
| starts_on / ends_on | date | | | Vigencia (inicio ≤ fin) | [C] |
| created_by_user_id | uuid | ✓ | | FK → app_user (admin) | [I] auditoría |

---

## Compra y pedidos

### `checkout`: compra (una confirmación del carrito) [D] decisión 10
| Columna | Tipo | N | Defecto | Descripción | Origen |
|---|---|---|---|---|---|
| id | uuid | | gen_random_uuid() | PK. UNIQUE (id, user_id) | [D] |
| user_id | uuid | | | FK → app_user (cliente) | [C] |
| payment_method_code | varchar(20) | | | FK → platform_payment_method | [C] |
| saved_payment_method_id | uuid | ✓ | | FK → saved_payment_method (si pagó con tarjeta guardada) | [C] |
| delivery_mode | varchar(10) | | | ASAP o SCHEDULED | [C] |
| requested_for | timestamptz | ✓ | | Hora programada; obligatoria si SCHEDULED | [C] `scheduledFor` |
| idempotency_key | uuid | | | UNIQUE; evita confirmar dos veces | [I] |
| created_at | timestamptz | | now() | Momento de la confirmación (sin updated_at: es inmutable) | [C] |

### `customer_order`: pedido a un restaurante [C]
| Columna | Tipo | N | Defecto | Descripción | Origen |
|---|---|---|---|---|---|
| id | uuid | | gen_random_uuid() | PK | [C] |
| order_number | varchar(20) | | 'COR-' ‖ nextval | Número visible. UNIQUE | [C] |
| checkout_id | uuid | | | FK compuesta (checkout_id, customer_id) → checkout(id, user_id) | [D] |
| customer_id | uuid | | | Cliente (desnormalización controlada por la FK compuesta) | [C] |
| restaurant_id | uuid | | | FK → restaurant | [C] |
| status | varchar(15) | | 'PENDING' | Estado (ver máquina de estados) | [C] |
| prep_estimate_minutes | smallint | | | Máximo de prep_minutes de las líneas | [C] |
| food_subtotal | numeric(12,0) | | | Suma de las líneas (snapshot) | [C] |
| delivery_fee | numeric(12,0) | | | Tarifa aplicada (snapshot) | [C] |
| food_commission_pct | numeric(5,2) | | | Copia de la comisión del restaurante al confirmar | [C] |
| delivery_commission_pct | numeric(5,2) | | | Copia de la comisión del domiciliario asignado; se recalcula si se reasigna | [C] |
| food_platform_promotion_id | uuid | ✓ | | FK → platform_promotion aplicada a la comida | [C] `platformPromotionNames` |
| food_discount_amount | numeric(12,0) | | 0 | Descuento de plataforma en comida (≤ comisión de comida; > 0 ⇔ hay promoción) | [C] `platformFoodDiscount` |
| delivery_platform_promotion_id | uuid | ✓ | | FK → platform_promotion aplicada al domicilio | [C] |
| delivery_discount_amount | numeric(12,0) | | 0 | Descuento de plataforma en domicilio (≤ comisión de domicilio) | [C] `platformDeliveryDiscount` |
| total_amount | numeric(12,0) | | *generada* | subtotal + domicilio − descuentos | [C] |
| food_commission_amount | numeric(12,0) | | *generada* | round(subtotal × % / 100) | [C] |
| delivery_commission_amount | numeric(12,0) | | *generada* | round(domicilio × % / 100) | [C] |
| restaurant_net_amount | numeric(12,0) | | *generada* | subtotal − comisión de comida | [C] |
| courier_net_amount | numeric(12,0) | | *generada* | domicilio − comisión de domicilio | [C] |
| stock_released_at | timestamptz | ✓ | | Momento en que se devolvió el inventario (solo REJECTED/CANCELLED) | [C] `reservationsReleased` |
| finances_posted_at | timestamptz | ✓ | | Contabilización (solo DELIVERED) | [C] `financesPosted` |
| version | integer | | 1 | Bloqueo optimista | [I] |

### `order_item`: línea del pedido (snapshot) [C]
| Columna | Tipo | N | Defecto | Descripción | Origen |
|---|---|---|---|---|---|
| id | uuid | | gen_random_uuid() | PK | [I] |
| order_id | uuid | | | FK → customer_order (CASCADE) | [C] |
| item_type | varchar(12) | | | PRODUCT, PROMOTION, CUSTOM_MEAL | [D] |
| product_id | uuid | ✓ | | Obligatorio en PRODUCT | [C] |
| promotion_id | uuid | ✓ | | Obligatorio en PROMOTION; opcional en PRODUCT (promoción aplicada) | [C] |
| item_name | varchar(160) | | | Nombre al momento de la compra | [C] `name` |
| meal_service | varchar(10) | | | Servicio validado | [C] |
| unit_price | numeric(12,0) | | | Precio pagado (> 0) | [C] |
| quantity | integer | | | > 0 | [C] |
| line_total | numeric(12,0) | | *generada* | unit_price × quantity | [C] `subtotal` |
| note | varchar(300) | | '' | Nota del cliente (el frontend la pierde al confirmar) | [C] |

### `order_item_option`: opción elegida en una línea al gusto (snapshot) [C]
| Columna | Tipo | N | Defecto | Descripción | Origen |
|---|---|---|---|---|---|
| id | uuid | | gen_random_uuid() | PK | [I] |
| order_item_id | uuid | | | FK → order_item (CASCADE) | [C] |
| custom_menu_option_id | uuid | ✓ | | FK → custom_menu_option (SET NULL) | [C] |
| group_name | varchar(40) | | | Grupo al momento de la compra | [C] |
| option_name | varchar(120) | | | Nombre al momento de la compra | [C] |
| price | numeric(12,0) | | | Precio al momento de la compra (> 0) | [C] |

### `order_event`: trazabilidad, solo inserción [C]
| Columna | Tipo | N | Defecto | Descripción | Origen |
|---|---|---|---|---|---|
| id | bigint identity | | | PK | [I] |
| order_id | uuid | | | FK → customer_order | [C] |
| event_type | varchar(30) | | | CREATED, STATUS_CHANGED, COURIER_ASSIGNED, COURIER_UNASSIGNED, ASSIGNMENT_ACCEPTED, ASSIGNMENT_REJECTED (D-5; solo lo ve el admin), NAVIGATION_STARTED, PICKUP_VERIFIED, DELIVERY_VERIFIED, DELIVERY_FAILED, DELIVERY_FAILURE_RESOLVED, DELIVERY_REVIEWED, PAYMENT_STATUS_CHANGED, PAYOUT_AUTHORIZED, PAYOUT_PAID | [C] |
| from_status / to_status | varchar(15) | ✓ | | Obligatorio to_status en STATUS_CHANGED | [C] |
| actor_user_id | uuid | ✓ | | FK → app_user; NULL = sistema | [C] `actorId: 'sistema'` |
| description | varchar(500) | | | Texto legible ("Asignación automática a …") | [C] `action` |
| metadata | jsonb | | '{}' | Datos estructurados (distancia, carga, proveedor de navegación, motivo) | [I] |
| created_at | timestamptz | | now() | Momento del evento | [C] `at` |

---

## Logística

### `courier_company`: empresa de domicilios [D] decisión 4
| Columna | Tipo | N | Defecto | Descripción | Origen |
|---|---|---|---|---|---|
| id | uuid | | gen_random_uuid() | PK | [D] |
| name | varchar(120) | | | UNIQUE ("Rápidos del Eje") | [C] |
| tax_id | varchar(20) | ✓ | | NIT. UNIQUE parcial | [D] |
| phone | varchar(20) | ✓ | | Contacto | [I] |
| active | boolean | | true | Vigente | [I] |

### `courier`: perfil operativo del domiciliario [C]
| Columna | Tipo | N | Defecto | Descripción | Origen |
|---|---|---|---|---|---|
| id | uuid | | gen_random_uuid() | PK | [C] |
| user_id | uuid | | | FK compuesta (user_id, user_role) → app_user(id, role). UNIQUE | [C] |
| user_role | varchar(20) | | 'COURIER' | Fijo; garantiza el rol COURIER | [I] |
| company_id | uuid | ✓ | | FK → courier_company; NULL = independiente | [C] + [D] |
| city_id | uuid | | | FK → city; solo recibe pedidos de su ciudad | [C] |
| phone | varchar(20) | | | Contacto | [C] (mostrado en el perfil) |
| vehicle_type | varchar(15) | ✓ | | MOTORCYCLE, BICYCLE, CAR | [I] (el perfil muestra "Motocicleta") |
| vehicle_plate | varchar(10) | ✓ | | Placa | [C] (dato de demostración) |
| available | boolean | | false | En línea o fuera de línea | [C] |
| service_commission_pct | numeric(5,2) | | | Comisión de Corrientazo sobre el domicilio (0-100) | [C] `serviceCommissionPct` |
| current_latitude / current_longitude | numeric(9,6) | ✓ | | Última posición GPS compartida; también se usa en la asignación. Se borra al entregar o al dejar de compartir | [C] `lib/tracking.ts` |
| location_accuracy_m | numeric(7,1) | ✓ | | Precisión del GPS en metros (≥ 0) | [C] |
| location_updated_at | timestamptz | ✓ | | Momento de la posición; con más de 15 min no se muestra como actual | [C] |

### `courier_incident`: novedad del domiciliario [C]
| Columna | Tipo | N | Defecto | Descripción | Origen |
|---|---|---|---|---|---|
| id | uuid | | gen_random_uuid() | PK | [I] |
| courier_id | uuid | | | FK → courier. Máximo una abierta (UNIQUE parcial) | [C] |
| incident_type | varchar(20) | | | VEHICLE_BREAKDOWN, ACCIDENT, HEALTH, PERSONAL_EMERGENCY, APP_PROBLEM, OTHER | [C] |
| note | varchar(1000) | | | Descripción (≥ 5 caracteres) | [C] |
| reported_at | timestamptz | | now() | Fecha del reporte | [C] |
| resolved_at | timestamptz | ✓ | | Resolución | [C] |
| resolved_by_user_id | uuid | ✓ | | Quién la resolvió (el domiciliario o un admin) | [I] |

### `delivery`: entrega del pedido (1:1) [C]
| Columna | Tipo | N | Defecto | Descripción | Origen |
|---|---|---|---|---|---|
| order_id | uuid | | | PK y FK → customer_order | [C] |
| courier_id | uuid | ✓ | | FK → courier; NULL ⇔ UNASSIGNED | [C] |
| assignment_status | varchar(12) | | 'UNASSIGNED' | UNASSIGNED, ASSIGNED, ACCEPTED | [C] |
| assigned_at / accepted_at | timestamptz | ✓ | | Hitos de la asignación (ACCEPTED exige accepted_at) | [I] |
| pickup_qr_token | char(40) | ✓ | | Token hex de 160 bits del QR de recogida; se genera al pasar a READY. Solo lo ve el restaurante | [C] `pickupQrToken` |
| delivery_qr_token | char(40) | ✓ | | Token del QR de entrega; se genera al verificar la recogida. Solo lo ve el cliente | [C] `deliveryQrToken` |
| picked_up_at | timestamptz | ✓ | | Recogida verificada con QR (exige asignación ACCEPTED y ambos tokens) | [C] `pickupVerifiedAt` |
| delivered_at | timestamptz | ✓ | | Entrega verificada con QR (exige picked_up_at) | [C] `deliveryVerifiedAt` |
| reviewed_at / reviewed_by_user_id | timestamptz / uuid | ✓ | | Corroboración de la entrega por el admin (ambos o ninguno; exige delivered_at) | [C] `deliveryReviewedAt/By` |
| city_id | uuid | | | FK → city (destino) | [C] |
| address_label, address_line, sector, reference | varchar | | | Copia de la dirección elegida o manual | [C] `addressSnapshot` |
| latitude / longitude | numeric(9,6) | ✓ | | Destino en el mapa | [C] |
| distance_km | numeric(6,2) | | | Distancia restaurante → destino (≥ 0) | [C] |
| housing_type, complex_name, tower, apartment, gate_instructions | varchar | ✓ | | Copia del detalle de vivienda (cliente y domiciliario; el restaurante no) | [D] Fase 11 B |
| failure_reason | varchar(20) | ✓ | | NO_RESPONSE, REFUSED, WRONG_ADDRESS, UNREACHABLE | [C] |
| failed_at | timestamptz | ✓ | | Momento del NO_RECIBIDO | [C] |
| failure_resolution_note | varchar(1000) | ✓ | | Resolución del caso | [D] decisión 9 |
| failure_resolved_at / failure_resolved_by_user_id | timestamptz / uuid | ✓ | | Cierre del caso (ambos o ninguno) | [D] decisión 9 |

### `order_chat_message`: mensaje del chat del pedido (solo inserción) [D] Fase 11 B
| Columna | Tipo | N | Defecto | Descripción | Origen |
|---|---|---|---|---|---|
| id | bigserial | | | PK creciente; cursor `?after=` | [I] |
| order_id | uuid | | | FK → customer_order | [D] |
| author_user_id | uuid | | | FK → app_user | [D] |
| author_role | varchar(20) | | | CUSTOMER o COURIER | [D] |
| quick_reply | varchar(30) | ✓ | | Código del mensaje rápido; NULL = texto libre | [D] |
| body | varchar(500) | | | Texto mostrado | [D] |
| created_at | timestamptz | | now() | | [D] |

### `order_chat_read`: último mensaje leído por participante [D] Fase 11 B
| Columna | Tipo | N | Defecto | Descripción | Origen |
|---|---|---|---|---|---|
| order_id, user_id | uuid | | | PK compuesta; FK → customer_order y app_user | [D] |
| last_read_message_id | bigint | | | Nunca retrocede (`GREATEST`) | [D] |
| updated_at | timestamptz | | now() | | [I] |

### `delivery_call_attempt`: intento de llamada del domiciliario (solo inserción) [D] Fase 11 B
| Columna | Tipo | N | Defecto | Descripción | Origen |
|---|---|---|---|---|---|
| id | uuid | | gen_random_uuid() | PK | [I] |
| order_id | uuid | | | FK → delivery | [D] |
| courier_id | uuid | | | FK → courier | [D] |
| attempted_at | timestamptz | | now() | Al tocar "Llamar al cliente" (no registra si contestó) | [D] |

### `delivery_assignment_rejection`: rechazo de una asignación (solo inserción) [D] D-5
| Columna | Tipo | N | Defecto | Descripción | Origen |
|---|---|---|---|---|---|
| id | uuid | | gen_random_uuid() | PK | [I] |
| order_id | uuid | | | FK → delivery. Pedido cuya asignación se rechazó | [D] |
| courier_id | uuid | | | FK → courier. Quien rechazó; queda excluido de la reasignación automática de ese pedido | [D] |
| reason | varchar(300) | | | Motivo (≥ 3 caracteres sin espacios). Solo lo ve el admin | [D] |
| rejected_at | timestamptz | | now() | Momento del rechazo | [D] |

---

## Pagos

### `order_payment`: estado de cobro por concepto [C]
| Columna | Tipo | N | Defecto | Descripción | Origen |
|---|---|---|---|---|---|
| id | uuid | | gen_random_uuid() | PK | [I] |
| order_id | uuid | | | FK → customer_order. UNIQUE con concept | [C] |
| concept | varchar(10) | | | FOOD (monto = total − domicilio) o DELIVERY (monto = delivery_fee) | [C] |
| status | varchar(10) | | 'PENDING' | PENDING, APPROVED, REJECTED, REFUNDED | [C] + [D] |
| status_changed_at | timestamptz | ✓ | | Último cambio | [I] |
| status_changed_by_user_id | uuid | ✓ | | Admin que aprobó; NULL = pasarela o sistema | [C] |

### `payment_transaction`: operación con la pasarela [D] decisión 8
| Columna | Tipo | N | Defecto | Descripción | Origen |
|---|---|---|---|---|---|
| id | uuid | | gen_random_uuid() | PK | [D] |
| checkout_id | uuid | | | FK → checkout (cobro único de la compra) | [D] |
| order_id | uuid | ✓ | | FK → customer_order; solo en reembolsos parciales | [D] |
| saved_payment_method_id | uuid | ✓ | | Tarjeta tokenizada usada | [D] |
| transaction_type | varchar(10) | | | CHARGE o REFUND | [D] |
| gateway | varchar(30) | | | Proveedor (p. ej. WOMPI) | [D] |
| gateway_reference | varchar(120) | ✓ | | Id en la pasarela. UNIQUE con gateway | [D] |
| idempotency_key | uuid | | | UNIQUE | [D] |
| amount | numeric(12,0) | | | > 0 | [D] |
| currency | char(3) | | 'COP' | ISO 4217 | [D] |
| status | varchar(10) | | 'PENDING' | PENDING, APPROVED, DECLINED, VOIDED, ERROR | [D] |
| status_detail | varchar(300) | ✓ | | Motivo legible | [D] |
| gateway_payload | jsonb | ✓ | | Respuesta o webhook sin datos de tarjeta | [D] |
| confirmed_by_user_id | uuid | ✓ | | Admin que corroboró el recaudo en el dashboard de Wompi; NULL = webhook | [C] `recordWompiCollection` |
| confirmed_at | timestamptz | ✓ | | Momento de la corroboración | [C] `wompiCollectedAt` |

### `payout_account`: cuenta vinculada del proveedor [C] + [D] decisión 5
| Columna | Tipo | N | Defecto | Descripción | Origen |
|---|---|---|---|---|---|
| id | uuid | | gen_random_uuid() | PK | [D] |
| restaurant_id / courier_id | uuid | ✓ | | Exactamente uno de los dos | [C] |
| beneficiary_label | varchar(120) | | | Nombre o referencia del beneficiario en Wompi | [C] `beneficiaryLabel` |
| destination_masked | varchar(60) | | | Cuenta enmascarada, p. ej. "Bancolombia ••••1234". Debe contener `•` o `*` | [C] `destinationLabel` |
| active | boolean | | true | Una sola activa por proveedor; las anteriores quedan como historia | [I] |

### `provider_payout`: liquidación de un pedido a un proveedor [C]
| Columna | Tipo | N | Defecto | Descripción | Origen |
|---|---|---|---|---|---|
| id | uuid | | gen_random_uuid() | PK | [I] |
| order_id | uuid | | | FK → customer_order. UNIQUE con beneficiary_type | [C] |
| beneficiary_type | varchar(10) | | | RESTAURANT o COURIER | [C] `ProviderKind` |
| payout_account_id | uuid | | | FK → payout_account usada | [C] |
| beneficiary_label / destination_masked | varchar | | | Copia de la cuenta al autorizar | [C] `ProviderPayout` |
| amount | numeric(12,0) | | | Neto autorizado (> 0) | [C] |
| commission_pct / commission_amount | numeric | | | Comisión descontada (copia) | [C] |
| authorized_at / authorized_by_user_id | timestamptz / uuid | | | Autorización en Corrientazo | [C] |
| wompi_reference | varchar(120) | ✓ | | Referencia del pago en Wompi; única sin distinguir mayúsculas | [C] |
| paid_at / paid_by_user_id | timestamptz / uuid | ✓ | | Registro del pago (los tres campos de pago van juntos) | [C] + [I] `paid_by` |

---

## Reputación

### `review`: reseña verificada [C]
| Columna | Tipo | N | Defecto | Descripción | Origen |
|---|---|---|---|---|---|
| id | uuid | | gen_random_uuid() | PK | [C] |
| order_id | uuid | | | FK → customer_order. UNIQUE (una por pedido) | [C] |
| food_rating / delivery_rating | smallint | | | 1-5 | [C] |
| comment | varchar(2000) | | | Obligatorio, no vacío | [C] |
| recommendations | varchar(300) | ✓ | | "Recomienda: …" | [C] |
| restaurant_response | varchar(2000) | ✓ | | Respuesta pública (una sola) | [C] |
| responded_at | timestamptz | ✓ | | Va junto con la respuesta | [I] |
| reported_at | timestamptz | ✓ | | Reportada por el restaurante (NULL = sin reporte) | [C] `reported` |
| hidden | boolean | | false | Ocultada por moderación | [D] decisión 9 |
| moderated_at / moderated_by_user_id | timestamptz / uuid | ✓ | | Decisión del admin | [D] decisión 9 |

### `review_photo`: foto de la reseña [C]
| Columna | Tipo | N | Defecto | Descripción | Origen |
|---|---|---|---|---|---|
| id | uuid | | gen_random_uuid() | PK | [I] |
| review_id | uuid | | | FK → review (CASCADE) | [C] |
| sort_order | smallint | | | 1-3. UNIQUE con review_id | [C] máximo 3 |
| storage_key | varchar(300) | | | Ruta en el almacenamiento de objetos | [I] |
| content_type | varchar(20) | | | image/jpeg, image/png, image/webp | [C] |
| size_bytes | integer | | | ≤ 8 MB | [C] |

---

## Notificaciones

### `notification`: aviso interno [C]
| Columna | Tipo | N | Defecto | Descripción | Origen |
|---|---|---|---|---|---|
| id | uuid | | gen_random_uuid() | PK | [C] |
| user_id | uuid | | | FK → app_user (CASCADE) | [C] |
| order_id | uuid | ✓ | | Pedido relacionado (para abrir el detalle) | [C] |
| message | varchar(500) | | | Texto | [C] `text` |
| read_at | timestamptz | ✓ | | NULL = no leída | [C] `read` |
| created_at | timestamptz | | now() | Fecha | [C] `at` |

---

## Vistas

| Vista | Columnas | Uso |
|---|---|---|
| `v_restaurant_rating` | restaurant_id, food_rating_avg, delivery_rating_avg, review_count | Estrellas y conteo en el catálogo; reemplaza `rating` y `reviews` almacenados |
| `v_current_commission_rule` | city_id, food_commission_pct, delivery_commission_pct, effective_from | Porcentajes que se aplican al crear un pedido en esa ciudad |

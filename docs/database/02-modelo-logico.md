# 2. Modelo lógico de datos

El modelo lógico es independiente del motor. Notación: **PK** clave primaria, **FK** clave
foránea, **AK** clave alterna (única), `?` atributo opcional. Los nombres ya están en inglés,
que es la convención acordada. La correspondencia con los términos de negocio está en la
sección 2.1.

## 2.1 Glosario de nombres

| Negocio (ES) | Lógico (EN) | Negocio (ES) | Lógico (EN) |
|---|---|---|---|
| Usuario | `app_user` | Compra | `checkout` |
| Identidad externa | `user_identity` | Pedido | `customer_order` |
| Ciudad | `city` | Línea de pedido | `order_item` |
| Restaurante | `restaurant` | Opción elegida | `order_item_option` |
| Servicio del restaurante | `restaurant_service` | Evento del pedido | `order_event` |
| Franja horaria | `service_schedule` | Entrega | `delivery` |
| Producto | `product` | Empresa de domicilios | `courier_company` |
| Ingrediente | `product_ingredient` | Domiciliario | `courier` |
| Alérgeno | `allergen`, `product_allergen` | Novedad | `courier_incident` |
| Promoción | `promotion` | Medio de pago de plataforma | `platform_payment_method` |
| Grupo de opciones | `menu_option_group` | Pago del pedido | `order_payment` |
| Opción al gusto | `custom_menu_option` | Transacción de pasarela | `payment_transaction` |
| Dirección | `customer_address` | Cuenta vinculada | `payout_account` |
| Método de pago guardado | `saved_payment_method` | Regla de comisión | `commission_rule` |
| Carrito | `cart`, `cart_item`, `cart_item_option` | Tramo de tarifa | `delivery_fee_tier` |
| Reseña | `review`, `review_photo` | Notificación | `notification` |
| Promoción de Corrientazo | `platform_promotion` | Liquidación a proveedor | `provider_payout` |

`user` y `order` son palabras reservadas en SQL; de ahí `app_user` y `customer_order`.

### Dominios (enumeraciones)

| Dominio | Valores | Equivalente en el frontend |
|---|---|---|
| `Role` | CUSTOMER, RESTAURANT, COURIER, SUPERADMIN | CLIENTE, RESTAURANTE, DOMICILIARIO, SUPERADMIN |
| `MealService` | BREAKFAST, LUNCH, DINNER | Desayunos, Almuerzos, Cenas |
| `ProductType` | DISH, COMBO | (nuevo; antes eran las categorías Combos y Promociones) |
| `OrderStatus` | PENDING, CONFIRMED, PREPARING, READY, ON_THE_WAY, DELIVERED, NOT_RECEIVED, REJECTED, CANCELLED | PENDIENTE, CONFIRMADO, EN_PREPARACION, LISTO, EN_CAMINO, ENTREGADO, NO_RECIBIDO, RECHAZADO, CANCELADO |
| `AssignmentStatus` | UNASSIGNED, ASSIGNED, ACCEPTED | SIN_ASIGNAR, ASIGNADA, ACEPTADA |
| `PaymentStatus` | PENDING, APPROVED, REJECTED, REFUNDED | PENDIENTE, APROBADO, RECHAZADO (+ REFUNDED [D]) |
| `LineType` | PRODUCT, PROMOTION, CUSTOM_MEAL | (antes producto falso `customOrder`) |
| `DeliveryMode` | ASAP, SCHEDULED | now, later |
| `FailureReason` | NO_RESPONSE, REFUSED, WRONG_ADDRESS, UNREACHABLE | Las 4 opciones del selector "no recibido" |
| `IncidentType` | VEHICLE_BREAKDOWN, ACCIDENT, HEALTH, PERSONAL_EMERGENCY, APP_PROBLEM, OTHER | Las 6 opciones de "Reportar novedad" |
| `PaymentChannel` | CASH, GATEWAY, MANUAL_TRANSFER | Hoy solo GATEWAY (Wompi); los otros quedan para el futuro |
| `TransactionType` | CHARGE, REFUND | [D] |
| `TransactionStatus` | PENDING, APPROVED, DECLINED, VOIDED, ERROR | [D] |
| `PlatformPromotionKind` | FOOD, DELIVERY | food, delivery |
| `BeneficiaryType` | RESTAURANT, COURIER | restaurant, courier (`ProviderKind`) |

## 2.2 Relaciones

### Identidad y territorio
- **city** (PK id; AK name+department; name, department, active)
- **app_user** (PK id; AK email; password_hash?, full_name, role: Role, avatar_url?, active, last_login_at?)
- **user_identity** (PK id; FK user_id → app_user; AK provider+provider_subject; AK user_id+provider)
- **auth_refresh_token** (PK id; FK user_id; AK token_hash; expires_at, revoked_at?, user_agent?, ip_address?)
- **password_reset_token** (PK id; FK user_id; AK token_hash; expires_at, used_at?)

### Restaurantes
- **restaurant** (PK id; FK owner_user_id → app_user **[AK, 1:1]**; FK city_id → city; AK slug;
  name, description, public_sector, operational_address, latitude, longitude, image_url?, active,
  min_notice_minutes, max_schedule_days, capacity_per_slot?, service_commission_pct)
- **restaurant_service** (PK id; FK restaurant_id; AK restaurant_id+meal_service; active)
- **service_schedule** (PK id; FK restaurant_service_id; AK restaurant_service_id+weekday; opens_at, closes_at)

### Catálogo
- **product** (PK id; FK restaurant_id; name, description, image_url?, meal_service, product_type,
  price, stock, prep_minutes, active, sold_out, allows_scheduling)
- **product_ingredient** (PK product_id+sort_order; FK product_id; name)
- **allergen** (PK id; AK name)
- **product_allergen** (PK product_id+allergen_id; FK a ambas)
- **promotion** (PK id; FK restaurant_id; FK? (product_id, restaurant_id) → product; name,
  description?, image_url?, meal_service?, original_price?, promo_price, starts_on, ends_on, active)
- **menu_option_group** (PK id; AK meal_service+name; sort_order)
- **custom_menu_option** (PK id; FK restaurant_id; FK option_group_id; name, description, price, active)

### Cuenta del cliente
- **customer_address** (PK id; FK user_id; FK city_id; label, sector, address_line, reference, latitude?, longitude?, is_default)
- **saved_payment_method** (PK id; FK user_id; card_type, brand, bank_name, last4, nickname, gateway?, gateway_token?, deleted_at?)
- **cart** (PK id; FK user_id [AK, 1:1])
- **cart_item** (PK id; FK cart_id; item_type; FK? product_id; FK? promotion_id; FK? restaurant_id;
  meal_service?; quantity, unit_price, note)
- **cart_item_option** (PK cart_item_id+custom_menu_option_id)

### Compra y pedidos
- **checkout** (PK id; FK user_id; FK payment_method_code → platform_payment_method;
  FK? saved_payment_method_id; delivery_mode, requested_for?, AK idempotency_key; AK id+user_id)
- **customer_order** (PK id; AK order_number; FK (checkout_id, customer_id) → checkout(id, user_id);
  FK restaurant_id; status, prep_estimate_minutes, food_subtotal, delivery_fee,
  food_commission_pct, delivery_commission_pct, FK? food_platform_promotion_id, food_discount_amount,
  FK? delivery_platform_promotion_id, delivery_discount_amount, *total_amount*, *food_commission_amount*,
  *delivery_commission_amount*, *restaurant_net_amount*, *courier_net_amount*,
  stock_released_at?, finances_posted_at?, version). *En cursiva: atributos derivados.*
- **order_item** (PK id; FK order_id; item_type; FK? product_id; FK? promotion_id; item_name,
  meal_service, unit_price, quantity, *line_total*, note)
- **order_item_option** (PK id; FK order_item_id; FK? custom_menu_option_id; group_name, option_name, price)
- **order_event** (PK id; FK order_id; event_type, from_status?, to_status?, FK? actor_user_id, description, metadata)

### Logística
- **courier_company** (PK id; AK name; AK? tax_id; phone?, active)
- **courier** (PK id; FK user_id [AK, 1:1]; FK? company_id; FK city_id; phone, vehicle_type?,
  vehicle_plate?, available, service_commission_pct, current_latitude?, current_longitude?,
  location_accuracy_m?, location_updated_at?)
- **courier_incident** (PK id; FK courier_id; incident_type, note, reported_at, resolved_at?, FK? resolved_by_user_id)
- **delivery** (PK/FK order_id → customer_order [1:1]; FK? courier_id; assignment_status,
  assigned_at?, accepted_at?, pickup_qr_token?, delivery_qr_token?, picked_up_at?, delivered_at?,
  reviewed_at?, FK? reviewed_by_user_id, FK city_id,
  address_label, address_line, sector, reference, latitude?, longitude?, distance_km,
  failure_reason?, failed_at?, failure_resolution_note?, failure_resolved_at?, FK? failure_resolved_by_user_id)

### Pagos y configuración
- **platform_payment_method** (PK code; label, channel, active, sort_order)
- **order_payment** (PK id; FK order_id; AK order_id+concept; status, status_changed_at?, FK? status_changed_by_user_id)
- **payment_transaction** (PK id; FK checkout_id; FK? order_id; FK? saved_payment_method_id;
  transaction_type, gateway, gateway_reference?, AK idempotency_key, amount, currency, status,
  status_detail?, gateway_payload?, FK? confirmed_by_user_id, confirmed_at?)
- **payout_account** (PK id; FK? restaurant_id; FK? courier_id [exactamente uno]; beneficiary_label,
  destination_masked, active)
- **provider_payout** (PK id; FK order_id; AK order_id+beneficiary_type; FK payout_account_id;
  beneficiary_label, destination_masked, amount, commission_pct, commission_amount, authorized_at,
  FK authorized_by_user_id, AK? wompi_reference, paid_at?, FK? paid_by_user_id)
- **platform_promotion** (PK id; name, kind, percent, active, starts_on, ends_on, FK? created_by_user_id)
- **commission_rule** (PK id; FK? city_id; AK city_id+effective_from; food_commission_pct,
  delivery_commission_pct, effective_from, FK? created_by_user_id)
- **delivery_fee_tier** (PK id; FK? city_id; AK city_id+max_km; fee)

### Reputación y notificaciones
- **review** (PK id; FK order_id [AK, 1:1]; food_rating, delivery_rating, comment, recommendations?,
  restaurant_response?, responded_at?, reported_at?, hidden, moderated_at?, FK? moderated_by_user_id)
- **review_photo** (PK id; FK review_id; AK review_id+sort_order; storage_key, content_type, size_bytes)
- **notification** (PK id; FK user_id; FK? order_id; message, read_at?)

## 2.3 Cardinalidades

| Relación | Cardinalidad | Regla |
|---|---|---|
| app_user — restaurant | 1 : 0..1 | Un usuario RESTAURANT administra un restaurante [D] |
| app_user — courier | 1 : 0..1 | Un usuario COURIER tiene un perfil de domiciliario [C] |
| app_user — cart | 1 : 0..1 | Un carrito persistente por cliente [C] |
| city — restaurant / courier / customer_address | 1 : N | [D] |
| restaurant — restaurant_service | 1 : 0..3 | Uno por servicio [C] |
| restaurant_service — service_schedule | 1 : 0..7 | Una franja por día [D] |
| restaurant — product / promotion / custom_menu_option | 1 : N | [C] |
| product — promotion | 1 : 0..1 | [C] (búsqueda por `productId`) |
| product — allergen | N : M | [C] |
| checkout — customer_order | 1 : 1..N | Un pedido por restaurante [C] + [D] |
| checkout — payment_transaction | 1 : 0..N | Cobro, reintentos, reembolsos [D] |
| customer_order — order_item | 1 : 1..N | [C] |
| customer_order — delivery | 1 : 1 | [C] |
| customer_order — order_payment | 1 : 2 | FOOD y DELIVERY [C] |
| customer_order — review | 1 : 0..1 | [C] |
| customer_order — order_event | 1 : 1..N | [C] |
| customer_order — provider_payout | 1 : 0..2 | Uno al restaurante y uno al domiciliario [C] |
| platform_promotion — customer_order | 1 : N (opcional, una por tipo) | [C] |
| restaurant / courier — payout_account | 1 : N (una activa) | [C] + [D] |
| payout_account — provider_payout | 1 : N | [C] |
| courier — delivery | 1 : N | [C] |
| courier — courier_incident | 1 : N (máximo 1 abierta) | [C] |
| courier_company — courier | 1 : N (opcional) | [D] |
| review — review_photo | 1 : 0..3 | [C] |

## 2.4 Normalización

**1FN, valores atómicos.** El frontend guarda varias listas dentro de un solo objeto. En el
modelo lógico cada una pasa a su propia relación:

| Lista en el frontend | Relación |
|---|---|
| `ServiceSchedule.days[]` | `service_schedule` (una fila por día) |
| `Product.ingredients[]` + `includes` | `product_ingredient` |
| `Product.allergens[]` | `allergen` + `product_allergen` |
| `Order.lines[]` | `order_item` |
| `Order.history[]` | `order_event` |
| `Review.photos[]` | `review_photo` |
| `Config.rates[]` | `delivery_fee_tier` |
| `Config.paymentMethods[]` | `platform_payment_method` |
| `Courier.incident` | `courier_incident` (con historial) |
| `Order.restaurantPayout`, `Order.courierPayout` | `provider_payout` (una fila por proveedor) |
| `Order.platformPromotionNames[]` | FK a `platform_promotion` por tipo |

**2FN.** Las claves compuestas (`product_ingredient`, `product_allergen`, `cart_item_option`)
no tienen atributos que dependan solo de una parte de la clave.

**3FN, sin dependencias transitivas.** Se eliminaron estos datos derivables:

| Dato del frontend | Por qué sobra | Cómo se obtiene |
|---|---|---|
| `Courier.name` | Repite `app_user.full_name` | Del usuario |
| `Restaurant.rating`, `reviews` | Se calculan con las reseñas | Vista `v_restaurant_rating` |
| `Review.customerId`, `restaurantId` | Dependen del pedido | `review → customer_order` |
| `Order.city` | Depende del restaurante y de la entrega | `restaurant.city_id`, `delivery.city_id` |
| `CustomMenuOption.service` | Depende del grupo | `menu_option_group.meal_service` |
| `Order.paymentMethod` (texto) | Depende de la compra | `checkout.payment_method_code` |
| `Order.scheduledFor` | Es igual para todos los pedidos de la compra | `checkout.requested_for` |
| Datos de la promoción ligada (descripción, imagen, servicio, precio original) | Dependen del producto | Se leen del producto |
| `Product.schedule` (texto) | Lo determinan los horarios | Se elimina |
| `Order.restaurantPaidAt`, `courierPaidAt` | Repiten `paidAt` de la liquidación | `provider_payout.paid_at` |
| `Order.wompiCollectionReference`, `wompiCollectedAt` | Pertenecen al cobro | `payment_transaction.gateway_reference`, `confirmed_at` |
| `Courier.paymentAlias` | Repite la cuenta vinculada | `payout_account.destination_masked` |

### Desnormalizaciones controladas (justificadas)

| Atributo | Motivo | Cómo se protege la consistencia |
|---|---|---|
| Snapshots en `customer_order`, `order_item`, `order_item_option` y `delivery` (precios, nombres, porcentajes, dirección) | **Historia:** representan lo que se pactó, no el estado actual del catálogo [C] | Se escriben una sola vez al crear el pedido |
| `customer_order.customer_id` | Consulta "mis pedidos" y autorización sin `JOIN` | FK compuesta `(checkout_id, customer_id) → checkout(id, user_id)`: no puede diferir |
| `customer_order.food_subtotal` | Base financiera inmutable; evita sumar líneas en cada consulta | Lo calcula el servicio de checkout en la misma transacción que las líneas (prueba de integración) |
| `promotion.restaurant_id` cuando está ligada a un producto | Permite listar promociones por restaurante sin `JOIN` | FK compuesta `(product_id, restaurant_id) → product(id, restaurant_id)` |
| Montos derivados (`total_amount`, comisiones, netos, `line_total`) | Lectura frecuente | **Columnas generadas** por la BD: imposible que diverjan |
| Copia de cuenta, monto y comisión en `provider_payout` | **Historia:** lo que se autorizó pagar, aunque luego cambie la cuenta o la comisión [C] | Se escriben al autorizar; el servicio no los modifica después |

## 2.5 Restricciones de integridad

| Regla | Dónde se garantiza |
|---|---|
| Email único sin distinguir mayúsculas | BD (`citext` + UNIQUE) |
| Usuarios no clientes deben tener contraseña (RN-01) | BD (CHECK) |
| El dueño del restaurante tiene rol RESTAURANT; el domiciliario, rol COURIER | BD (FK compuesta a `app_user(id, role)`) |
| Google solo para clientes (RN-01) | Servicio (AuthService) |
| Horario: inicio < fin, día 0-6, una franja por día | BD |
| Stock ≥ 0; precio > 0; promo < original; fin ≥ inicio | BD |
| Una promoción por producto | BD (índice único parcial) |
| Coherencia del tipo de línea (carrito y pedido) | BD (CHECK por tipo) |
| Una línea por producto o promoción en el carrito | BD (índice único parcial) |
| Validaciones de checkout (RN-06, RN-07, RN-08) | Servicio (CheckoutService) |
| Máquina de estados del pedido (RN-14) | Servicio (OrderStateMachine) + `version` para concurrencia |
| Liberación de stock una sola vez (RN-10) | BD (`stock_released_at` solo en REJECTED/CANCELLED) + servicio |
| Finanzas solo si DELIVERED (RN-17) | BD (CHECK) |
| Asignación coherente (UNASSIGNED ⇔ sin domiciliario; ACCEPTED ⇒ `accepted_at`) | BD |
| Domiciliario de la misma ciudad (RN-13) | Servicio (DispatchService) |
| Máximo una novedad abierta; con novedad no puede estar disponible (RN-22) | BD (índice único parcial + triggers) |
| Una reseña por pedido; máximo 3 fotos de 8 MB | BD |
| Reseña solo de pedido DELIVERED del propio cliente | Servicio (ReviewService) |
| Cuenta vinculada de exactamente un dueño; una activa; descripción enmascarada | BD |
| QR: recogida solo con asignación ACCEPTED; entrega solo tras la recogida; corroboración solo tras la entrega | BD (CHECK en `delivery`) |
| El QR escaneado coincide con el del pedido y la etapa | Servicio (DeliveryService, comparación en tiempo constante) |
| Descuento de plataforma ≤ comisión correspondiente; promoción ⇔ descuento > 0 | BD (CHECK) |
| Elegir la mayor promoción vigente que quepa en la comisión (RN-28) | Servicio (PricingService) |
| Un pago por proveedor y pedido; referencia de Wompi única; pagado ⇔ referencia | BD |
| Requisitos para autorizar una liquidación (RN-29) | Servicio (PayoutService) |
| Ubicación del domiciliario visible solo al cliente del pedido y con menos de 15 min (RN-30) | Servicio (TrackingService) |
| Evento del pedido y regla de comisión inmutables | BD (trigger de solo inserción) |
| Idempotencia de checkout y de transacciones | BD (UNIQUE `idempotency_key`) |

## 2.6 Reglas de derivación

| Atributo | Fórmula | Origen |
|---|---|---|
| `total_amount` | food_subtotal + delivery_fee − food_discount_amount − delivery_discount_amount | [C] |
| `food_commission_amount` | round(food_subtotal × food_commission_pct / 100) | [C] (`Math.round`) |
| `delivery_commission_amount` | round(delivery_fee × delivery_commission_pct / 100) | [C] |
| `restaurant_net_amount` | food_subtotal − food_commission_amount | [C] |
| `courier_net_amount` | delivery_fee − delivery_commission_amount | [C] |
| `line_total` | unit_price × quantity | [C] |
| `prep_estimate_minutes` | max(prep_minutes) de las líneas | [C] |
| `delivery_fee` | Primer tramo con max_km ≥ distancia (los de la ciudad o, si no hay, los globales) | [C] + [D] |
| Comisión del pedido | `restaurant.service_commission_pct` (comida) y `courier.service_commission_pct` (domicilio) del asignado | [C] |
| Comisión por defecto de un proveedor nuevo | Regla más reciente con `effective_from ≤ ahora`; la de la ciudad tiene prioridad sobre la global | [C] + [D] |
| Descuento de plataforma por tipo | round(base × percent / 100) de la promoción vigente de mayor % que no supere la comisión | [C] |
| Ingreso neto de Corrientazo | comisiones − descuentos de plataforma | [C] |
| Servicio de una línea al gusto | `menu_option_group.meal_service` | [C] |

> La comisión se calcula sobre `food_subtotal` y `delivery_fee` **antes** del descuento, como en el
> frontend: el descuento de plataforma sale de la comisión de Corrientazo y los netos de los
> proveedores no cambian.

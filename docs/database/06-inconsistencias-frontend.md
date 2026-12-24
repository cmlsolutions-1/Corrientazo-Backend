# 6. Inconsistencias y funcionalidades incompletas del frontend

Resultado de la ingeniería inversa del prototipo. Severidad: **Alta** (afecta datos o dinero),
**Media** (regla de negocio incorrecta o incompleta), **Baja** (calidad o deuda técnica).
La columna "Tratamiento" indica cómo lo resuelve el modelo o qué debe hacer el backend o el
frontend.

> **Revisión del 21-12-2026 (commit `729d4ef`, "integración google maps y datos wompi").** Los
> hallazgos que ese commit resolvió están marcados con ~~tachado~~ y **[Resuelto]**. Los nuevos
> están en la sección 6.4. Los números de línea de las secciones 6.1 a 6.3 corresponden al commit
> anterior (`1fc03c0`) y pueden haberse desplazado.

## 6.1 Errores de modelo o reglas

| # | Hallazgo | Ubicación | Sev. | Tratamiento |
|---|---|---|---|---|
| 1 | El menú al gusto y las promociones independientes **crean un producto falso** (`customOrder: true`, `stock: 999`, inactivo) por cada vez que se agregan al carrito. | `components/corrientazo-app.tsx:1151` | Alta | Tipos de línea `CUSTOM_MEAL` / `PROMOTION` + tablas de opciones (ADR-12). El frontend debe enviar `{ type, restaurantId, mealService, optionIds[] }`. |
| 2 | `Combos` y `Promociones` se validan **siempre contra el horario del almuerzo**. El combo *"Desayuno para dos"* (p24) solo podría pedirse a mediodía. | `lib/corrientazo.ts:1053`, `client-experience.tsx` (ProductDetail) | Alta | `product.meal_service` obligatorio + `product_type` (ADR-11). El editor de productos debe pedir ambos campos. |
| 3 | La categoría de producto "Promociones" duplica el concepto de la entidad Promoción. | `lib/corrientazo.ts:15` | Media | Se elimina como categoría (decisión 2). |
| 4 | El número de pedido se calcula con `1050 + draft.orders.length`: hay colisiones con concurrencia o si se borran pedidos. | `checkout-experience.tsx` (confirmOrder) | Alta | `SEQUENCE order_number_seq`. |
| 5 | La validación de stock y el descuento ocurren en el cliente: dos clientes pueden comprar la última unidad. | `checkout-experience.tsx:269,351` | Alta | `UPDATE … WHERE stock >= q` en una transacción + `CHECK (stock >= 0)`. |
| 6 | Si el restaurante **rechaza** un pedido, el domiciliario sigue asignado y la entrega queda "ASIGNADA" para siempre. | `operator-experience.tsx:172` | Media | Al pasar a REJECTED o CANCELLED, el servicio debe liberar la entrega (evento `COURIER_UNASSIGNED`) y notificar al domiciliario. |
| 7 | El domiciliario recibe la asignación **antes** de que el restaurante acepte y **no puede rechazarla**. | `checkout-experience.tsx`, `operator-experience.tsx:1324` | Media | El modelo lo soporta tal cual. Hay que decidir si se agrega "rechazar asignación" (bastaría un evento y volver a UNASSIGNED). |
| 8 | Al cancelar desde "Mis pedidos" no se notifica al restaurante ni al domiciliario. Solo el restaurante notifica al cliente sus cambios. | `customer-account.tsx:107` | Media | NotificationService centralizado por evento de dominio. |
| 9 | El NO_RECIBIDO queda "pendiente de revisión" **sin flujo de cierre**; no se define qué pasa con el pago ni el inventario. | `operator-experience.tsx:1367` | Media | Campos de resolución en `delivery` (decisión 9). Falta definir la regla de negocio (¿reembolso? ¿cobro?). |
| 10 | ~~El admin aprueba solo el pago de la comida; el del domicilio nunca cambia de PENDIENTE.~~ **[Resuelto]** al corroborar el recaudo de Wompi se aprueban los dos conceptos. Sigue sin existir "rechazar pago". | `lib/corrientazo.ts` (`recordWompiCollection`) | Baja | `order_payment` por concepto con estados APPROVED/REJECTED. |
| 11 | ~~Pagar con tarjeta se marca APROBADO al instante sin pasarela.~~ **[Resuelto]** el checkout recauda solo por Wompi y el pedido nace PENDIENTE. `paymentMethod` sigue siendo texto libre ("Wompi · pendiente de corroboración"). | `checkout-experience.tsx` | Media | `checkout.payment_method_code = 'WOMPI'` + `payment_transaction` (ADR-10). |
| 12 | La ciudad de la dirección es **texto libre** y se compara con la del restaurante por igualdad de cadenas; el selector del catálogo tiene las ciudades fijas en el código. | `checkout-experience.tsx`, `customer-profile.tsx`, `corrientazo-app.tsx:1358` | Media | Catálogo `city` y FK (ADR-15). Las ciudades deben venir de la API. |
| 13 | Las distancias son ficticias (`routeKey` → 1,8 o 3,2 km fijos) y las direcciones nuevas no tienen coordenadas. | `checkout-experience.tsx` (`distanceFor`) | Alta | El backend debe geocodificar la dirección y calcular la distancia (haversine o motor de rutas). Las coordenadas son opcionales en el modelo, pero sin ellas no hay tarifa. |
| 14 | El registro con correo crea una dirección "Por completar" en Armenia. | `corrientazo-app.tsx:371` | Baja | No replicar; el checkout pide la dirección. |
| 15 | Al vincular Google a un cliente existente se cambia `authProvider` a `google` (el campo pierde sentido si el usuario sigue usando contraseña). | `corrientazo-app.tsx:432` | Baja | `user_identity` permite contraseña y Google a la vez. |
| 16 | La nota de cada línea del carrito **se pierde al confirmar** (no se copia al pedido) y el restaurante nunca la ve. | `checkout-experience.tsx` (`lines: …`) | Media | `order_item.note`. El frontend debe mostrarla en el detalle del pedido. |
| 17 | ~~El código de entrega viaja en el pedido que recibe el domiciliario.~~ **[Reemplazado]** por dos QR. El riesgo sigue igual: los tokens están en el estado del navegador. | `lib/corrientazo.ts` (`orderQrPayload`) | Media | La API entrega `pickup_qr_token` solo al restaurante y `delivery_qr_token` solo al cliente; el domiciliario envía lo escaneado (ADR-22). |
| 18 | Se puede reseñar un pedido entregado que ya tiene reseña si se manipula el estado (solo hay una validación visual). | `customer-account.tsx:218` | Baja | `UNIQUE (order_id)` en `review`. |
| 19 | Las fotos de reseñas se guardan como **data-URL base64** dentro del estado. | `customer-account.tsx` (prepareReviewPhoto) | Media | Almacenamiento de objetos + `review_photo.storage_key`. |
| 20 | El admin reasigna domiciliario con el actor fijo `'u-admin'` en el historial. El commit nuevo repite el problema en recaudos, corroboraciones, autorizaciones y pagos. | `corrientazo-app.tsx:1594`, `admin-payments.tsx:61,69,87,109` | Media | `actor_user_id`, `confirmed_by_user_id`, `reviewed_by_user_id`, `authorized_by_user_id` y `paid_by_user_id` salen del token. |
| 21 | El admin puede asignar un domiciliario **no disponible** o con novedad (el selector solo lo indica). | `corrientazo-app.tsx` (AdminArea) | Media | Regla a confirmar; el servicio debería al menos advertir. |
| 22 | Al calcular la calificación del producto se toman todas las reseñas de pedidos que lo incluyen, aunque la reseña evalúa el pedido completo. | `client-experience.tsx` (ProductDetail) | Baja | Se mantiene así (no hay calificación por producto); se documenta. |

## 6.2 Funcionalidades incompletas o simuladas

| # | Funcionalidad | Estado actual | Necesario en el backend |
|---|---|---|---|
| 23 | Recuperación de contraseña | Mensaje simulado | `password_reset_token` + envío de correo |
| 24 | Alta de restaurantes, domiciliarios, empresas y usuarios internos | **Parcial:** ya existe el alta de restaurantes y domiciliarios (`AdminProviders`). Faltan empresas de domicilios y superadministradores | Endpoints de administración (ver 6.5, hallazgos 47-49) |
| 25 | Activar o desactivar usuarios | `user.active` existe pero no hay UI | Endpoint de admin |
| 26 | Edición del perfil del restaurante (nombre, descripción, imagen, dirección) | Solo lectura | Endpoint de restaurante |
| 27 | Cuentas de recepción de pago | **Resuelto para el admin** (beneficiario Wompi + cuenta enmascarada). El perfil del domiciliario aún muestra "Nequi demo · 300 *** 7219" fijo (`operator-experience.tsx:1314`) | `payout_account` |
| 28 | Tarifas por km | **[Resuelto]** el admin agrega, edita y quita tramos | CRUD admin de `delivery_fee_tier` |
| 29 | Medios de pago de la plataforma | `Config.paymentMethods` ya no se usa en el checkout (solo Wompi) | Catálogo con WOMPI; CRUD solo si se habilitan otros medios |
| 30 | Moderación de reseñas reportadas | El restaurante reporta, pero nadie modera | Cola de moderación en el admin |
| 31 | Liquidaciones | **Implementadas a mano:** autorizar y registrar la referencia del pago en Wompi | `provider_payout` (ADR-23); dispersión automática fuera de alcance |
| 32 | Capacidad por franja | Se guarda, no se aplica | Decisión 6A |
| 33 | Seguimiento en vivo | **Implementado** con el GPS del navegador, pero se guarda en `localStorage` y no sincroniza teléfonos distintos | Endpoint para que el domiciliario publique su posición y el cliente la consulte (sondeo cada 60 s, como hoy; WebSocket opcional) (ADR-25) |
| 34 | Notificaciones push, correo o WhatsApp | No existen | Fuera de alcance |
| 35 | Alérgenos | Solo en los datos semilla; no se editan | CRUD en el editor de productos |
| 36 | Descuentos (`discount`) | **[Resuelto]** promociones de Corrientazo: la comisión se calcula antes del descuento y el descuento sale de ella | `platform_promotion` + columnas de descuento en el pedido (ADR-24) |

## 6.3 Campos sin uso o código muerto

| # | Elemento | Ubicación | Tratamiento |
|---|---|---|---|
| 37 | `Config.deliveryPaidWithFood` | `lib/corrientazo.ts:251` | No se modela; confirmar si representa una regla real |
| 38 | `Product.schedule` (texto libre) | `lib/corrientazo.ts:78` | Se elimina; lo determina `service_schedule` |
| 39 | `Address.routeKey` | `lib/corrientazo.ts:89` | Se elimina; se reemplaza por coordenadas |
| 40 | `SchedulePanel` (horarios por día sin guardar) | `operator-experience.tsx:1009` | Código muerto; lo reemplazó `ServiceSchedulePanel` |
| 41 | `Restaurant.rating` / `reviews` almacenados | `lib/corrientazo.ts:53-54` | Vista `v_restaurant_rating` |
| 42 | `Courier.name` duplicado de `User.name` | `lib/corrientazo.ts:158` | Se deriva del usuario |
| 43 | `Review.recommendations` | `customer-account.tsx:681` | El formulario siempre lo envía vacío; agregar el campo a la UI o eliminarlo |
| 44 | Datos personales de demostración fijos (placa, contacto, Nequi) | `operator-experience.tsx:1289` y perfil del domiciliario | Se sustituyen por datos reales del modelo |

## 6.4 Hallazgos del commit `729d4ef`

| # | Hallazgo | Ubicación | Sev. | Tratamiento |
|---|---|---|---|---|
| 45 | **La imagen del QR se genera en un servicio externo** (`api.qrserver.com`) y la URL lleva el token. El README dice goQR.me, pero el código usa qrserver. Un tercero recibe los tokens que prueban la recogida y la entrega. | `components/order-qr.tsx:12` | Alta | Generar el QR en el navegador con una librería (p. ej. `qrcode`). El backend nunca envía tokens a terceros. |
| 46 | La referencia de recaudo de Wompi se exige **por pedido** y no puede repetirse, pero un checkout con varios restaurantes es **un solo pago** en Wompi: el admin no puede registrar la misma referencia en los demás pedidos. | `lib/corrientazo.ts` (`recordWompiCollection`), `admin-payments.tsx` | Alta | El recaudo es de la compra (`payment_transaction.checkout_id`); al confirmarlo se aprueban los `order_payment` de todos sus pedidos. El frontend debe corroborar por compra, no por pedido. |
| 47 | El alta de domiciliarios **no pide teléfono** ni vehículo, y la empresa es texto libre ("Independiente"). | `admin-providers.tsx` | Media | El modelo exige `courier.phone`; la empresa es FK a `courier_company` (NULL = independiente). El formulario debe pedir el teléfono y elegir la empresa de una lista. |
| 48 | El alta de restaurantes copia las **coordenadas de otro restaurante** de la misma ciudad (o unas fijas) y la ciudad es texto libre. | `admin-providers.tsx` | Media | El backend geocodifica la dirección operativa (D-3) y la ciudad sale del catálogo. |
| 49 | Los proveedores nuevos quedan con la **clave de demostración** compartida. | `admin-providers.tsx` (`demoPassword`) | Alta | Invitación por correo con un token de un solo uso para fijar la contraseña (reutiliza `password_reset_token`). |
| 50 | El botón "Conectar" del admin pone `available = true` aunque el domiciliario tenga una novedad abierta. | `admin-providers.tsx` (`ProviderCard`) | Media | El trigger `trg_courier_availability_guard` lo impide en la BD; el servicio debe devolver un error claro. |
| 51 | El **domiciliario** pasa el pedido de LISTO a EN_CAMINO; antes lo hacía el restaurante. El README y la matriz de autorización deben reflejarlo. | `lib/corrientazo.ts` (`allowedTransition`) | Media | Matriz del plan actualizada: `READY → ON_THE_WAY` solo con el QR de recogida, por el domiciliario. |
| 52 | Al reasignar domiciliario se recalcula la comisión del domicilio con la del nuevo; el checkout la calcula con el **primer candidato** de la vista previa. Si cambia la disponibilidad entre la vista previa y la confirmación, el cliente ve un desglose distinto. | `checkout-experience.tsx`, `corrientazo-app.tsx` (AdminArea `assign`) | Baja | El total del cliente no cambia (la comisión solo afecta el neto). El servicio recalcula en la transacción del checkout. |
| 53 | La billetera de tarjetas sigue en "Mi cuenta", pero el checkout ya no permite elegirlas. | `customer-account.tsx:358` | Baja | Decidir si se conserva (tokenización de Wompi) o se elimina. El modelo la mantiene (`saved_payment_method`). |
| 54 | La **clave de Google Maps Embed** se lee de `NEXT_PUBLIC_GOOGLE_MAPS_EMBED_KEY`, así que queda visible en el navegador. | `courier-route-map.tsx`, `customer-tracking-map.tsx` | Media | Es lo esperado en Maps Embed, pero la clave debe estar **restringida por dominio (HTTP referrer) y solo a Maps Embed API** en Google Cloud. No sirve para geocodificar ni calcular distancias: para eso el backend necesita su propia clave de servidor (D-3). |
| 55 | `isPromotionCurrent` calcula "hoy" con `toISOString()` (fecha **UTC**). Entre las 19:00 y la medianoche de Bogotá, la promoción ya se evalúa con el día siguiente. | `lib/corrientazo.ts:245` (`isPromotionCurrent`) | Media | El backend evalúa la vigencia con la fecha de `America/Bogota` (`PricingService`). El frontend debe mostrar el precio que devuelve la API. |

## 6.5 Seguridad (ya advertidas en el README)

- Las contraseñas están en claro en el estado y se comparan en el cliente.
- La sesión es solo el `id` del usuario en `localStorage`; cualquiera puede suplantar a otro.
- El aislamiento por rol y por tenant es solo visual: todo el estado (incluidos los de otros
  restaurantes y los códigos de entrega) está en el navegador.
- "Restablecer demostración" borra todo el estado desde la cuenta de cliente.
- Los tokens QR y la ubicación del domiciliario viven en `localStorage`: cualquier usuario del
  navegador puede leerlos.

El backend debe repetir **todas** las validaciones de las secciones 6.1, 6.2 y 6.4. El frontend no
es un límite de seguridad.

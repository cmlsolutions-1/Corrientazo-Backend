# Modelo de base de datos · Corrientazo

Diseño de la base de datos PostgreSQL que soportará el backend NestJS + TypeORM. Se obtuvo por
ingeniería inversa del prototipo frontend y de las decisiones del product owner.

## Entregables

| # | Documento | Contenido |
|---|---|---|
| 1 | [Dominio y modelo conceptual](01-dominio-y-modelo-conceptual.md) | Descripción del negocio, reglas, contextos DDD, ciclos de vida, modelo conceptual |
| 2 | [Modelo lógico](02-modelo-logico.md) | Relaciones, claves, cardinalidades, normalización (3FN), integridad, derivaciones |
| 3 | [Modelo físico y diagrama ER](03-modelo-fisico.md) | Tipos, diagrama entidad-relación en Mermaid, índices, triggers, concurrencia, seguridad, mapeo a TypeORM |
| 4 | [Diccionario de datos](04-diccionario-de-datos.md) | Todas las tablas y columnas, con su origen |
| 5 | [Decisiones arquitectónicas](05-decisiones-arquitectonicas.md) | Justificación (ADR) de cada decisión |
| 6 | [Inconsistencias del frontend](06-inconsistencias-frontend.md) | Hallazgos, funcionalidades incompletas y su tratamiento |
| 7 | [`schema.sql`](schema.sql) | Script de creación (PostgreSQL ≥ 15) con datos de referencia |

El plan de implementación del backend está en [`spec/plan-backend.md`](../../spec/plan-backend.md).

## Decisiones del product owner incorporadas

| # | Decisión |
|---|---|
| 1 | Un solo usuario por restaurante |
| 2 | El producto tiene **servicio** (desayuno, almuerzo o cena) y **tipo** (plato o combo); "Promociones" deja de ser categoría |
| 3 | Catálogo de ciudades; tarifas y comisión **por defecto** globales con sustitución opcional por ciudad. Desde el commit `729d4ef` cada proveedor tiene su propia comisión |
| 4 | La empresa de domicilios es una entidad |
| 5 | Cuentas de recepción de pago. Las liquidaciones manuales por pedido ya se modelan porque el frontend las implementó |
| 6 | La capacidad por franja se almacena pero no se aplica (opción A) |
| 7 | Horarios con horas distintas por día |
| 8 | Integración con pasarela de pago (tabla de transacciones). La pasarela es **Wompi** |
| 9 | NO_RECIBIDO y moderación de reseñas con campos mínimos de resolución |
| 10 | Entidad Compra (`checkout`) que agrupa los pedidos de una confirmación |

## Resumen del modelo

- **40 tablas**, **2 vistas**, **4 triggers de integridad** (más el de `updated_at` en cada tabla mutable) y **1 secuencia**.

## Cambios por el commit `729d4ef` del frontend

| Cambio del frontend | Ajuste en el modelo |
|---|---|
| Código de entrega de 4 dígitos → **dos QR** (recogida y entrega); el domiciliario pasa el pedido a EN_CAMINO | `delivery`: `pickup_qr_token`, `delivery_qr_token`, `reviewed_at`, `reviewed_by_user_id`; se elimina `delivery_code` |
| Comisión **por restaurante y por domiciliario** | `service_commission_pct` en `restaurant` y `courier`; `commission_rule` pasa a ser la comisión por defecto |
| **Promociones de Corrientazo** financiadas con la comisión | Tabla `platform_promotion`; en el pedido, promoción y descuento por tipo (comida y domicilio) en lugar de `discount_amount` |
| Recaudo solo por **Wompi**, corroborado a mano | Medio de pago WOMPI; `payment_transaction.confirmed_by_user_id` y `confirmed_at` |
| **Liquidación** manual por pedido: autorizar y registrar la referencia de Wompi | Tabla `provider_payout`; `payout_account` se simplifica a beneficiario + cuenta enmascarada (ya no guarda números cifrados) |
| **GPS** del domiciliario | `courier.location_accuracy_m` y reglas de vigencia |
| Alta de proveedores, tramos de tarifa editables | Sin cambios de esquema; nuevos endpoints en el plan |
| Google Maps **Embed** en el frontend | Sin cambios: solo muestra mapas. La clave es pública y debe restringirse por dominio. Geocodificar y calcular distancias en el backend sigue pendiente (D-3) |
- Contextos: identidad, territorio, restaurantes, catálogo, cuenta del cliente, pedidos,
  logística, pagos y finanzas, reputación, notificaciones y configuración.

## Cómo crear la base de datos

```bash
createdb corrientazo
psql -v ON_ERROR_STOP=1 -d corrientazo -f docs/database/schema.sql
```

El script corre dentro de una transacción (si falla, no deja nada a medias) y siembra los
datos de referencia del frontend: ciudades, grupos del menú al gusto, medios de pago, comisión
global del 15 % y del 10 %, y los tramos de tarifa. En NestJS debe ejecutarse desde la
migración inicial de TypeORM (ver [modelo físico §3.7](03-modelo-fisico.md#37-correspondencia-con-typeorm)).

## Verificación realizada

El script se ejecutó en PostgreSQL embebido (PGlite) con una batería de 59 pruebas de
integridad, todas exitosas. Se comprobó:
- la unicidad de correos sin distinguir mayúsculas;
- las FKs por rol;
- el stock no negativo;
- la regla de una promoción por producto;
- la coherencia de los tipos de línea;
- los montos generados idénticos a los del frontend (16.000 / 1.800 / 400 / 10.200 / 3.600);
- la FK compuesta pedido-compra;
- la inmutabilidad de eventos y comisiones;
- las reglas de novedad del domiciliario;
- la reseña única;
- el límite de fotos;
- las vistas;
- el orden de la verificación con QR (no se recoge sin aceptar ni se entrega sin recoger);
- que el descuento de plataforma no supera la comisión y deja intactos los netos (total 14.400, netos 10.200 y 3.600);
- la cuenta vinculada enmascarada y única por proveedor;
- un pago por proveedor y pedido, y referencias de Wompi únicas;
- y los campos de ubicación del domiciliario.

Antes de producción conviene repetir la prueba en un PostgreSQL 15 o 16 de servidor.

## Convención de origen

En todos los documentos: **[C]** identificado en el código · **[I]** inferido · **[D]** decisión del product owner.

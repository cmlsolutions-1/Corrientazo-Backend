# 1. Dominio de negocio y modelo conceptual

> Convención de origen: **[C]** = requisito identificado en el código del frontend ·
> **[I]** = inferido por el arquitecto · **[D]** = decisión tomada con el product owner.

## 1.1 Descripción general del dominio

**Corrientazo** es un *marketplace* local de comida casera y criolla que opera en varias
ciudades de Colombia (Armenia, Pereira y Manizales en los datos semilla) [C]. Conecta cuatro
actores:

| Actor | Objetivo de negocio |
|---|---|
| **Cliente** | Descubrir cocinas de barrio de su ciudad, pedir platos preparados, promociones o comidas "al gusto", recibirlas en su dirección ya o en una hora programada, pagar y calificar. |
| **Restaurante** | Emprendimiento de comida casera. Publica su carta, controla inventario, horarios por servicio (desayuno, almuerzo, cena), atiende pedidos en orden de llegada (FIFO) y recibe su neto menos la comisión de la plataforma. |
| **Domiciliario** | Repartidor independiente o de una empresa de domicilios. Recibe asignaciones automáticas, verifica la recogida y la entrega escaneando códigos QR, comparte su ubicación GPS mientras va en camino y recibe la tarifa de domicilio menos su comisión. |
| **Superadministrador** | Opera la plataforma: crea restaurantes y domiciliarios con su comisión y cuenta vinculada, supervisa pedidos, reasigna domiciliarios, corrobora entregas y recaudos de Wompi, autoriza y registra los pagos a proveedores, crea promociones de Corrientazo y define comisiones por defecto y tarifas. |

### Proceso de negocio central

```mermaid
flowchart LR
    A[Cliente arma carrito<br/>de 1..n restaurantes] --> B[Checkout / Compra]
    B -->|1 pedido por restaurante| C[Pedido PENDIENTE]
    B --> P[Recaudo por Wompi]
    C -->|asignación automática| D[Entrega ASIGNADA]
    C -->|restaurante acepta| E[CONFIRMADO → EN PREPARACIÓN → LISTO<br/>QR de recogida]
    D -->|domiciliario acepta| F[Entrega ACEPTADA]
    E & F -->|domiciliario escanea QR del restaurante| G[EN CAMINO + GPS]
    G -->|domiciliario escanea QR del cliente| H[ENTREGADO → finanzas → reseña]
    H -->|admin corrobora entrega y recaudo| L[Liquidación por proveedor<br/>autorizar → pagar en Wompi]
    G -->|incidencia| I[NO RECIBIDO → revisión]
    C -->|restaurante| R[RECHAZADO → libera inventario]
    C -->|cliente| X[CANCELADO → libera inventario]
```

### Reglas de negocio principales

| # | Regla | Origen |
|---|---|---|
| RN-01 | El registro público y Google crean **solo clientes**. Restaurantes, domiciliarios y administradores no pueden ingresar con Google. | [C] |
| RN-02 | Una cuenta inactiva no puede iniciar sesión. | [C] |
| RN-03 | Un carrito puede mezclar restaurantes; al confirmar se crea **un pedido y un domicilio por restaurante**. | [C] |
| RN-04 | Todos los pedidos de una compra comparten dirección, modo de entrega y medio de pago; cada pedido conserva su total y estado de pago. | [C] |
| RN-05 | La compra agrupa los pedidos y el cobro único de la pasarela. | [D] decisión 10 |
| RN-06 | Un pedido solo se confirma si: el restaurante está activo, la ciudad de la dirección es la del restaurante, la distancia tiene tarifa, el horario del servicio lo permite, hay domiciliario disponible, el precio no cambió y hay inventario. | [C] |
| RN-07 | El horario se valida por **servicio** (desayuno/almuerzo/cena) y por día, en hora de `America/Bogota`. | [C] + [D] decisión 7 |
| RN-08 | Programado: respeta la anticipación mínima y el máximo de días del restaurante. | [C] |
| RN-09 | El servicio de un producto es un atributo propio, independiente de si es plato o combo. | [D] decisión 2 |
| RN-10 | Al confirmar se descuenta el inventario; al rechazar o cancelar se devuelve **una sola vez**. | [C] |
| RN-11 | Los porcentajes de comisión se **congelan** en el pedido; cambiarlos no altera pedidos anteriores. La comisión de comida es la del restaurante; la del domicilio es la del domiciliario asignado y se recalcula si el admin lo reasigna. | [C] |
| RN-12 | Cada restaurante y domiciliario tiene **su propia comisión**, que el admin puede editar. Al crearlo se copia la comisión por defecto vigente (global, o de su ciudad si existe). Las tarifas por distancia son globales y pueden sustituirse por ciudad. | [C] + [D] pregunta 3 |
| RN-13 | Asignación automática: domiciliario de la misma ciudad, disponible, sin novedad, con menor `distancia + 1,5 × pedidos activos`. | [C] |
| RN-14 | Máquina de estados del pedido y responsables (ver 1.3). | [C] |
| RN-15 | Verificación con dos QR: al pasar a LISTO se genera el QR de recogida que muestra el restaurante; el domiciliario asignado y que ya aceptó lo escanea y el pedido pasa a EN_CAMINO (ya no lo hace el restaurante). Entonces se genera el QR de entrega que ve el cliente; escanearlo marca ENTREGADO. Un QR de otro pedido o de otra etapa se rechaza. | [C] |
| RN-16 | NO_RECIBIDO exige un motivo de una lista cerrada, notifica a cliente, restaurante y superadmins, y no contabiliza finanzas. | [C] |
| RN-17 | Las finanzas (bruto, comisión, neto) se contabilizan al ENTREGAR. | [C] |
| RN-18 | El recaudo se hace **solo por Wompi**: el pedido nace con pago PENDIENTE y pasa a APROBADO cuando se confirma el recaudo (hoy el admin lo corrobora manualmente con la referencia de Wompi; en producción, el webhook). Una referencia de recaudo no se puede usar dos veces. | [C] + [D] decisión 8 |
| RN-19 | La billetera guarda solo tipo, marca, banco, últimos 4 dígitos y alias (más el token de la pasarela). | [C] + [D] |
| RN-28 | Promociones de Corrientazo: descuento porcentual sobre comida o domicilio, con vigencia y activa/pausada. En cada pedido se aplica la de mayor porcentaje **de cada tipo** cuyo descuento quepa completo en la comisión correspondiente. Lo absorbe Corrientazo: el neto del restaurante y del domiciliario no cambia. | [C] |
| RN-29 | Liquidación por pedido y por proveedor: requiere ambos QR verificados, entrega corroborada por el admin, recaudo confirmado, cuenta vinculada y neto positivo. Primero se **autoriza** (se copian cuenta, monto y comisión) y después se **registra** la referencia del pago hecho en Wompi. No se puede autorizar ni registrar dos veces, ni repetir una referencia. | [C] |
| RN-30 | El domiciliario comparte su ubicación GPS solo con pedidos EN_CAMINO con recogida verificada. Se guarda solo la última posición; se borra al entregar o al dejar de compartir, y una posición de más de 15 minutos no se muestra como actual. Solo la ve el cliente del pedido. | [C] |
| RN-31 | El superadministrador crea las cuentas de restaurantes y domiciliarios (con su usuario de acceso). Al crear un restaurante se crean sus tres servicios, inactivos. | [C] |
| RN-20 | Una reseña por pedido entregado: calificación de comida y entrega de 1 a 5, comentario obligatorio y hasta 3 fotos (JPG/PNG/WebP, máximo 8 MB). | [C] |
| RN-21 | El restaurante responde una vez y puede reportar una reseña; el admin la modera. | [C] + [D] decisión 9 |
| RN-22 | Una novedad abierta deja al domiciliario fuera de línea y le impide conectarse; solo hay una abierta a la vez. | [C] |
| RN-23 | El admin puede asignar o retirar domiciliario mientras el pedido no esté EN_CAMINO ni en un estado terminal. | [C] |
| RN-24 | Promoción: precio promocional > 0 y < precio original; fin ≥ inicio; activa o pausada. Si está ligada a un producto, hereda sus datos e inventario y hay máximo una por producto. | [C] |
| RN-25 | Restaurante y domiciliario tienen una cuenta vinculada activa: la referencia del beneficiario en Wompi y una descripción enmascarada ("Banco ••••1234"). Los datos bancarios completos viven en Wompi, no en Corrientazo. | [C] + [D] decisión 5 |
| RN-26 | Un usuario de restaurante administra exactamente un restaurante. | [D] decisión 1 |
| RN-27 | La capacidad por franja se almacena pero no se aplica (podría validarse en el servicio en el futuro). | [D] decisión 6A |

## 1.2 Contextos delimitados (DDD)

```mermaid
flowchart TB
    subgraph Identidad
      U[Usuario] --- UI[Identidad externa]
    end
    subgraph Territorio
      CI[Ciudad]
    end
    subgraph Restaurantes
      R[Restaurante] --- RS[Servicio del restaurante] --- SS[Franja horaria]
    end
    subgraph Catalogo[Catálogo y oferta]
      PR[Producto] --- PI[Ingrediente] --- AL[Alérgeno]
      PM[Promoción]
      OG[Grupo de opciones] --- CO[Opción al gusto]
    end
    subgraph Cliente[Cuenta del cliente]
      AD[Dirección]; SP[Método de pago guardado]; CA[Carrito] --- CI2[Línea de carrito]
    end
    subgraph Pedidos[Pedidos · núcleo]
      CH[Compra] --- O[Pedido] --- OI[Línea de pedido] --- OO[Opción elegida]
      O --- OE[Evento del pedido]
    end
    subgraph Logistica[Logística]
      CC[Empresa de domicilios] --- CU[Domiciliario] --- IN[Novedad]
      DE[Entrega]
    end
    subgraph Pagos[Pagos y finanzas]
      PPM[Medio de pago de plataforma]; OP[Pago del pedido]; PT[Transacción de pasarela]; PA[Cuenta vinculada]
      PO[Liquidación a proveedor]; CR[Regla de comisión]; FT[Tramo de tarifa]; PP[Promoción de Corrientazo]
    end
    subgraph Reputacion[Reputación]
      RV[Reseña] --- RP[Foto]
    end
    subgraph Notificaciones
      N[Notificación]
    end
    O --- DE
    DE --- CU
```

| Contexto | Responsabilidad | Agregados (raíz) |
|---|---|---|
| Identidad y acceso | Autenticación, roles y sesiones | **Usuario** |
| Territorio | Ciudades donde opera la plataforma | **Ciudad** |
| Restaurantes | Perfil, horarios y reglas de programación | **Restaurante** (servicios y franjas) |
| Catálogo y oferta | Lo que se vende | **Producto**, **Promoción**, **Opción al gusto** |
| Cuenta del cliente | Datos del comprador previos a la compra | **Dirección**, **Método de pago guardado**, **Carrito** |
| Pedidos (núcleo) | Compra, pedido, líneas y trazabilidad | **Compra**, **Pedido** |
| Logística | Domiciliarios y ejecución de la entrega | **Domiciliario**, **Entrega** |
| Pagos y finanzas | Recaudo, comisiones, promociones de plataforma, cuentas vinculadas y liquidación a proveedores | **Transacción**, **Pago del pedido**, **Regla de comisión**, **Promoción de Corrientazo**, **Liquidación a proveedor** |
| Reputación | Reseñas y moderación | **Reseña** |
| Notificaciones | Avisos internos por usuario | **Notificación** |

## 1.3 Ciclos de vida

### Pedido [C]

```mermaid
stateDiagram-v2
    [*] --> PENDING : checkout (cliente)
    PENDING --> CONFIRMED : restaurante acepta
    PENDING --> REJECTED : restaurante rechaza
    PENDING --> CANCELLED : cliente cancela
    CONFIRMED --> PREPARING : restaurante
    PREPARING --> READY : restaurante
    READY --> ON_THE_WAY : domiciliario escanea QR de recogida (entrega ACCEPTED)
    ON_THE_WAY --> DELIVERED : domiciliario escanea QR del cliente
    ON_THE_WAY --> NOT_RECEIVED : domiciliario + motivo
    DELIVERED --> [*]
    NOT_RECEIVED --> [*]
    REJECTED --> [*]
    CANCELLED --> [*]
```

### Asignación de la entrega [C]

```mermaid
stateDiagram-v2
    [*] --> ASSIGNED : asignación automática en checkout
    UNASSIGNED --> ASSIGNED : admin asigna
    ASSIGNED --> UNASSIGNED : admin retira
    ASSIGNED --> ASSIGNED : admin reasigna
    ASSIGNED --> ACCEPTED : domiciliario acepta
```

### Pago por concepto [C] + [D]

`PENDING → APPROVED | REJECTED`, y `APPROVED → REFUNDED` cuando hay devolución por pasarela.

### Liquidación a un proveedor [C]

```mermaid
stateDiagram-v2
    [*] --> NO_LISTA : pedido entregado
    NO_LISTA --> LISTA : QR verificados, entrega corroborada, recaudo confirmado, cuenta vinculada
    LISTA --> AUTORIZADA : admin autoriza (copia cuenta, monto y comisión)
    AUTORIZADA --> PAGADA : admin registra referencia del pago en Wompi
    PAGADA --> [*]
```

`NO_LISTA` y `LISTA` no se guardan: se calculan. `AUTORIZADA` y `PAGADA` son una fila de
`provider_payout` sin o con `paid_at`.

## 1.4 Modelo conceptual (entidades y relaciones)

```mermaid
erDiagram
    CIUDAD ||--o{ RESTAURANTE : ubica
    CIUDAD ||--o{ DOMICILIARIO : "opera en"
    CIUDAD ||--o{ DIRECCION : ubica
    CIUDAD |o--o{ REGLA_COMISION : "sustituye (opcional)"
    CIUDAD |o--o{ TRAMO_TARIFA : "sustituye (opcional)"

    USUARIO ||--o{ IDENTIDAD_EXTERNA : vincula
    USUARIO ||--o| RESTAURANTE : "administra (1:1)"
    USUARIO ||--o| DOMICILIARIO : "es"
    USUARIO ||--o{ DIRECCION : registra
    USUARIO ||--o{ METODO_PAGO_GUARDADO : guarda
    USUARIO ||--o| CARRITO : tiene
    USUARIO ||--o{ NOTIFICACION : recibe
    USUARIO ||--o{ COMPRA : realiza

    RESTAURANTE ||--o{ SERVICIO_RESTAURANTE : ofrece
    SERVICIO_RESTAURANTE ||--o{ FRANJA_HORARIA : "por día"
    RESTAURANTE ||--o{ PRODUCTO : vende
    PRODUCTO ||--o{ INGREDIENTE : incluye
    PRODUCTO }o--o{ ALERGENO : contiene
    RESTAURANTE ||--o{ PROMOCION : publica
    PRODUCTO ||--o| PROMOCION : "puede tener"
    GRUPO_OPCIONES ||--o{ OPCION_AL_GUSTO : clasifica
    RESTAURANTE ||--o{ OPCION_AL_GUSTO : ofrece
    RESTAURANTE ||--o{ CUENTA_VINCULADA : "cobra en"
    DOMICILIARIO ||--o{ CUENTA_VINCULADA : "cobra en"

    CARRITO ||--o{ LINEA_CARRITO : contiene
    LINEA_CARRITO }o--o{ OPCION_AL_GUSTO : "elige"

    MEDIO_PAGO_PLATAFORMA ||--o{ COMPRA : "se paga con"
    METODO_PAGO_GUARDADO |o--o{ COMPRA : "usa"
    COMPRA ||--|{ PEDIDO : genera
    COMPRA ||--o{ TRANSACCION_PASARELA : cobra
    RESTAURANTE ||--o{ PEDIDO : atiende
    PEDIDO ||--|{ LINEA_PEDIDO : contiene
    LINEA_PEDIDO ||--o{ OPCION_ELEGIDA : "copia de"
    PEDIDO ||--|{ EVENTO_PEDIDO : registra
    PEDIDO ||--|| ENTREGA : requiere
    PEDIDO ||--|{ PAGO_PEDIDO : "comida y domicilio"
    PEDIDO ||--o| RESENA : recibe
    PROMOCION_CORRIENTAZO |o--o{ PEDIDO : "descuenta (máx. 1 por tipo)"
    PEDIDO ||--o{ LIQUIDACION_PROVEEDOR : "restaurante y domiciliario"
    CUENTA_VINCULADA ||--o{ LIQUIDACION_PROVEEDOR : "recibe"
    RESENA ||--o{ FOTO_RESENA : adjunta

    EMPRESA_DOMICILIOS |o--o{ DOMICILIARIO : agrupa
    DOMICILIARIO |o--o{ ENTREGA : realiza
    DOMICILIARIO ||--o{ NOVEDAD : reporta
```

### Entidades conceptuales

| Entidad | Definición | Origen |
|---|---|---|
| Usuario | Persona con credenciales y **un** rol. | [C] |
| Identidad externa | Vínculo con un proveedor OAuth (Google). | [C] |
| Ciudad | Ciudad donde opera la plataforma. | [D] |
| Restaurante | Cocina que vende en una ciudad, administrada por un usuario, con su propia comisión. | [C] + [D] |
| Servicio del restaurante | Desayuno, almuerzo o cena del restaurante, activable. | [C] |
| Franja horaria | Hora de apertura y cierre de un servicio en un día de la semana. | [C] + [D] |
| Producto | Plato o combo con precio, inventario y servicio. | [C] + [D] |
| Ingrediente / Alérgeno | Composición informativa del producto. | [C] |
| Promoción | Precio especial vigente, ligada o no a un producto. | [C] |
| Grupo de opciones / Opción al gusto | Componentes con precio para armar una comida. | [C] |
| Dirección | Dirección guardada del cliente. | [C] |
| Método de pago guardado | Tarjeta enmascarada o tokenizada. | [C] + [D] |
| Carrito / Línea de carrito | Intención de compra persistente. | [C] |
| Compra (checkout) | Una confirmación del carrito; agrupa pedidos y cobro. | [D] |
| Pedido | Lo que un restaurante debe preparar para un cliente. | [C] |
| Línea de pedido / Opción elegida | Copia inmutable de lo comprado. | [C] |
| Evento del pedido | Trazabilidad inmutable (quién, qué, cuándo). | [C] |
| Entrega | Ejecución logística del pedido: domiciliario, destino, QR de recogida y entrega, corroboración e incidencia. | [C] |
| Empresa de domicilios | Empresa a la que pertenece un domiciliario. | [D] |
| Domiciliario | Perfil operativo del usuario repartidor, con su comisión y su última ubicación GPS compartida. | [C] |
| Novedad | Situación que impide trabajar al domiciliario. | [C] |
| Medio de pago de plataforma | Medios aceptados por la plataforma. | [C] |
| Pago del pedido | Estado de cobro de la comida o del domicilio de un pedido. | [C] |
| Transacción de pasarela | Cobro o reembolso ante la pasarela. | [D] |
| Cuenta vinculada | Beneficiario en Wompi y cuenta enmascarada donde el restaurante o el domiciliario recibe su dinero. | [C] + [D] |
| Liquidación a proveedor | Autorización y pago del neto de un pedido a su restaurante o a su domiciliario. | [C] |
| Promoción de Corrientazo | Descuento sobre comida o domicilio financiado con la comisión de la plataforma. | [C] |
| Regla de comisión / Tramo de tarifa | Comisión por defecto para proveedores nuevos y tarifa por distancia; globales o por ciudad. | [C] + [D] |
| Reseña / Foto | Opinión verificada de un pedido entregado. | [C] |
| Notificación | Aviso interno a un usuario. | [C] |

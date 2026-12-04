# MARINAFISK — Fase 2: Lógica de negocio

Este documento se entrega junto con `FASE_0_reglas_de_negocio_MARINAFISK.md` y `FASE_1_base_de_datos_backend_MARINAFISK.md`, que Claude Code ya ha implementado.

**Instrucción para Claude Code:** antes de escribir nada, revisa el estado real de la Fase 1 (tablas creadas, backend existente, resultado de la verificación de migración) y los dos documentos anteriores. Esta fase construye la lógica de negocio SOBRE la base de datos ya creada — no se cambia el esquema salvo que sea estrictamente necesario, y si hace falta cambiarlo, debe documentarse por qué y volver a verificarse la migración.

---

## Objetivo de esta fase

Trasladar al backend nuevo toda la lógica de negocio que hoy vive dentro del HTML, para que el sistema nuevo calcule exactamente lo mismo que el actual (ni más ni menos), probándolo en paralelo con datos reales sin apagar el programa actual todavía.

Al final de la Fase 2 debe poder demostrarse que, dado el mismo dato de entrada, el sistema nuevo y el HTML actual producen el mismo resultado en: coste real de compra, asignación de partidas, margen, e IVA/recargo aplicado.

---

## 1. Cálculo del 2% de OP (Obras del Puerto) — implementado el 12/09/2026

- Se aplica **solo** a compras de proveedores marcados como subasta/lonja (campo ya creado en Fase 1).
- Fórmula: `baseReal = baseZgz + op2`
- **Debe calcularse siempre en vivo**, consultando el estado actual del proveedor en el momento del cálculo — nunca guardar el 2% como valor fijo/congelado en la compra. (Ver Fase 0, punto 2: esto ya causó un fallo real por congelarse la fórmula.)
- Probar explícitamente: cambiar la condición de "subasta/lonja" de un proveedor y confirmar que las compras futuras reflejan el cambio sin tocar las ya grabadas (una compra existente solo cambia si se edita explícitamente — ver Fase 0 punto 15 — y en ese caso también se recalcula en vivo contra el proveedor vigente en ese momento, nunca con una fórmula vieja).

**Implementado en `backend/src/calculoCompra.js`** (`calcularLineaCompra`), compartido entre `POST /compras` (alta manual) y la importación de Excel, para que no haya dos sitios con la fórmula. `POST /compras` **ya no acepta ningún importe calculado desde el cliente** — solo recibe `kilos`/`precioKg` en crudo por línea, y el servidor consulta el proveedor tal como está en ese momento en la base de datos para decidir si aplica el 2% (`esSubastaOp`). Probado el 12/09/2026: un proveedor marcado como subasta produce `op2Importe = baseZgz * 0.02`; uno no marcado produce `op2Importe = 0`, con la misma línea de entrada.

---

## 2. Número de partida — regla corregida el 20/11/2026 (antes era al revés)

**Regla real actual (ver `RESUMEN_COMPLETO_para_Code_18-11-2026_1..4.md`, recibidos 19-20/11/2026 — sustituyen a lo confirmado el 12/09/2026):** el número de partida lo **teclea Víctor**, tal cual viene de su Excel de compras (columna N PARTIDA) — la app no lo inventa salvo que se deje en blanco. Es la regla contraria a la que se implementó primero (automática por defecto, manual solo como excepción vía `partidaNueva`); el HTML real en producción cambió esto entre septiembre y noviembre de 2026 y el backend nuevo se ha corregido para seguirlo.

**Diseño implementado en `backend/` (corregido el 20/11/2026):**

- `POST /compras` recibe un campo opcional `numeroPartida`. Si se manda (tecleado por Víctor), el servidor lo registra tal cual en la tabla `partidas` (registro canónico de qué números existen, con `fecha`, `proveedor_id` y `es_principal` — ver `02_ESQUEMA_BASE_DATOS_PROPUESTO.md`) y avanza la secuencia automática si hace falta para que nunca lo repita más adelante (`GREATEST`, nunca retrocede). Si se deja vacío, se asigna automáticamente — misma lógica de siempre: reutiliza la partida `es_principal=true` de ese día+proveedor si ya existe, o crea una nueva con el siguiente número de la secuencia (`partidas_numero_partida_seq`).
- **El caso de excepción (necesidad de producción, otra partida distinta el mismo día+proveedor) ya NO necesita ningún flag ni casilla especial**: si Víctor teclea un número distinto al de la partida principal de ese día+proveedor, el índice único parcial (ver más abajo) hace que se registre sola como excepción (`es_principal=false`) — se ha eliminado `partidaNueva`/`partidaElegida` de la API, quedan subsumidos en "teclear el número que se quiera".
- **Un mismo número de partida puede pertenecer a compras de proveedores distintos** (confirmado por los datos reales de Víctor: "hay partidas compartidas por 2 proveedores") — si el número ya existe, se reutiliza tal cual el registro existente sin exigir que coincida proveedor/fecha.
- `GET /compras/partidas-del-dia?fecha=...&proveedorId=...` sigue existiendo, pero ahora es puramente **informativo** (qué números ya se usaron hoy con ese proveedor, para no tener que abrir el Excel) — ya no hace falta para "elegir" nada, Víctor simplemente teclea el número.
- **Concurrencia (el mismo tipo de fallo que ya causó 667 duplicados en pedidos, ver Fase 0 punto 6):** el índice único **parcial** en PostgreSQL (`UNIQUE(fecha, proveedor_id) WHERE es_principal`) sigue garantizando que nunca haya dos partidas principales para el mismo día+proveedor en el caso automático, probado con dos peticiones en paralelo.
- El botón "🔢 Próxima partida" del HTML actual (ajustar el contador para sincronizar con el Excel) tiene su equivalente en `POST /partidas/ajustar-siguiente-numero` — ahora un recurso menos necesario en el día a día, porque teclear un número manual ya avanza la secuencia solo cuando hace falta.
- La importación de Excel (que trae el número de partida ya dado, sin recalcularlo — ver `backend/README.md`) sigue registrando igualmente cada número en esta tabla.

Probado el 20/11/2026 end-to-end contra un backend real: compra sin número (automático), compra con número manual alto (sin chocar con la secuencia), reutilización automática de la principal del día, avance de la secuencia tras un número manual alto para que lo automático no vuelva a repetirlo, y la excepción (número manual distinto al de la principal del día) registrándose sola como `es_principal=false` sin ningún flag.

Ver `backend/src/asignacionPartida.js` para la implementación y `backend/src/routes/compras.js` para cómo se usa al grabar una compra.

---

## 3. IVA y Recargo de Equivalencia (usa la clasificación fiscal creada en Fase 1)

**Corrección (2026-09-05):** el párrafo original de este punto decía que "el IVA es lógica nueva que no existe correctamente en el sistema actual" y citaba el fallo de Fase 0 punto 4 — eso era impreciso. El fallo de Fase 0 punto 4 es solo del lado de **compras** (proveedores). El lado de **ventas** ya funciona en el HTML actual: la función `calcularIvaPedido(base, tipoIva)` calcula correctamente IVA 10% (NORMAL), IVA 10%+1,4% (RECARGO_EQUIVALENCIA) e IVA 0% (INTRACOMUNITARIO) según el tipo fiscal del cliente, y se usa ya en pedidos, PDFs y (desde la versión 2026-09-02-CORREGIDO_4) también en el Excel de listado. El sistema nuevo debe **reproducir ese cálculo tal cual**, no rediseñarlo desde cero.
Lo que sí falta de verdad es el lado de compras:

- **Compras — implementado el 12/09/2026 (`calcularLineaCompra` en `backend/src/calculoCompra.js`):**
  - Proveedor Nacional → IVA 10% (tipo único del pescado, ver Fase 0).
  - Proveedor Intracomunitario → sin IVA, por inversión del sujeto pasivo — **este era el hueco real**: el HTML actual aplica 10% siempre en el cálculo de líneas de compra, sin mirar el tipo de proveedor (ver Fase 0, punto 4). Corregido tanto en `POST /compras` (alta manual) como en la importación de Excel, usando el mismo cálculo compartido — probado el 12/09/2026 con un proveedor de cada tipo fiscal (Nacional → 10%, Intracomunitario → 0%), mismos kilos/precio de entrada.
- **Ventas — implementado el 12/09/2026 (`calcularIvaPedido` en `backend/src/ivaVentas.js`):** puerto directo de `calcularIvaPedido(base, tipoIva)` del HTML, no un rediseño.
  - Cliente Nacional sin Recargo de Equivalencia → IVA 10% normal.
  - Cliente Nacional con Recargo de Equivalencia → IVA 10% + 1,4% de recargo de equivalencia.
  - Cliente Intracomunitario → IVA 0%.
  - `POST /pedidos` y `PUT /pedidos/:id` calculan `baseImponible`/`iva`/`total` **en vivo** a partir de las líneas y del `tipoIva` del cliente consultado en ese momento en la base de datos — no se acepta ya calculado desde el cliente HTTP, por la misma razón que en compras (Fase 0 punto 2): un frontend con la fórmula desactualizada no debe poder grabar un pedido con el IVA equivocado. El total de cada línea (`peso * precio * (1 - descuento/100)`, igual que `calcLineaPed()` del HTML) también se calcula en el servidor. Los datos "foto" del cliente (`clienteNombreSnapshot`, etc.) se toman del cliente tal cual está en ese momento, por el mismo motivo.
  - Probado el 12/09/2026 con un cliente de cada clasificación fiscal (Normal, Recargo de Equivalencia, Intracomunitario): la base, el IVA y el total coinciden exactamente con la fórmula esperada.
- Documentado en el código, con comentarios claros en español, qué regla se aplica y por qué, para que Víctor pueda entenderlo sin ser programador.

---

## 4. Partidas y margen — implementado el 12/09/2026 (backend)

- Reproducir la asignación automática inline: al introducir producto + precio, buscar partida disponible compatible.
- Emparejamiento de partida: coincidencia de prefijo (4+ caracteres) **y** primera palabra de la descripción del catálogo — no usar solo el prefijo (ver Fase 0, punto 3, falsos positivos conocidos como C144/C1444).
- Margen mínimo de referencia: **1,30 €/kg**. Si no se alcanza con ninguna partida disponible, marcar la línea como excepción para revisión manual (no bloquear ni auto-resolver).
- Cierre de partidas: manual, con opción de cierre masivo por fecha; una partida puede cerrarse sin llegar a cero kilos (mermas).
- **Las partidas nunca deben mostrarse en documentos de cliente** — solo en la versión interna con precios.
- El cálculo de margen se hace leyendo la compra tal cual está en ese momento (desde el 22/11/2026 una compra se puede editar — ver Fase 0 punto 15 — así que "la compra original" ya no es fija de por vida, pero sigue siendo la única fuente de verdad: nunca se guarda un coste de margen por separado que luego pueda desincronizarse de la compra).
- **Existencias en texto libre también aquí** (no solo en listas de precio, ver Fase 0 punto 9): el campo de existencias/stock asociado a una partida debe admitir texto ("AGOTADO", "POCAS") además de un número exacto de cajas — mismo motivo, indicar disponibilidad aproximada sin forzar una cifra.

**Backend implementado en `backend/src/margenPartida.js`** — puerto directo del algoritmo ya en uso en el HTML (`sonMismaFamiliaProducto`, `kilosVendidosDePartida`, `obtenerPartidasDisponibles`, `autoAsignarPartidas`/`asignarPartidasDelDia`), no un rediseño:

- `POST /pedidos` y `PUT /pedidos/:id` asignan automáticamente la partida disponible más antigua (FIFO) que llegue al margen mínimo a cada línea que no traiga ya un `partidaNumero` explícito — si el cliente elige una partida a mano, esa elección nunca se recalcula (igual que `_partidaManual` en el HTML). Si ninguna disponible llega al margen, la línea queda con `partidaNumero: null` (excepción pendiente), nunca se fuerza una partida que no cumple.
- `GET /partidas/disponibles?articuloId=&precioVenta=` — partidas disponibles para un artículo (o su familia), con kilos restantes y margen ya calculado, para construir el desplegable de elección manual.
- `POST /pedidos/asignar-partidas-dia` (equivalente al botón "📦 ASIGNAR PARTIDAS DE HOY") — recorre todos los pedidos de una fecha, asigna automáticamente lo que puede y devuelve la lista de excepciones (líneas sin ninguna partida que llegue al margen) con sus opciones, para revisión manual en lote en vez de pedido a pedido.
- `PATCH /pedidos/lineas/:id/partida` — aplica a mano la partida elegida para una línea que quedó como excepción.
- Los kilos vendidos de una partida suman tanto líneas de `pedidos` como de `traspasos` (un traspaso a Zaragoza también consume kilos de la partida) — esto exigió corregir un desajuste real en el esquema: `TraspasoLinea` tenía un campo `partidaId` sin relación definida (residuo inconsistente con `PedidoLinea.partidaNumero`); se ha renombrado a `partidaNumero` (mismo significado: número de partida, no una FK) para que ambas tablas se puedan sumar igual.
- Una partida cerrada manualmente (`Partida.cerradaManual`) deja de ofrecerse como disponible aunque le queden kilos en bruto — probado el 12/09/2026.
- Probado end-to-end el 12/09/2026: emparejamiento por familia (código genérico ↔ código con talla, y el caso de falso positivo con prefijo parecido pero primera palabra distinta, que correctamente NO empareja), reducción de kilos disponibles tras una venta, asignación automática cuando el margen se cumple, línea que queda como excepción cuando no se cumple, aplicación manual de la excepción, y cierre manual de partida.

**Actualización 20/11/2026 — estado real en producción:** según `RESUMEN_COMPLETO_para_Code_18-11-2026_1..4.md`, Víctor ha tenido esta misma funcionalidad (asignación automática de partida a líneas de venta) **desactivada en el HTML real** desde el 18/11, primero por lentitud a gran escala (10+ segundos con sus datos reales: 1298 compras, 3000+ albaranes — resuelto allí con una caché en memoria) y después, al reactivarla con la caché, **la volvió a desactivar él mismo, no solo por rendimiento**. Además el algoritmo real cambió: ahora agrupa por número de partida (una partida puede tener kilos repartidos entre varias compras distintas con el mismo número, hay que sumarlos) y prioriza partidas que cubran el peso completo de la línea antes que el margen.

**Corregido el 22/11/2026, dos de los tres huecos señalados arriba (no una diferencia de política, bugs reales):**

- `obtenerPartidasDisponibles` ahora **agrupa por número de partida de verdad**: suma los kilos de TODAS las compras no anuladas que comparten ese número (antes, con un `Set` de deduplicado, solo contaba la primera compra encontrada y silenciosamente ignoraba el resto) y calcula el coste como media ponderada por kilos entre todas ellas. Probado con dos compras reales con el mismo número de partida (555555) de proveedores distintos, 10kg a 4€/kg y 20kg a 6€/kg → correctamente 30kg disponibles a coste medio 5,333…€/kg.
- `obtenerPartidasDisponibles` ahora **excluye las compras anuladas** (`anulada: false` en la consulta) — antes los kilos de una compra anulada seguían contando como vendibles. Probado anulando una de las dos compras del caso anterior → los kilos disponibles de esa partida bajan exactamente de 30 a 20 (solo la compra activa).
- `autoAsignarPartidasLineas` (en `pedidos.js`) ahora implementa **"reservas"** (equivalente a `reservasLineasPed`/`reservasDia` del HTML real): cuando dos o más líneas del MISMO pedido todavía sin grabar piden el mismo producto, cada línea que recibe una partida automáticamente "reserva" sus kilos en un `Map` en memoria antes de calcular la siguiente línea, para que la segunda nunca vea la disponibilidad sin reducir de la primera. Probado: una partida con exactamente 15kg disponibles asignada a una primera línea de 15kg deja 0kg para una segunda línea del mismo pedido, que correctamente se queda sin partida (excepción manual) en vez de reutilizar por error la misma partida ya agotada. `POST /pedidos/asignar-partidas-dia` (el lote por día) no necesitaba este mismo arreglo porque graba cada asignación en la base de datos antes de procesar la siguiente línea — ya era libre de esta condición de carrera.
- `importarCompras.js` (dedupe de reimportación de Excel) también excluía solo parcialmente las compras anuladas de sus búsquedas de coincidencia; corregido añadiendo `anulada: false` a las dos consultas (la de clave exacta y el fallback) — una compra anulada ya no puede "resucitarse" por error con un reimport, siempre se crea una compra nueva si no hay ninguna coincidencia activa. Probado: Excel con los mismos datos de una compra ya anulada → crea una compra nueva, la anulada queda intacta.

**Reescrito el 24/11/2026 — elección manual al precio + reparto entre varias partidas** (ver `RESUMEN_COMPLETO_para_Code_18-11-2026_7/8.md`): confirmado que Víctor sigue sin usar la asignación automática y silenciosa en producción — desde el 21/11 elige la partida a mano en un desplegable que se abre al teclear el precio de venta, y desde el 24/11 puede repartir una línea entre varias partidas si ninguna cubre el peso entero. Implementado tal cual:

- **Esquema** (`PedidoLineaPartida`/`TraspasoLineaPartida` en schema.prisma, migración `20261124201851_reparto_partidas_multiples`): una línea con una sola partida sigue sin crear ninguna fila aquí (`PedidoLinea.partidaNumero` basta, igual que siempre) — esta tabla solo se usa cuando de verdad hace falta repartir entre dos o más. Los kilos de la ÚLTIMA fila del reparto (por `orden`) nunca se confían tal cual: se recalculan siempre como "lo que falte hasta el peso de la línea" (`repartoPartidas()` en `margenPartida.js`, puerto directo de la misma función del HTML real), para que un cambio de peso no deje un reparto obsoleto.
- `obtenerPartidasDisponibles`/`kilosVendidosDePartida` ya tienen en cuenta el reparto: una línea repartida solo descuenta de cada partida los kilos que de verdad le tocan a ella, no el peso completo de la línea.
- `elegirPartidaParaVenta` ahora acepta `pesoNecesario` y prefiere, entre las que llegan al margen, la más antigua que CUBRA el peso completo (puerto de `elegirPartidaAuto()`); si ninguna lo cubre, la de más kilos libres (motivo `PARCIAL`) — esto es la red de seguridad automática que sigue existiendo para `/pedidos/asignar-partidas-dia` y para una línea que se grabe sin ninguna partida elegida a mano.
- **Frontend** (`public/pedidos.js`, `abrirPopupPartida`/`iniciarEleccionPartida`): al teclear Intro/Tab en €/Kg se abre un desplegable con todas las partidas disponibles de ese producto (fecha, proveedor, coste, kg libres — ya descontando lo reservado por otras líneas del mismo pedido sin grabar, `kilosReservadosPorOtrasLineas` — y margen ✅/⚠️), marcada por defecto la más antigua que cubre el peso entero y llega al margen. **Desde el 26/11/2026 (ver más abajo), Intro/clic normal asigna TODO el peso que falta a la elegida, aunque no le quede esa cantidad libre** — repartir entre varias partidas ("FALTAN X kg") ya no es automático, hay que pedirlo con Mayús+Intro/Mayús+clic. Una fila "— sin partida —" (en el primer paso) fuerza explícitamente que no se autoasigne nada (se manda `partidaNumero: null` de verdad, distinto de no elegir nada).
- Probado end-to-end con Playwright el 24/11/2026: elección simple (una sola partida, sin cascada), reparto entre dos partidas con el segundo desplegable mostrando el kilaje correcto y excluyendo la ya usada, "sin partida" explícito confirmando que el servidor no autoasigna, y los kilos disponibles bajando exactamente lo que corresponde a cada partida del reparto tras grabar.
- **Fallo real encontrado y corregido durante las pruebas:** el `keydown` del desplegable no detenía su propagación — el mismo Intro que elegía una fila llegaba también al campo €/Kg de debajo (que no pierde el foco, el desplegable no es modal) y relanzaba todo el flujo, borrando lo recién elegido. Corregido con `stopPropagation()`.
- **Partidas agotadas elegibles — añadido el 25/11/2026** (HTML real, "MERMA DEL CONGRIO EN LISTADO DE PARTIDAS"): `obtenerPartidasDisponibles` acepta ahora un tercer parámetro `incluirAgotadas` — por defecto `false` (la autoasignación silenciosa y `costeRealActual` nunca deben elegir solas una partida sin kilos), pero el popup manual (`GET /partidas/disponibles?incluirAgotadas=true`) lo pide siempre: además de las partidas con kilos libres, también lista las agotadas (`agotada:true`, incluso con `kilosDisponibles` negativo si ya se vendió de más), al final y ordenadas de la más reciente a la más antigua, en gris/cursiva, con una nota explicativa. Se pueden elegir igual — la elaboración puede dar más kilos que la compra — y al elegirla se le asigna directamente todo lo que falte de la línea, sin más cascada. El mismo cambio en Pedidos y Traspasos (comparten el mecanismo).
- Esto ya quedaba anticipado en el "Kilos por partida" (VENDIDO DE MÁS) pero hasta ahora no era posible *elegir a mano* una partida agotada desde el desplegable — solo podía pasar si la autoasignación fallaba o por un reparto mal calculado.
- **"ELEGIR PARTIDA AUNQUE SE PASE DE KILOS" + partidas cerradas visibles — añadido el 26/11/2026** (HTML real): cambio de comportamiento importante en el desplegable manual — antes, si la partida elegida no cubría el peso entero de la línea, se encadenaba SIEMPRE un segundo paso "FALTAN X kg" pidiendo otra partida. Ahora, **Intro/clic normal asigna directamente TODO lo que falta a la partida elegida, aunque se pase de los kilos que le quedan** (se avisa con un aviso flotante no bloqueante, ej. "quedaban 5,00 kg y llevas 30,00 kg → 25,00 kg de más" — `avisoFlotante` en `public/api.js`), sin pedir ninguna partida más. Repartir de verdad entre varias partidas sigue existiendo pero es ahora una acción a propósito: **Mayús+Intro/Mayús+clic** — solo si la elegida no cubre el peso Y no está agotada, se lleva lo que tenga y abre el paso "FALTAN X kg" para el resto, igual que el comportamiento de ayer.
  - `obtenerPartidasDisponibles` renombra su tercer parámetro a `incluirTodas` (antes `incluirAgotadas`) porque ahora también gobierna las **partidas cerradas a mano**: con `incluirTodas=true` (el popup), también se listan (`cerrada:true`), al final de todas (después de las agotadas), en gris/cursiva con 🔒 junto al número — se **muestran pero nunca se pueden elegir** (un clic o Intro sobre ellas solo lanza el mismo aviso flotante y el desplegable sigue abierto para elegir otra cosa). Sin `incluirTodas`, se excluyen exactamente igual que antes.
  - **Corregido de paso un matiz que arrastrábamos desde el 24/11/2026 (Task 1), al tocar este mismo código**: en un paso "FALTAN X kg", la fila vacía dice "— dejar el resto en la última —" (no "— sin partida —") y su significado es distinto — deja de pedir más partidas pero **conserva** el reparto parcial ya hecho en los pasos anteriores; antes, nuestra implementación trataba esa fila igual en cualquier paso y vaciaba por error todo el reparto. Solo en el PRIMER paso "— sin partida —" fuerza de verdad `partidaNumero: null`.
  - El botón **"🔒 PARTIDAS CERRADAS"** del HTML real (ver/reabrir partidas cerradas a mano) pertenece a la pantalla de Partidas, que sigue sin construir — no se ha portado todavía (ver `03_FRONTEND_MARINAFISK.md`, Pendiente).
- **"2, 3 o más partidas" — reemplaza el atajo Mayús+Intro por un paso explícito, 04/12/2026** (HTML real): el comportamiento del 26/11 (Intro normal = todo a la partida elegida; Mayús+Intro = repartir) se refina — ahora, al elegir con Intro/clic normal una partida que NO cubre el peso entero (y no está agotada), el popup muestra un **paso intermedio con dos opciones explícitas** en vez de asumir nada: "1 · Completar con otra partida" (reparte lo que tenga y encadena "FALTAN X kg", igual que antes) o "2 · Todo en esta partida" (asigna el resto entero, con aviso de los kg de más) — con los kilos exactos de cada opción ya calculados en pantalla, navegable con ↑↓/Intro o las teclas 1/2 directas, y Esc vuelve a la lista de partidas (no cierra el desplegable entero). **Mayús+Intro/Mayús+clic sigue funcionando como atajo directo a la opción 1**, sin pasar por el paso intermedio — útil para Víctor cuando ya sabe que quiere repartir. Implementado en `mostrarPasoPopupPartida` (`pedidos.js`/`traspasos.js`): la función `elegir(idx, dividir)` ahora acepta `dividir` en tres estados (`undefined`/`null` = preguntar si es necesario, `true`/`false` = ya decidido, viene del paso intermedio o de Mayús) en vez de un booleano simple.
- **"Se ven TODAS las partidas sin recortar", 04/12/2026**: la celda de partida (ver Fase 0/3) dejó de recortar con ellipsis a 130px — con un reparto entre 3 o más partidas, la columna ahora crece para mostrar el texto corto completo ("5900+56901+123456"); el texto detallado con los kilos de cada una sigue en el tooltip.

**Pendiente todavía:** la caché en memoria para rendimiento a gran escala (no urgente sin los volúmenes reales de Víctor todavía). El mismo popup ya está construido también en Traspasos desde el 24/11/2026 (ver `03_FRONTEND_MARINAFISK.md` punto 4).
**Hallazgos nuevos del 04/12/2026, pertenecen a pantallas que no se han construido todavía (no portados, solo constancia):**
- **"Buscar artículos"** (dentro de Historial de Pedidos, pantalla sin construir): columna "Coste aprox." por línea vendida (coste medio de la partida, o de las compras del producto en esas fechas si no lleva partida, incluyendo el 2% de OP) y un modo "SOLO TOTAL POR ARTÍCULO" que agrupa en una sola fila por artículo los kg de ventas + Zaragoza (traspasos) + cámara (existencias) sumados, con margen aproximado.
- **"Dos Portes"** (dentro de Listas de precio, pantalla sin construir): una tercera variante de lista de precios (además de Mayorista/Pescadería), igual que las otras pero con +1,00 € automático en cada producto. Y los productos marcados **"📌 Fijo"** salen ya escritos todos los días en cualquiera de las listas manuales, hasta que se desmarquen.

---

## 5. Listas de precios (Pescaderías / Mayoristas) — backend implementado el 13/09/2026

- Confirmar que la lógica de independencia entre listas (cada una autónoma, copia de arranque opcional desde la otra si está vacía) se traslada igual que en el HTML actual (ver Fase 0, punto 5).
- Modo automático (relleno desde compras del día) y modo manual (entrada libre), igual que hoy.
- La versión interna (con coste, margen real, existencias en cajas) debe seguir estando claramente separada de la versión de cliente, y nunca mezclarse.
- **Aviso de venta por debajo de coste — versión robusta (petición de Víctor, `CORRECCIONES_02-09-2026_para_Code.md` punto 4; ver Fase 0 punto 11.3):** el HTML actual compara el precio tecleado contra un campo de "coste" **también tecleado a mano** en esa misma pantalla — puede estar mal o desactualizado. El sistema nuevo, en cambio, **conoce el coste real de la partida asignada** en todo momento (viene de la compra en la base de datos tal cual está ahora mismo). El aviso de margen negativo debe compararse contra ese coste real siempre que la línea tenga una partida asignada, no contra una cifra escrita a mano — más fiable que el HTML, no solo igual. Mismo tipo de aviso ya decidido (visual en rojo + confirmación explícita antes de generar la imagen), ver Fase 0 punto 9.

**Backend implementado en `backend/src/routes/listasPrecio.js`:**

- `GET /listas-precio/auto?fecha=` — modo automático, puerto directo de `construirListaPreciosHoy()` del HTML: coste medio ponderado por kilos de las compras de esa fecha por artículo, más el margen fijo de referencia de esta pantalla en concreto (1,70 €/kg — distinto del margen mínimo de 1,30 €/kg de la asignación de partida a ventas, punto 4).
- `GET /listas-precio/plantilla?tipo=&fecha=` — puerto de `cargarListaManual()`: si la lista propia (tipo+fecha) ya tiene líneas, las devuelve; si está vacía, copia como punto de partida las líneas de la OTRA lista de esa misma fecha si existen — cada lista sigue siendo independiente una vez guardada (Fase 0 punto 5), esto solo sugiere con qué empezar.
- `GET /listas-precio/coste-referencia?articuloId=` — el aviso de margen negativo ya puede compararse contra un coste real (media ponderada de las partidas disponibles de ese artículo, `costeRealActual()` en `margenPartida.js`), no contra una cifra tecleada a mano.
- **Corrección de esquema (13/09/2026, desajuste real):** `ListaPrecioLinea.articuloId` era obligatorio, pero el modo manual del HTML permite escribir un producto en texto libre sin ningún vínculo al catálogo (`agregarFilaManualPrecio`, sin selector). Se ha hecho `articuloId` opcional y se ha añadido `descripcionLibre` para ese caso (con un `CHECK` en la base de datos que exige uno de los dos), y se han añadido los campos que faltaban para la "versión interna": `coste` y `existencias` (texto libre, igual que en partidas — ver punto 4).
- Probado el 13/09/2026: modo automático con coste medio real de una compra existente, plantilla copiada de una lista a otra, línea con `descripcionLibre` sin artículo de catálogo, y el rechazo limpio de una línea sin ninguno de los dos.

---

## 6. Listados de gestión: separar siempre venta real de movimiento interno — implementado el 13/09/2026

**Añadido a partir de `CORRECCIONES_02-09-2026_para_Code.md` punto 3 (Víctor), generalizando lo ya corregido en el HTML actual para el buscador "Buscar Artículos" (ver Fase 0 punto 9):**

- Los traspasos internos a Zaragoza **no son ventas** (no hay cliente, no hay cobro) — un traspaso y un pedido son conceptualmente distintos, aunque ambos muevan kilos de pescado.
- Regla para **cualquier** listado o informe de esta fase que trate kilos/artículos/importes (no solo el buscador de artículos ya corregido en el HTML): por defecto, mostrar y sumar solo ventas reales. Ofrecer, como opción explícita (nunca activada por defecto), incluir también los traspasos — y si se incluyen, deben verse claramente diferenciados en la lista (nunca mezclados en la misma fila/categoría que una venta) y con un total aparte: un total económico (solo ventas) y un total de kilos "estadístico" que sume ventas + traspasos.
- Esto aplica a cualquier listado de gestión que se construya en esta fase o más adelante (por ejemplo, listados por cliente/artículo/fecha, exports para contabilidad, etc.) — no es una regla de una sola pantalla.

**Backend implementado como una función compartida** (`backend/src/listadoGestion.js`, `construirListadoGestion()`), pensada precisamente para que cualquier listado nuevo la reutilice en vez de reimplementar la regla cada vez, expuesta en `GET /listados/gestion?desde=&hasta=&incluirTraspasos=&clienteId=&articuloId=`:

- Sin `incluirTraspasos=true`: solo devuelve filas `tipo: "VENTA"` (de `pedidos`), con `totalEconomico` y `totalKilosVentas` — `totalKilosConTraspasos` coincide con `totalKilosVentas` en este caso.
- Con `incluirTraspasos=true`: añade también filas `tipo: "TRASPASO"` (de `traspasos`), siempre con `importe: null` (un traspaso no tiene importe económico real, ver Fase 0) y nunca mezcladas con las de `tipo: "VENTA"` en el mismo cómputo económico. `totalEconomico` sigue siendo solo de las ventas; `totalKilosConTraspasos` suma ambos tipos.
- Probado el 13/09/2026: listado por defecto sin traspasos, y con `incluirTraspasos=true` mostrando ambos tipos claramente diferenciados y con los totales separados correctamente (`totalEconomico` sin cambios, `totalKilosConTraspasos` = `totalKilosVentas` + kilos del traspaso).

---

## 7. Requisito transversal de agilidad (recordatorio, ya introducido en Fase 1)

Sigue aplicando aquí: cada flujo de esta fase (registrar compra, asignar partida, generar lista de precios) debe probarse comparando el número de pasos/tiempo frente al Excel `GESTION_CORRECTA` actual. Si algún flujo nuevo resulta más lento o más tedioso que el Excel o que el HTML actual, se considera un defecto de esta fase, no un detalle menor.

---

## 8. Verificación de esta fase

No pasar a la Fase 3 hasta que:

- [ ] Se ha tomado un conjunto de datos reales (un día completo de compras y ventas, por ejemplo) y se ha comparado el resultado del sistema nuevo contra el HTML actual: mismo coste real, mismas partidas asignadas, mismo margen.
- [x] El 2% de OP se calcula siempre en vivo desde el proveedor actual, nunca congelado — implementado y probado el 12/09/2026 (ver punto 1).
- [x] El tratamiento de IVA/Recargo de Equivalencia está implementado y documentado para las clasificaciones fiscales de proveedores (Nacional/Intracomunitario) y de clientes (Normal/Recargo de Equivalencia/Intracomunitario) — implementado y probado el 12/09/2026 tanto en compras como en ventas (ver punto 3). No han surgido dudas normativas que señalar a Víctor: se ha reproducido tal cual el cálculo que ya funcionaba en el HTML para ventas, y corregido el hueco conocido en compras.
- [x] El caso conocido de falsos positivos en emparejamiento de partidas (ej. C144 vs C1444) se ha probado explícitamente y no reaparece — probado el 12/09/2026 con un caso equivalente (prefijo compartido, primera palabra distinta) en el backend nuevo.
- [ ] Las partidas no aparecen en ningún documento de cliente generado por el sistema nuevo — pendiente de frontend (esta fase, en el backend, ya distingue claramente partida interna de lo que se manda a cliente, pero no hay todavía ningún documento de cliente generado por el sistema nuevo que verificar).
- [x] El aviso de margen negativo compara contra el coste real, no contra un coste tecleado a mano (ver punto 5) — backend implementado y probado el 13/09/2026 (`GET /listas-precio/coste-referencia`, media ponderada de partidas disponibles); falta solo conectarlo a una pantalla cuando exista el frontend.
- [x] Todo listado de gestión de esta fase separa ventas reales de traspasos por defecto, con la opción de incluirlos aparte y diferenciados — implementado y probado el 13/09/2026 (ver punto 6, `GET /listados/gestion`).
- [ ] Comparación de agilidad frente al Excel realizada y documentada (ver punto 7).
- [x] Asignación automática del número de partida implementada y probada, incluyendo la excepción manual y la concurrencia entre puestos (ver punto 2).
- [x] Asignación automática de partida a líneas de venta según margen mínimo (1,30 €/kg), con FIFO por antigüedad y excepción manual cuando ninguna partida llega al margen, implementada y probada en el backend (ver punto 4). Falta la comparación frontend contra un día real completo (primer punto de esta lista).
- [x] Listas de precio: independencia entre listas, modo automático (coste medio real + margen fijo) y plantilla de arranque desde la otra lista, implementados y probados en el backend el 13/09/2026 (ver punto 5).
- [ ] El HTML/programa actual sigue intacto y en uso normal, en paralelo.
- [ ] Víctor ha revisado y entendido, en términos sencillos, qué se ha construido y qué puntos quedaron pendientes de confirmación normativa (IVA).

---

*Preparado como continuación de FASE_0_reglas_de_negocio_MARINAFISK.md y FASE_1_base_de_datos_backend_MARINAFISK.md, para el desarrollo del sistema nuevo de MARINAFISK con Claude Code.*

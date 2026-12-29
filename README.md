# MAT · Digital Twin de bodegas cross-dock

**MAT** (MailAmericas Twin) es el gemelo digital de las bodegas de MailAmericas.

Herramienta para **dimensionar y simular bodegas cross-dock** por proyecto: diseño de bodegas nuevas, cambios de proceso, aumentos de volumen y cambios de layout. Simula una **semana completa** con eventos discretos y muestra el plano animado, la utilización del personal por turno y los tiempos WI-2 → RC-0.

Funciona **100 % local y sin conexión**: es un único archivo HTML que se abre en Chrome. No necesita servidor ni instalación.

## Cómo usarlo

1. Descargá [`releases/digital-twin-bodegas.html`](releases/digital-twin-bodegas.html). En GitHub: botón **Download raw file**.
2. Guardalo en tu carpeta de **Google Drive para escritorio**, por ejemplo `Mi unidad/Digital Twin/`.
3. Abrilo con doble clic en **Chrome**.
4. Al abrir, elegí en el **selector de bodegas** una bodega de un país (con su bandera), un modelo predefinido o una bodega en blanco (después, **Nuevo** en el menú de la izquierda vuelve al selector). configurá la bodega en **Configuración** (9 secciones), dibujá la disposición con **✎ Editar plano** y mirá **Plano y simulación** y **Resultados**. En el plano, tocá una zona para ver y editar sus parámetros.
5. **Guardar** (Ctrl+S) crea un archivo `.dtwin` donde elijas. Si lo guardás en la carpeta de Drive, se sincroniza solo. **Abrir** lo recupera.

Cada cambio se vuelve a simular al instante y se puede deshacer (↶ o Ctrl+Z, hasta 20 cambios). El idioma (ES/EN) se cambia abajo a la izquierda. Pensado para escritorio (ancho mínimo 1280 px).

## Qué modela

| Área | Detalle |
|---|---|
| Programa semanal de camiones de entrada | Días, hora, paquetes, mezcla de **cajas / ULD / sueltos**, paquetes por caja y por ULD, variación de volumen y de hora, y **% de las semanas** en que llega (con menos de 100, cada semana simulada se sortea si viene: así entran los arribos que no llegan todas las semanas). Incluye generador rápido y vista semanal con el total esperado; los ocasionales se ven punteados |
| WI-2 | Cajas y ULD: al bajarse, para todos sus paquetes. Sueltos: al terminar la descarga del camión |
| Turnos | Cantidad libre de turnos, días, horario (puede cruzar la medianoche), pausas, productividad %, costo hora, dotación por proceso |
| Horas extra | Cada turno puede quedarse después de hora, hasta las horas extra que le cargues, mientras haya trabajo. Con 0 horas extra el trabajo queda pendiente para el turno o día siguiente |
| Perfil de paquete | Peso y medidas medios con variación, por bodega o por grupo de sorting |
| Capacidades | Canastos y contenedores se llenan por cantidad y volumen; los camiones de salida, por volumen y peso. Estaciones de Scan 1, Scan 2 y sorting de rutas |
| Puertas y autoelevadores | Opcional (0 = sin límite, como antes). Puertas compartidas por la entrada y la salida, por prioridad de corte: el camión de entrada (hasta N paquetes por camión) ocupa una mientras se descarga y el de salida atraca sus últimos minutos antes del corte. Con autoelevadores y cajas por pallet, las cajas llegan en pallets que el autoelevador baja al stage in y lleva a la desconsolidación (desarmarlo suma un 10 % a abrir sus cajas). Resultado: ocupación, esperas y camiones de salida tarde. En el plano 2D y 3D, cada puerta (P1, P2…, en orden a lo largo de la pared) muestra el camión que está en ella: el de entrada en azul con los bultos que le faltan bajar, el de salida con lo que lleva cargado, o «libre»; al lado, cuántos esperan en la playa. Los autoelevadores (A1, A2…) van y vienen entre la puerta y el stage in, y entre el stage in y la desconsolidación, con el pallet a la ida; libres, quedan estacionados en el stage in, que muestra los pallets bajados |
| Procesos | Descarga → desconsolidación → sorting (Scan 1) → cierre de canastos por camión → reverificación (Scan 2) y contenedores → Stage out → carga en camiones de salida (RC-0) / Branch → rutas → carteros |
| Sorting de entrada | Uno por bodega: **manual con PDA**, **Pick to Light** o **sorter automático** (puntos de inducción, capacidad de la máquina, bocas, límites de peso y medidas, no leídos). Los paquetes que no entran en el sorter y las bocas compartidas se clasifican a mano. Las bocas se asignan solas: una por servicio y las que sobran, según el volumen esperado; si hay más servicios que bocas, se reparten en ronda y comparten las primeras (por ahora no se editan). En el plano, la inducción va en la punta de la cinta más cercana a la desconsolidación (de ahí llega la carga) y la boca 1 queda a su lado; no cambia la simulación. El sorting de rutas y la reverificación son siempre manuales con PDA |
| Hospital | % de excepciones en Scan 1 (más los no leídos del sorter). Un % se reetiqueta y vuelve a sorting; el resto va a destrucción |
| Personal multiskill | Cada persona arranca en su puesto. Cuando se queda sin trabajo espera un tiempo (10 min por defecto) por si vuelve a haber trabajo en su puesto; si no, pasa al siguiente proceso con trabajo pendiente (la carga va primero si hay un camión esperando). Vuelve a su puesto cuando tiene trabajo, sin esperar. Cada cambio cuesta unos minutos (configurable) |
| CPT | Por grupo de sorting (y global de la bodega): la salida del camión (Stage out) o el retiro del cartero de cada ruta (Branch). El CPT de un paquete es el primero que queda al menos el *tiempo esperado de procesamiento* después de su WI-2. En Branch sin reverificación, el RC-0 ocurre cuando se llena el canasto. Los paquetes que quedan sin terminar cuentan fuera de CPT y entran al P90 con lo que esperaron hasta el final de la simulación (si no, el CPT y el P90 mejorarían cuanto menos se procesa) |
| Carteros | Ventanas de retiro configurables (por defecto, mañana y tarde) |
| Discrepancias | Faltantes de aduana (WI-2 sin WI-3: se reportan solos, no cuentan para volumen ni CPT), errores de sorting (se corrigen en el momento en AV-1 o LM-1) y faltantes de cartero en LM-1 (se buscan; si aparecen salen de inmediato, si no son siniestros de bodega) |
| Costos (USD) | Mano de obra por horas pagadas y costo hora de cada turno, horas extra con multiplicador, costos fijos mensuales por categoría (alquiler, servicios, seguridad, limpieza, equipos, sistemas, seguros, supervisión) prorrateados a la semana, insumos. **Costo por paquete entrante**. Costos fijos de catálogo por tamaño: pequeña (sorting manual, 8.300 USD/mes), mediana (Pick to Light, 18.350 USD/mes) y grande (sorter, 43.250 USD/mes) |
| Corridas múltiples | 20 corridas con distintas semillas por defecto; cada KPI con media ± margen al 95 %. Se reparten entre los núcleos de la computadora (Web Workers), sin trabar la pantalla |
| Optimización de dotación | En **Escenarios**: busca cuántas personas poner en cada proceso y turno, y cuántas horas dura cada turno (mínimo 6 h), para el menor costo de mano de obra con CPT global ≥ 95 %, P90 WI-2 → RC-0 menor a 24 h y nada pendiente al cierre de la semana. Puede cerrar un turno si no hace falta y elige horas extra solo si salen más baratas que otra persona. Prueba cada dotación con 5 corridas (las mismas semillas para todas) y confirma el resultado con 20; informa en cuántas cumple. Si una meta no se alcanza ni con más gente (por el horario de los camiones), lo avisa y exige no empeorarla. El resultado se guarda como escenario nuevo. Usa los tiempos estándar cargados: hasta la calibración, son de catálogo |
| Barrido de volumen | Con la dotación actual simula del 80 % al 200 % del volumen y marca hasta dónde se cumplen el CPT, el P90 y el cierre sin pendientes, con el costo por paquete de cada nivel. Tres gráficos chicos (CPT a tiempo, P90 y costo por paquete por volumen) muestran la meta como línea punteada y en rojo con ✗ los volúmenes que no la cumplen; la tabla tiene el detalle |
| Escenarios | Cada proyecto trae 3 escenarios (base, +20 % volumen y otro tipo de sorting). Se editan, duplican y comparan lado a lado |
| Reporte | Pestaña **Reporte**: A4 vertical con portada y 8 secciones a elección (resumen ejecutivo, escenarios, costos, CPT por grupo, plano, retornos, supuestos). La conclusión del resumen se arma sola con los resultados y se puede editar. Se exporta con la impresión de Chrome ("Guardar como PDF"). Resultados también se exportan a CSV |
| Layout y plano | **✎ Editar plano** en la pestaña del plano: cada proceso, cada grupo de canastos, cada carril de Stage out, cada puerta de carga, Branch y la salida de carteros es una zona en metros que se arrastra y se redimensiona. El plano real se carga de fondo como **PDF** (se elige la página), **imagen** (PNG/JPG) o **CAD en DXF** (con sus medidas); la escala se fija marcando dos puntos de una medida conocida. El plano de fondo se ve solo en el editor, para ubicar las zonas: el plano de la simulación, el 3D y el reporte muestran solo lo dibujado. Con sorter, el 2D también dibuja el túnel de lectura y las 2 bocas de rechazo; si la desconsolidación está lejos del sorter, la cinta de alimentación con sus curvas, los puestos de volcado, la plataforma, el singulador y el separador de pilas, en el mismo lugar que el 3D (al pasar el mouse se ve el nombre de cada uno). Como en el 3D, los grupos que comparten puerta comparten camión: el camión muestra el grupo que está cargando (si no, el último que salió o el próximo en llegar) y cuántos grupos más usan esa puerta; al pasar el mouse se ven todos. El distintivo de personal baja a la esquina de abajo de la zona cuando no entra al lado del título. El DWG se exporta antes como DXF o PDF. Cada escenario tiene su propia disposición; el plano de fondo es del proyecto |
| Traslados | Distancia en ángulo recto entre los bordes más cercanos de cada zona (las zonas que se tocan se pasan la carga sin viaje; el recorrido dentro de una zona ya está en los tiempos estándar). Cada viaje suma ida y vuelta a la velocidad del medio (a pie 1,2 m/s, carro 1,0 m/s, transpaleta 0,8 m/s) más 30 s para tomar y dejar la carga. Sorting manual y Pick to Light: a pie hasta los canastos; sorter: la cinta lleva los paquetes. ULD: siempre en transpaleta. Cambio de puesto: 2 min más la caminata entre zonas. Resultado: km recorridos, horas de traslado y su parte del costo |
| Retornos | El cartero devuelve un % de lo que se llevó (2 % por defecto) en su próximo retiro: el DV-1 se hace antes del control de ruta y los paquetes quedan en la estantería de retiro (LM-4). Los clientes retiran un % (25 %) dentro de los días máximos (14 corridos desde DV-1); llegan durante el turno mañana y los atiende quien está en despacho de carteros o alguien ocioso. Lo que vence pasa a RT-1. Las sucursales devuelven un % (2 %) en uno de cada dos camiones, directo a RT-1. Lo destruido en el hospital va a la caja de destrucción. RT-1 clasifica en cajas de destrucción o retorno (50/50) y el camión RT-2 pasa una vez por semana o al juntar N cajas. RT-1 y RT-2 son de baja prioridad: los hace quien está ocioso y no generan horas extra. La estantería se calcula en régimen estable (las semanas anteriores iguales a la simulada). Resultado: estantería promedio y máxima, días en estantería, retirados, vencidos, cajas, viajes RT-2 y costo por paquete retornado |
| Selector de bodegas | Al abrir MAT y con **Nuevo**: bodegas de un país (Argentina, Colombia, Costa Rica, El Salvador, Jamaica, Perú y República Dominicana, con buscador y bandera; por ahora tienen datos Jamaica y Argentina, y el resto figura como «Próximamente»). Argentina trae **Pacheco**, calibrada con los eventos de Tracking (abajo): el plano real de fondo, el sorter de 50 bocas y los 32 proveedores, cada uno con su boca y su despacho; el turno y la dotación son supuestos), modelos predefinidos (**Bodega Modelo** con Pick to Light, **Modelo manual chico** de un turno y **Modelo con sorter** de 40 bocas) o bodega en blanco. También retoma el proyecto en curso o abre un `.dtwin`. Siempre crea un proyecto nuevo: lo predefinido no cambia |
| Plano y simulación | El plano ocupa todo el ancho: el menú se pliega a una franja de íconos (se despliega con el botón junto al logo) y una sola barra reúne los indicadores y la reproducción. Al tocar una zona, su panel flota del lado contrario, unido a la zona por una línea; se cierra con × o Escape. **Avance y personal** abre el avance de la semana y el personal en turno, con cuántos están ociosos. El personal se ve en negro, aparte de los paquetes (naranja con reverificación, verde directo): cada zona muestra un distintivo con «trabajando / en la zona» y la leyenda separa Paquetes y Personal |
| Vista 3D | En el plano se elige **2D** o **3D**; abre siempre en 2D y el editor de plano es solo 2D. El 3D se arma desde el mismo layout y muestra el mismo momento del reproductor: muros cortados a 1,4 m, andenes con rampa niveladora, burletes y topes, columnas y oficinas (si el layout las tiene), zonas pintadas con los colores del 2D, mesas, canastos por servicio, carriles de Stage out, estanterías de rutas, camiones en los andenes (uno por puerta: los grupos que comparten puerta comparten camión) y el personal (chaleco verde trabajando, gris sin tarea). El sorter es de banda angosta: bocas inclinadas a los dos lados, cada una con su saca en un soporte, 2 bocas de rechazo al final y el túnel de lectura; si la desconsolidación está lejos del sorter, se dibuja la cinta de alimentación con los puestos de volcado a los dos lados, la plataforma con el separador de pilas y el singulador, y las curvas hasta la entrada del sorter. El plano de fondo se ve solo en el editor de plano, y lo que no se usa no se dibuja (Scan 2 sin grupos que reverifiquen). Lo que está quieto se dibuja como bloques que se llenan, uno por contenedor y no por paquete. Al reproducir, cada escaneo hace viajar un paquete: de la mesa o la inducción a su canasto, del canasto a Scan 2 y al carril, del carril al camión y de la mesa de rutas a su estantería. En el sorting a mano y en el de rutas lo lleva una persona caminando (una de las que trabajan, que deja de verse en su mesa mientras camina): se mueven tantos paquetes como gente trabajando; **Paquetes que se mueven** se apaga para bodegas de mucho volumen (no se calculan) y arranca apagado en las de más de 50.000 paquetes por semana y su selector muestra todos o 1 de cada 2, 3 o 4. Si la PC no llega a unos 20 cuadros por segundo reproduciendo, el 3D baja la calidad solo (sin sombras y con menos resolución). Cámaras General, Sorting, Stage out y Branch; se gira arrastrando y se acerca con la rueda. Las etiquetas de zona tienen los mismos textos que el 2D, y de cerca aparecen las de cada canasto, carril y ruta (con más de 12 grupos, también los nombres de los grupos, para que no se pisen). Con sorter, cada boca va pintada del color del grupo de su servicio (con una franja del mismo color en la zona del grupo) y lleva su número; los paquetes bajan por una de las bocas de su servicio a su saca, que se llena con lo juntado por el servicio. Tocar una zona abre su panel; tocar una boca abre el suyo, de solo lectura: grupo, servicio, las otras bocas del servicio y sus paquetes de la semana. **Guardar imagen** baja un PNG con las etiquetas. Sin aceleración gráfica (WebGL) el botón 3D queda desactivado |
| Indicadores | Fichas con costo por paquete, CPT a tiempo, P90, utilización y horas extra; CPT y P90 en verde si cumplen la meta (≥ 95 % y ≤ 24 h) y en naranja si no. Al tocarlas se abre el detalle con cuánto cambió cada uno con el último cambio |
| Resultados | Horas trabajadas por puesto (sin importar quién las hizo), por turno o en total, CPT a tiempo por grupo, tiempo WI-2 → RC-0 (media, P90, P95, P98), utilización y cambios de puesto por turno, hospital, sorter, pendiente al cierre de cada turno, camiones de entrada y salida, eventos de Tracking, gráficos semanales, exportación a CSV |

Los valores por defecto son **supuestos estándar editables**, salvo en Jamaica y Pacheco, que están calibradas con datos reales (abajo). Los tiempos estándar siguen siendo de catálogo hasta el cronometraje.

## Calibración de Jamaica

La bodega de Jamaica se arma con dos exportaciones de Tracking de noviembre de 2026: los eventos (las semanas del 2, 9 y 16/11 para calibrar y la del 23/11 para validar) y la actividad de usuarios, que trae cada escaneo al segundo con la PDA que lo hizo. Los CSV no se guardan en el repositorio: solo los números agregados, en `src/model/jamaica.json`.

```bash
npm run calibrar -- tools/paises/jamaica.json Eventos_tracking_JM.csv user_activity.csv
```

- **De los eventos:** llegadas por AWB (hora = su primer escaneo menos 2 h; el WI-2 se carga en bloque y no sirve como hora de llegada), grupos y servicios con su %, salidas de cada grupo (los RC-0 de 20 o más paquetes en el mismo minuto, a la mañana y a la tarde), perfil del paquete por grupo, paquetes por caja (CN35) y sueltos.
- **De la actividad de usuarios:** el tiempo del escaneo WI-3 por paquete, medido entre escaneos seguidos de una misma PDA (sin pausas de más de 1 minuto): 2 / 7 / 15 s (percentil 10, mediana y percentil 90). El sorting de rutas (LM-1) usa el mismo tiempo. También los paquetes por contenedor (63 de mediana), que valen para el canasto y el contenedor porque la caja del WI-3 es la que se cierra y se despacha.
- **Grupos:** Kingston Branch = Jadeke's Rentals + E-Parcel Quick; St. Ann va a Ocho Rios Branch; Trelawny, Hanover y Montego Bay a Montego Bay Branch; Isacar a Mandeville Branch; Tara; Shipeast Couriers.
- **Kingston Branch:** el RC-0 se hace al llenar el canasto y los carteros salen a las 8:30 de lunes a viernes. El RC-0 de la tarde en los datos es un error de proceso, así que la salida real de cada paquete es el primer retiro de las 8:30 después de su RC-0.
- **Operación:** un turno de 8 a 18 h de lunes a viernes; después, horas extra. 4 personas: 1 en desconsolidación, 2 en sorting (las 2 PDA de los datos, cada una siempre con la misma persona) y 1 en reverificación. Productividad 100 %: el WI-3 y el LM-1 van con los tiempos medidos y el resto con los de catálogo hasta cronometrarlos.

| Indicador | Real, calibración | MAT | Real, validación (23/11) | MAT |
|---|---|---|---|---|
| Paquetes por semana | 9.075 | 8.564 (−6 %) | 4.817 | 4.818 (0 %) |
| Llegada → salida, media | 24,2 h | 18,0 h (−25 %) | 25,6 h | 14,1 h (−45 %) |
| Llegada → salida, P90 | 45,4 h | 25,8 h (−43 %) | 43,8 h | 19,4 h (−56 %) |
| CPT a tiempo (a la salida) | 92,2 % | 91,3 % (−1 %) | 42,8 % | 95,6 % (+123 %) |

MAT: utilización 39 % y 19,5 horas extra por semana; el sorting le lleva 8,7 s por paquete con la caminata a los canastos, contra 8,9 s de media real entre escaneos seguidos. La salida es el RC-0 en Stage out y el retiro de las 8:30 en Kingston Branch. La validación usa las llegadas reales de su semana.

**MAT sale más rápido que la realidad**, y no por el escaneo: el 93 % de los paquetes se escanea el mismo día que llega su AWB. La demora real está después: los contenedores se cierran en tandas (a las 17 y a las 19 h) y muchos se despachan a la mañana siguiente, y los paquetes de Kingston que se terminan el viernes esperan al lunes a las 8:30. MAT cierra y despacha apenas puede; los horarios de despacho se mantienen como salen de los datos.

## Calibración de Argentina (Pacheco)

Pacheco se arma con los eventos de Tracking desde que arrancó el sorter: la semana del 28/11/2026 calibra y los días del 5 al 10/12 validan (el 8/12 fue feriado). Todo se escanea con el sorter, así que no hay actividad de usuarios, y el LM-1 no se usa. Los números agregados quedan en `src/model/pacheco.json`.

**Llegadas por arribo.** No hay WI-2, así que las llegadas salen de los WI-3 de 5 semanas (02/11 al 06/12, sin el 23/11, día de muy poco volumen): los AWB cuyo primer WI-3 cae a menos de 3 h del anterior llegaron juntos en un arribo, y su llegada es el arranque del escaneo (el primer minuto con 20 WI-3 en 15 min) menos 30 min. Por día de la semana, los arribos de las 5 semanas se agrupan por hora: cada uno queda con su hora mediana, los paquetes de los días en que llega, en qué % de esas semanas llegó y su variación. Quedan 16 arribos, unos 8 por semana y como mucho 3 por día, con 144.000 paquetes por semana esperados; el jueves a la tarde llega el más grande (50.000 paquetes). La misma llegada por arribo se usa para los tiempos reales.

**Salidas con la grilla de CPT.** Las salidas de cada proveedor son los cortes de la grilla de la operación (`dim_cpt`, 51 cortes con sus días, en `cpt` del archivo del país): el camión llega 1 h antes del corte, y el CPT real también se mide contra esos cortes (a tiempo si el RC-0 es antes del corte). Rutas del Norte y LA PAMPA KLOZER no están en la grilla y siguen con las salidas de su RC-0.

**Puertas y autoelevadores.** Las 4 puertas del plano (P1 a P4) son de entrada y de salida, y se asignan por prioridad: primero el camión con el corte más cercano (el de entrada, por el CPT más próximo de lo que trae). Cada arribo llega en camiones de hasta 17.500 paquetes y cada uno ocupa una puerta mientras se descarga. Las cajas vienen en pallets de 48: uno de los 2 autoelevadores baja cada pallet al stage in (frente a las puertas) y después lo lleva a la desconsolidación, donde desarmarlo lleva lo mismo que abrir sus cajas más un 10 %. El camión de salida prepara su carga desde que llega, atraca 20 min antes del corte y se va a los 20 min de tener puerta; si espera puerta, sale tarde. En una semana las puertas están ocupadas el 7 % del tiempo y los autoelevadores el 4 %; unos 25 de 149 camiones de salida esperan puerta (hasta 22 min) y salen tarde.

```bash
npm run calibrar -- tools/paises/argentina.json eventos-tracking-AR.csv --arribos eventos-WI3-AR.csv
```

- **De los eventos:** los arribos, los 32 proveedores con su % (cada uno con su boca y su despacho; MilkRun es Rutas del Norte; Buscalibre, RETENER y PUM no se toman como proveedores) y el perfil del paquete (1,2 kg).
- **De la operación:** la grilla de CPT con los cortes de cada proveedor.
- **Del plano y la propuesta del sorter:** el layout, las 50 bocas más 2 de rechazo, 7.500 paquetes por hora, la inducción automática con 10 puestos de volcado y las 4 puertas.
- **De la operación (supuestos acordados):** camiones de entrada de hasta 17.500 paquetes, pallets de 48 cajas, 2 autoelevadores y 20 min de carga en la puerta.
- **Operación, supuesta hasta tenerla:** un turno continuo de 24 h los 7 días (el sorter escanea de lunes a sábado y los domingos también se despacha), con 6 personas por proceso, y los tiempos de catálogo.

| Indicador | Real, calibración | MAT | Real, validación (5/12) | MAT |
|---|---|---|---|---|
| Paquetes por semana | 153.268 | 148.024 (−3 %) | 69.786 | 46.338 (−34 %) |
| Llegada → salida, media | 28,8 h | 28,4 h (−1 %) | 44,4 h | 21,5 h (−52 %) |
| Llegada → salida, P90 | 54,1 h | 54,9 h (+1 %) | 81,6 h | 40,4 h (−50 %) |
| CPT a tiempo (a la salida) | 63,0 % | 80,8 % (+28 %) | 71,1 % | 95,1 % (+34 %) |
| Sorting después de las 18 h | 26,3 % | 43,8 % (+66 %) | 27,5 % | 35,8 % (+30 %) |

MAT queda dentro del 10 % en volumen y en tiempos de la semana de calibración. El CPT a tiempo y el sorting de la noche todavía no: con un turno continuo de 24 h (supuesto), MAT clasifica apenas llega la carga, incluso de noche, y llega a más cortes que la operación real; los turnos y la dotación reales son lo próximo a calibrar. El lunes MAT casi no despacha porque la semana simulada arranca vacía: lo que llega el fin de semana anterior y sale el lunes no está. La validación es corta y rara (el feriado, el último día incompleto y paquetes de los arribos de la semana anterior), así que ahí MAT no la sigue.

### Calibrar otro país

Todo lo que es propio de un país está en su archivo de `tools/paises` (el de Jamaica sirve de modelo):

- **Semanas:** `calibracion` y `validacion` (fechas dd/mm/aaaa; la calibración en semanas completas).
- **Grupos:** `grupos` es una lista de reglas en orden. Una fila es del grupo si su servicio o su provider coincide con la expresión (sin importar mayúsculas), y gana la primera regla que coincide. Lo que no coincide con ninguna queda fuera.
- **Carteros:** `carteros` dice qué grupo retira con carteros, a qué hora y qué días. La salida real de esos paquetes es el primer retiro después de su RC-0. Sin carteros, todos los grupos salen en camión.
- **Reglas de los datos:** `llegadaAntesDelPrimerEscaneoMin`, `minPaquetesPorSalida`, `minPaquetesPorServicio` y `ventanaDeCargaMin`.
- **Grilla de CPT (opcional):** `cpt` con los cortes de cada proveedor (proveedor, hora y días). Reemplazan a las salidas sacadas del RC-0 y el CPT real se mide contra ellos.
- **Arribos (opcional):** `llegadas` con las semanas de WI-3, los días que no cuentan, el margen, la separación entre arribos y los paquetes mínimos; se corre con `--arribos <wi3.csv>` (paquete, fecha_hora_wi3, awb). Sin `llegadas`, cada AWB es una llegada.
- **Operación:** `operacion` con el tipo de sorting, las estaciones y el turno con su dotación. No sale de los datos y se ajusta comparando con lo real.

Para sumar un país: copiar el archivo de Jamaica, completarlo, correr `npm run calibrar -- tools/paises/<país>.json <eventos.csv> [<actividad.csv>]` y agregar su bodega en `COUNTRIES` (`src/model/defaults.ts`) con `countryFrom` y el archivo de datos que generó. Una bodega con un armado propio (sorter, layout del plano) lleva `modelo` en su archivo, como Pacheco con `pachecoFrom`.

## Desarrollo

Requiere Node 20 o superior.

```bash
npm install
npm run dev        # servidor local con recarga
npm test           # tests del motor, i18n y archivos de proyecto
npm run build      # genera dist/index.html (archivo único)
npm run e2e        # prueba de humo en Chromium (la primera vez: npx playwright install chromium); CI también la corre
npm run calibrar -- tools/paises/jamaica.json eventos.csv actividad.csv   # recalibra un país con las exportaciones de Tracking
```

Para publicar una versión, se copia `dist/index.html` a `releases/digital-twin-bodegas.html`. El CI (GitHub Actions) corre los tests y verifica que esa copia esté al día.

### Estructura

```
src/
  model/      tipos (modelo de datos v2), plantillas, validación, utilidades de tiempo
  calib/      lectores de los eventos y de la actividad de usuarios de Tracking (CSV) y armado de la bodega real para calibrar
  engine/     motor de eventos discretos (semanal), RNG, cola O(1), Web Workers en paralelo, optimizador de dotación
  plan/       plano SVG animado y vista 3D (three.js) desde el layout, reproductor del log e importadores de plano (PDF, imagen, DXF)
  storage/    archivos de proyecto .dtwin (File System Access API) y autoguardado
  i18n/       textos en español e inglés
  report/     conclusión automática del reporte
  ui/         interfaz (Preact): menú lateral, plano, resultados, escenarios, configuración y reporte
tests/        tests con Vitest
e2e/          prueba de humo con Playwright
tools/        calibrar.ts: calibración de bodegas reales (npm run calibrar); paises/: un archivo de calibración por país
releases/     HTML listo para usar
```

### Créditos

Banderas de [flag-icons](https://github.com/lipis/flag-icons) (licencia MIT, `src/assets/flags/LICENSE-flag-icons`).

### Datos reales

Los CSV con datos de paquetes **no se suben a este repositorio** (están en `.gitignore`). Se guardan en Drive.

## Roadmap

- **Iteración 4 (MVP):** layout sobre el plano real (PDF, imagen o DXF) con escala y distancias.
- **Iteración 5:** retornos (DV-1, LM-4, RT-1, RT-2) y nombre MAT.
- **Iteración 6:** rediseño de la interfaz y del reporte con el sistema de diseño de MailAmericas (solo escritorio): menú lateral, configuración en 9 secciones, panel por zona en el plano, indicadores desplegables, deshacer y reporte A4.
- **Iteración 7 (esta versión):** optimización de dotación y barrido de volumen.
- **Plano protagonista:** menú plegable, barra única de indicadores y reproducción, panel de zona flotante.
- **Personal por puesto:** distintivo de personal por zona, ociosos en Personal ahora y horas trabajadas por puesto en Resultados.
- **Iteración 8:** calibración de Jamaica con los eventos de Tracking (`npm run calibrar`); horas extra para cualquier turno.
- **Vista 3D (3 de 4):** el plano en 3D con el momento del reproductor, los paquetes que se mueven, la gente caminando con lo que lleva y las bocas del sorter asignadas; sigue Pacheco. Editar las bocas queda para cuando haya una bodega con sorter calibrada.
- **Arribos de Argentina:** llegadas por arribo desde 5 semanas de WI-3, salidas con la grilla de CPT y puertas compartidas con autoelevadores y pallets.
- **En espera:** equipos limitados (si en alguna bodega se espera por transpaletas o carros), muros y pasillos (cuando haya planos reales), escenario de pico de varias semanas.

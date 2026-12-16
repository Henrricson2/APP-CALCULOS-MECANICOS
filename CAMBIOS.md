# Cambios

## Versión 3.10.0 (2026-12-16)

- **Mover postes sobre el perfil (Resumen y Perfil).** Botón «↔ Mover poste»: se toma una estructura del perfil
  y se arrastra hacia atrás o adelante a lo largo de la línea, entre sus vecinas.
  - Mientras se arrastra se ven la abscisa nueva, la cota del terreno, los dos vanos resultantes y una vista
    previa del conductor (naranja).
  - Al soltar, la estructura toma la nueva posición y la cota del perfil, y se recalcula; queda el perfil real.
    Ctrl+Z deshace y «↺» en la tabla vuelve a la posición original.
  - No se mueven así el inicio, el final, los vértices con deflexión mayor de 1°, las estructuras bloqueadas ni
    los postes compartidos con una derivación (esos se mueven en Estructuras y mapa).

## Versión 3.9.0 (2026-12-15)

- **Estructuras de uno, dos o tres postes.** Al elegir la estructura EH, la app toma de la lámina cuántos postes
  lleva (sencilla, en H o triple). En la tabla aparece «×2» y la rotura «2 × 750».
  - La verificación usa los N postes: carga de trabajo = N × la del poste, viento sobre los N postes, peso de
    los N postes y carga vertical por poste.
  - El resumen cuenta los postes en unidades.
  - Los proyectos anteriores se completan solos al abrirlos o calcular.
- **Retención con dos estructuras terminales.** En una estructura terminal aparece «＋ 2.ª terminal»; se elige la
  otra terminal (el buscador ya filtra «Terminal»).
  - La estructura pasa a retención (corta la sección de tendido) y cada lado se amarra a la altura de su
    terminal: la llegada en la primera y la salida en la segunda.
  - En el poste, el momento de los tiros usa el brazo de cada lado y se suman dos juegos de herrajes.
  - La tabla de postes muestra «EH-550 N2 + EH-552 N2».

## Versión 3.8.0 (2026-12-15)

- **Cada tramo de la red tiene sus propios circuitos.** En una línea con varios circuitos, al crear una
  derivación la app pregunta **qué circuitos se derivan** y, para cada uno, si **sigue también derecho** o **deja
  la línea ahí**.
  - Los que no se derivan siguen derecho y la derivación lleva solo los elegidos.
  - Si un circuito deja la línea, en el tramo de origen termina en esa estructura (terminal). Si era el principal,
    otro circuito que va por toda la línea pasa a ser el principal, con aviso.
  - Para que dos circuitos se deriven en sitios distintos, se crea una derivación en cada estructura.
  - La tarjeta «Circuitos en los postes» y el asistente muestran y editan los circuitos del tramo abierto.
  - El Resumen de la red muestra los circuitos de cada tramo.
- Proyectos de versiones anteriores: el tramo abierto conserva sus circuitos; los otros tramos quedan con su
  circuito principal y su conductor (revise si deben llevar circuitos adicionales).

## Versión 3.7.2 (2026-12-14)

- **Tabla de estructuras: el poste se elige de una lista desplegable** (altura · rotura del catálogo) y la
  **rotura y el peso se ponen solos**. «Otro…» abre un cuadro para un poste que no está en la lista.

## Versión 3.7.1 (2026-12-14)

- **Resumen: botón «＋ Agregar poste»** arriba, junto a Ver perfil. Activa el modo y baja al perfil. Cada clic
  entre dos estructuras agrega un poste en ese punto y recalcula; se pueden agregar varios seguidos.
- **Nuevo proyecto:** «Serie de torres» solo aparece en alta tensión (en media tensión se mostraba aunque no aplica).

## Versión 3.7.0 (2026-12-10)

- **Cable de guarda opcional en media tensión.** Se activa con la casilla «Cable de guarda» en Estructuras y mapa
  (tarjeta «Circuitos en los postes») o en Parámetros. Allí se eligen el cable (EHS 5/16", 3/8", Alumoweld,
  OPGW), los cables por poste, el factor de flecha y la bayoneta supuesta.
  - Su altura en cada poste sale de la **estructura EH** elegida (bayoneta o punta de poste de la lámina).
  - El buscador de estructuras filtra «Con cable de guarda» cuando está activo. Las estructuras sin guarda en la
    norma se marcan con ⚠ y se les supone una bayoneta.
  - Se plantilla con su flecha a EDS = factor × la del conductor y se verifica su separación con la fase más
    alta de la estructura.
  - Sus cargas (tiro, viento, peso) se suman en postes y templetes. Se ve en el perfil, el PDF, el DXF (capa
    CABLE_GUARDA), Resultados → «Cable de guarda» y el Excel.

## Versión 3.6.0 (2026-12-10)

- **Varios circuitos y niveles de tensión en los mismos postes, fácil de manejar.**
  - **Asistente «＋ Agregar circuito»** en Estructuras y mapa y en Parámetros. Va paso a paso: tensión (13,2,
    13,8, 34,5, 44 kV u otra), conductor y fases, por dónde va (toda la línea o un tramo desde–hasta), altura en
    el poste y nombre.
  - **Vista previa del poste** con las crucetas de cada circuito, sus alturas sobre el suelo y la separación
    entre circuitos (✓ o ✗ contra la mínima).
  - **«Mayor tensión arriba»:** reubica todos los circuitos por tensión, separados la mínima.
  - El circuito principal también se edita con el asistente (✎).
- **Tarjeta «Circuitos en los postes»** en Estructuras y mapa: dibujo del poste y lista de circuitos para editar
  o quitar. La tabla de Parámetros sigue disponible para ajustes finos.

## Versión 3.5.1 (2026-12-10)

- **Alta tensión: todas las fases en el perfil.** Cada nivel de fases (inferior, medio(s) y superior) se plantilla
  con las alturas que da cada torre según su tipo y su pata (A1 a 12,9/14,9/16,9 m, D3 a 23,5/25,5/27,5 m…), y se
  dibuja en pantalla, PDF y DXF (capa FASES_SUPERIORES). La fase inferior sigue gobernando la distancia al terreno.
  El cable de guarda va a la altura de cada torre. La separación guarda–fase se verifica contra la fase superior
  real. La tabla de torres trae alturas de fases, fase alta y guarda sobre la fase alta.
- **Exportar la red:** si un tramo aún no se puede calcular (por ejemplo, estructuras sin cota Z), ya no bloquea el
  DXF, el PDF ni el Excel. Se exportan los tramos calculados y el archivo dice cuáles faltaron y por qué.

## Versión 3.5.0 (2026-12-10)

- **Red de varios tramos en un mismo proyecto.**
  - **Derivaciones:** un ramal que sale de una estructura de otro tramo (botón ↳ en la fila de la estructura o
    «↳ Derivación»). El poste de arranque es el mismo en los dos tramos: se mueve y se edita en el tramo de origen,
    y en la derivación aparece con 🔗.
  - **Redes independientes:** otra línea del proyecto en otro sitio («＋ Red nueva»).
  - Cada tramo tiene su tabla de estructuras, su perfil del terreno, su cálculo y su propio conductor (opcional);
    hipótesis y criterios son los del proyecto. Los nombres de estructura no se repiten en la red (prefijos
    AP-, D1-, R2-…).
- **Mapa:** muestra todos los tramos (los otros en línea punteada de color). Tocar un tramo lo abre; también se
  cambia con el selector de la cabecera o con la tarjeta «Tramos de la red».
- **Cálculo de la red:** «Calcular» calcula todos los tramos. En el poste compartido se suman las cargas de los
  dos tramos (tiro, viento, momento y peso en media tensión; transversal, vertical y longitudinal en el árbol de
  cargas de alta tensión), con aviso si una torre de suspensión tiene una derivación. El Resumen trae la tabla de
  la red.
- **Exportar:** toda la red en un solo archivo (Excel con hoja «Red» y una columna «Tramo» en cada hoja; PDF con
  portada de la red y una sección por tramo; DXF con los perfiles uno debajo del otro; KMZ y mapa HTML con un
  trazado por tramo) o solo el tramo abierto.
- Los proyectos de una sola línea no cambian (mismos resultados que en la 3.4.2).

## Versión 3.4.2 (2026-12-10)

- **Filtro 115 kV / 230 kV** en el buscador de torres de alta tensión: se ven las torres del nivel del proyecto,
  del otro nivel o de ambos (cada tarjeta lleva su etiqueta de tensión, porque muchos códigos se repiten, p. ej. A3
  o 2C3). Si se elige una torre del otro nivel, la app pide confirmar y pasa el proyecto a ese nivel (conductor,
  cadenas, distancias RETIE y catálogo); las torres elegidas a mano que no existan allí pasan a «Auto».
- **Perfil SRTM sin escalones**: si el servicio de elevación devuelve cotas en metros enteros (sin interpolar),
  se suavizan las mesetas uniendo sus centros, como ya se hacía con Copernicus 90 m.

## Versión 3.4.1 (2026-12-10)

- **Imágenes de las torres de alta tensión** al elegirlas, como las láminas de media tensión: en la tabla de
  estructuras, el botón de la torre abre un buscador con el dibujo de cada torre (generado de los DXF de familias,
  `web/torres_at/`), filtros por función y circuitos, la torre sugerida por el ángulo, ficha con alturas de fases y
  guarda, selección de pata y «aplicar a las demás en Auto». El formulario de registro y el catálogo de Parámetros
  también muestran el dibujo. Los dibujos se regeneran con `estructuras_at/construir_svg.py`.

## Versión 3.4.0 (2026-12-10)

- **Alta tensión 115 kV y 230 kV**, independiente de media tensión. Al crear un proyecto se elige *Media tensión*
  (postes, como hasta ahora) o *Alta tensión 115 / 230 kV* (torres); también se puede convertir en Parámetros.
  Los proyectos de media tensión calculan exactamente igual que antes.
- **Catálogo de torres** tomado de los DXF de familias (`familias_at_datos.py`): 115 kV A1–A5, B, C, D, 2A–2D, postes
  PS/PA/PT, E, AA, CR, 4C, MC; 230 kV A1–A5, B, C, D, 2A–2D, PS/PA/PT, E, A0, AA, AT, CR, MC. De cada torre: altura,
  fases (altura y brazo), cables de guarda, función, ángulo máximo y patas de 0 a 9 m.
- **Torre por estructura** en la tabla (o «Auto»: la familia sale del ángulo de deflexión según la serie sencillo,
  doble o postes; los extremos son terminales) y **pata**. La altura que gobierna la distancia al terreno es la de la
  fase más baja + pata; las torres de retención cortan las secciones de tendido.
- **Cable de guarda** (EHS 3/8", 5/16", Alumoweld, OPGW típico) tendido para que su flecha a EDS sea 0,90 × la del
  conductor; se verifica su separación con la fase superior en el vano.
- **Distancia al terreno RETIE** Tabla 3.10.2.a por tipo de terreno (115 kV 6,1 m; 230 kV 8,5 m sobre vías…),
  +3 % por cada 300 m sobre 1000 m s. n. m.
- **Torres**: vano viento, vano peso (frío, caliente y con viento), ángulo, oscilación de la cadena de suspensión y
  **árbol de cargas** (transversal, vertical y longitudinal normal y en rotura) por fase y por guarda; verificación contra
  los **límites de cada familia** (supuestos de anteproyecto editables en Parámetros: no venían en los planos).
- **⇧ Ajustar alturas de torres**: sube patas y cuerpos donde falta distancia al terreno.
- Perfil (pantalla, PDF y DXF) con la silueta de cada torre, su código y el cable de guarda; Excel con las hojas Torres,
  Árbol de cargas y Cable de guarda. Conductores ACSR Ibis, Hawk, Grosbeak, Drake, Rail y Bluejay en la biblioteca.

## Versión 3.3.0 (2026-12-10)

- **Capas KMZ / KML de infraestructura existente** (Estructuras y mapa → *🗂 Subir KMZ/KML existente*): redes, postes,
  transformadores, predios… se dibujan en el mapa solo como referencia. No se convierten en estructuras, no entran al
  cálculo ni sacan perfil.
- **Panel «Capas existentes»**, como «Lugares» de Google Earth: cada archivo con sus carpetas y elementos, con casillas
  para encender y apagar la capa completa, una carpeta o un elemento; ⤢ acerca a la capa y ✕ la quita del proyecto.
  Respeta los colores, grosores, íconos (también los que vienen dentro del KMZ) y las carpetas apagadas del archivo.
  Tocar un elemento de la lista lo resalta y muestra sus datos (ExtendedData y descripción); en el mapa, clic sobre
  él muestra lo mismo. Opción *Nombres* para rotular los puntos (desde zoom 15).
- En modo **＋ Nueva**, tocar un punto de una capa pone la estructura nueva exactamente en ese punto (empalmar con la
  red existente).
- Las capas se guardan con el proyecto (servidor: tabla `capas` de `datos/app.db`; celular/web: almacenamiento del
  navegador) aparte de los datos del diseño, para que los guardados y versiones no se vuelvan pesados. Qué está
  encendido lo recuerda cada equipo. Probado con un KMZ de 22 000 elementos (se carga en ~2 s).
- Funciona con el satélite gratis, Google Maps y la planta sin fondo; en PC, celular y tableta.

## Versión 3.2.1 (2026-12-01)

- Botón **🗺 Subir topografía** arriba en Estructuras y mapa (junto a «Perfil del terreno») y dentro de la ventana
  del perfil. «Importar archivo» también acepta el shapefile de topografía (.shp/.dbf/.shx/.prj o .zip) y lo
  lleva al perfil del terreno.

## Versión 3.2 (2026-12-01)

- **Topografía en shapefile de puntos (DEM / MDT, p. ej. malla 1×1 m)**: el botón ahora se llama
  *🗺 Topografía (SHP)* y acepta curvas de nivel o un modelo de puntos con la cota en un campo (DEM, COTA, Z…) o
  en la Z del punto. La cota de cada punto del recorrido (cada 2 m) se interpola con los puntos vecinos.
- **Lo que la topografía no cubra se completa con el mapa** (Google con clave, si no SRTM), empatado verticalmente
  con la topografía vecina en cada tramo para que no quede escalón. Las cotas quedan marcadas «topografía (DEM)»,
  «topografía (curvas de nivel)» o «… (completa la topografía)».
- Las capas sin cotas (p. ej. el eje de la línea) se reconocen y no se usan como topografía.

## Versión 3.1 (2026-12-01)

- **Perfil desde las curvas de nivel de la topografía** (Estructuras y mapa → 🗺 Curvas de nivel (SHP)): se carga el
  shapefile (.shp + .dbf + .prj, o un .zip con ellos), la app cruza el eje de la línea con cada curva y arma el perfil
  del terreno; la cota Z de cada estructura se interpola entre las curvas vecinas. Lee el sistema de coordenadas del
  .prj (Origen Nacional, Gauss-Krüger, UTM, geográficas) y el campo de la cota (COTA, ELEV, CONTOUR… o la Z de una
  polilínea 3D). Funciona en PC, celular y tableta, sin internet.
- «Obtener del mapa» ya no reemplaza un perfil de topografía (curvas de nivel o pegado) a menos que se marque
  «Reemplazar también las cotas de topografía o escritas a mano».

## Versión 3.0 (2026-12-01)

Se numera 3.0 para seguir después de la 2.9.0 (la 1.0 de octubre era esta misma línea de trabajo).

**Celular y tableta (página web)**
- Python (el motor de cálculo) carga en segundo plano en un proceso aparte: la pantalla no se congela y el cálculo
  queda listo mientras se trabaja. Todo el motor se descarga en un solo archivo; Excel y PDF cargan sus librerías
  solo cuando se piden.
- Coordenadas, distancias y muestreo del perfil se calculan al instante, sin esperar a Python.
- Perfil del terreno: usa los mosaicos SRTM de AWS (sin límite de consultas); Open-Meteo queda de respaldo y,
  si responde 429 (demasiadas consultas), espera y reintenta.
- Opción «Instalar la app» en PC, celular y tableta (botón ⇩ y tarjeta en Exportar), con los pasos para
  Android, iPhone/iPad y la versión completa para PC (ZIP).
- Ya no depende de SciPy (búsqueda de raíces propia en `calculos_mecanicos/raices.py`).

## Versión 1.0 (2026-10-27) — equivale a la 2.9.x

Primera versión estable. Se probó una línea completa de principio a fin (12 estructuras en Garzón, 1.4 km, 13.2 kV):
proyecto nuevo con el clima del municipio (IDEAM), estructuras pegadas desde Excel, estructuras EH asignadas con el
buscador, postes y templetes, cálculo, resultados sin advertencias y todas las salidas.

**Qué incluye**
- Proyectos con versiones e historial (servidor SQLite) o en el dispositivo (modo web).
- Estructuras y mapa: registro, pegado masivo, importación de Excel / CSV / KML / KMZ con asistente de coordenadas,
  planta con satélite (Leaflet) o sin fondo, perfil del terreno, templetes.
- Hipótesis llenadas con el clima IDEAM de los 37 municipios del Huila (editables).
- Catálogo de las 218 estructuras normalizadas de Electrohuila con la geometría de cada lámina.
- Cálculo mecánico (cambio de estado, vano regulador, catenaria, distancia mínima, arrancamiento, postes y templetes,
  varios circuitos) según EH-RAA-004.
- Salidas: memoria Excel, plano de plantillado PDF A3, DXF del perfil, planta + 3D en DXF/DWG con bloques 3D,
  biblioteca 3D de estructuras EH, Google Earth 3D (KML), KMZ, mapa HTML y archivo de proyecto `.cmt.json`.

**Correcciones de esta versión**
- El mapa quedaba en blanco (ancho cero) en pantallas de 1500 px o menos, también sin internet.
- Faltaba el visor 3D (`web/js/visor3d.js`) y tenía un error que dejaba la app en «Conectando motor…».
- La ventana de templetes mostraba la altura de amarre por defecto en vez de la de la estructura EH asignada.
- Los nombres de los archivos descargados conservan las tildes (antes salía «L_nea_prueba» en algunos).
- Abrir un `.cmt.json` de un proyecto que ya existe lo guarda como «(copia)» para no repetir nombres.
- «Guardar proyecto» confirma la descarga; «Ver lámina» solo aparece donde están los PDF (PC o red local).

**Limitaciones conocidas**
- El DWG necesita AutoCAD u ODA File Converter en el PC; sin ellos, descargue el DXF.
- Mapa satelital, perfil del terreno automático, visor 3D y versión web necesitan internet.

## 16-12-2026 · Perfil y varios circuitos en el mismo poste
- **Poste completo en el perfil** (pantalla, PDF y DXF): el poste se dibuja hasta su cima (terreno + altura libre), o hasta el amarre más alto de cualquier circuito o del cable de guarda. Antes llegaba solo al conductor del circuito principal y los circuitos más altos quedaban «flotando» por encima.
- **Cada circuito con su propia estructura EH en cada poste** (columna «Circ.» de Estructuras y mapa): p. ej. 34,5 kV arriba y 13,8 kV abajo. Las estructuras se apilan de arriba abajo en el orden de Parámetros → Circuitos (menor «bajo la cima» = arriba): la de arriba se monta en la cima y cada una de las siguientes baja hasta que su fase más alta quede a la separación mínima entre circuitos (1,20 m por defecto) del conductor más bajo de la de arriba. El principal también se apila. `montaje_m` (opcional, por estructura) fija el montaje a mano. Sin estructura EH, el circuito usa su distancia configurada como antes.
- Pruebas: `test_circuitos_con_estructura_propia_apilados`, `test_circuito_sin_estructura_conserva_altura_configurada`.

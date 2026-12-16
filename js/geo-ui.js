// Etapa 1: proyectos persistentes, asistente de importación con sistemas de coordenadas,
// pestaña «Estructuras y mapa»: tabla CRUD sincronizada con el mapa (Leaflet, Google o planta propia), deshacer/rehacer.
import { obtenerCotas, FUENTES, muestrasRecorrido, vincenty } from './elevacion.js?v=6';
import { PlantaSVG, PlantaGoogle, PlantaLeaflet, cargarGoogle, cargarLeaflet } from './mapa.js?v=17';
import { tarjetaCircuitosPoste, enlazarCircuitosPoste } from './circuitos-ui.js?v=2';
import { iniciarTramos, tramoActivo, tramoPorId, hayRed, activar, volcar, sincronizar, colorTramo, derivacionesDe, nuevoIdTramo, circTramo, circDe, ponerCirc } from './tramos.js?v=2';
import { esAT, nivelAT, opcionesTorre, opcionesPata, torreAT, faseBajaAT, aplicarAT, catalogoAT, abrirSelectorAT, imgTorre, torreAutoJS } from './at-ui.js?v=3';
import { leerCapa, leerVisibilidad, guardarVisibilidad, borrarVisibilidad } from './capas-kml.js?v=1';
import { cargarCatalogo, abrirSelector, deflexion, geometriaGuardaEH } from './estructuras-eh.js?v=9';
import { rpcLigero } from './geo-ligero.js?v=2';
import { analizar as analizarCurvas, evaluar as evaluarTopo, sistemasCurvas } from './curvas.js?v=3';

export function instalarGeo(C) {
  const { S, $, $$, h, nf, num, toast, modal, cargando } = C;
  S.meta = S.meta || {};
  S.hist = { pila: [], futuro: [] };
  S.sel = -1;
  S.mapaModo = 'mover';
  S.capas = { etiquetas: true, coords: false };
  let planta = null, sistemas = null, tGuardar = null;
  // capas KMZ/KML de infraestructura existente del proyecto (solo referencia en el mapa)
  const infra = { pid: undefined, capas: [], nombres: false, abierto: true };
  try { const v = JSON.parse(localStorage.getItem('cm-infra-ui') || '{}'); infra.nombres = !!v.nombres; infra.abierto = v.abierto !== false; } catch { /* */ }

  // ------------------------------------------------------------- utilidades
  const hayGeo = () => S.apoyos.some((a) => a.lat != null && a.lat !== '');
  const servidor = () => S.motor?.tipo === 'servidor';
  const almacen = () => S.motor?.proyectos; // servidor (SQLite) o este dispositivo (modo navegador)
  async function rpc(nombre, datos) {
    if (S.motor.tipo === 'navegador') {                 // modo web: lo liviano se resuelve sin esperar a Python
      const lig = rpcLigero(nombre, datos || {});
      if (lig !== undefined) { if (!lig.ok && lig.errores) throw new Error(lig.errores.join(' ')); return lig; }
    }
    await C.asegurarMotor();
    const r = await S.motor.rpc(nombre, datos || {});
    if (!r.ok && r.errores) throw new Error(r.errores.join(' '));
    return r;
  }
  async function listaSistemas() {
    if (!sistemas) sistemas = await rpc('geo_sistemas');
    return sistemas;
  }
  const nuevoId = () => 'P-' + Math.random().toString(16).slice(2, 12);
  function nombreUnico(base) {   // único en toda la red (todos los tramos)
    volcar(S);
    const usados = new Set([...S.apoyos, ...(S.tramos || []).flatMap((t) => (t.id === S.tramoId ? [] : t.apoyos || []))].map((a) => String(a.nombre)));
    if (!usados.has(base)) return base;
    for (let k = 1; ; k++) if (!usados.has(`${base}.${k}`)) return `${base}.${k}`;
  }

  // ------------------------------------------------------------- historial
  function cambiar(fn, desc = '') {
    S.hist.pila.push(JSON.stringify(S.apoyos));
    if (S.hist.pila.length > 150) S.hist.pila.shift();
    S.hist.futuro = [];
    fn();
    C.marcarCambio();
    programarGuardado(desc);
    refrescar();
  }
  function deshacer() {
    if (!S.hist.pila.length) return toast('Nada para deshacer.');
    S.hist.futuro.push(JSON.stringify(S.apoyos)); S.apoyos = JSON.parse(S.hist.pila.pop());
    C.marcarCambio(); programarGuardado('deshacer'); refrescar(); toast('Cambio deshecho.');
  }
  function rehacer() {
    if (!S.hist.futuro.length) return toast('Nada para rehacer.');
    S.hist.pila.push(JSON.stringify(S.apoyos)); S.apoyos = JSON.parse(S.hist.futuro.pop());
    C.marcarCambio(); programarGuardado('rehacer'); refrescar();
  }
  function refrescar() {
    if (S.vista === 'datos' && $('#dm-tabla')) { pintarPlanta(); pintarTabla(); }
    else if (S.vista === 'datos') C.ir('datos', true);
    pintarEstadoProyecto();
  }

  // ------------------------------------------------------------- persistencia en servidor
  // El proyecto guardado lleva TODO: parámetros, estructuras, terreno, trazado (meta) y el último cálculo.
  function datosProyecto() { return C.estadoProyecto(); }
  function programarGuardado(espera = 1200) {
    if (typeof espera !== 'number') espera = 1200;
    if (!almacen() || !S.meta.id) return;
    clearTimeout(tGuardar);
    tGuardar = setTimeout(guardarServidor, espera);
  }
  // Los guardados van en fila (uno tras otro) para que uno viejo nunca pise a uno nuevo.
  let filaGuardado = Promise.resolve();
  function guardarServidor(silencioso = true) {
    clearTimeout(tGuardar);
    filaGuardado = filaGuardado.then(() => guardarAhora(silencioso));
    return filaGuardado;
  }
  async function guardarAhora(silencioso) {
    if (!almacen()) return;
    try {
      const r = await almacen().guardar(datosProyecto(), S.meta.id);
      S.meta.id = r.id; S.meta.guardado = r.actualizado; C.guardar(); pintarEstadoProyecto();
      if (!silencioso) toast(servidor() ? 'Proyecto guardado en el servidor.' : 'Proyecto guardado en este dispositivo.', 'success');
    } catch (e) { toast('No se pudo guardar: ' + e.message, 'error'); }
  }
  function pintarEstadoProyecto() {
    const el = $('#estado-guardado'); if (!el) return;
    el.textContent = S.meta.id ? (S.meta.guardado ? `Guardado ${S.meta.guardado.replace('T', ' ')}` : 'Sin guardar') : 'Proyecto local (no guardado en el servidor)';
  }
  function cargarProyecto(p) {
    const d = p.datos || {};
    C.aplicarEstado(d);
    S.meta = { ...(d.meta || {}), id: p.id, guardado: p.actualizado };
    S.hist = { pila: [], futuro: [] }; S.sel = -1;
    if (C.asegurarClima?.()) programarGuardado();
    C.guardar(); C.actualizarCabecera();
  }
  // Antes de cambiar de proyecto se guarda el actual (con su cálculo) para no perder nada.
  async function guardarActual() {
    if (!almacen()) return;
    if (S.meta.id || S.apoyos.length) await guardarServidor();
  }
  async function abrirGuardado(id) {
    if (id !== S.meta.id) await guardarActual(); // si es el mismo proyecto, se recarga la copia guardada
    const p = await almacen().obtener(id);
    cargarProyecto(p);
    toast(`Proyecto «${p.nombre}» abierto${S.resultado ? ' con su último cálculo' : ''}.`, 'success');
    C.ir(S.resultado ? 'resumen' : 'datos', true);
    if (!S.resultado && S.apoyos.length >= 2) C.calcular({ irA: 'resumen' });
  }
  // Al abrir la app: si el proyecto abierto tiene una copia más reciente guardada (otra ventana,
  // otro PC del equipo), se carga esa copia en lugar de la que quedó en este navegador.
  async function sincronizarAlIniciar() {
    if (!almacen() || !S.meta.id) return false;
    try {
      const p = await almacen().obtener(S.meta.id);
      if (p && p.actualizado && (!S.meta.guardado || p.actualizado > S.meta.guardado)) { cargarProyecto(p); return true; }
    } catch { /* proyecto borrado o sin conexión: se sigue con la copia local */ }
    return false;
  }
  // Crea un proyecto nuevo e independiente: parámetros por defecto (o copiados), sin estructuras ni cálculo.
  async function crearProyecto({ nombre, meta = {}, estado = null, copiarParametros = false, tipo = null, serie = null }) {
    await guardarActual();
    const base = copiarParametros ? C.clon(S.proyecto) : C.clon(S.defaults);
    C.aplicarEstado(estado || { proyecto: base });
    if (!estado && tipo) {   // media y alta tensión son independientes: cada proyecto nace con lo suyo
      if (tipo.startsWith('AT')) { if (!copiarParametros || !esAT(S) || nivelAT(S) !== tipo.slice(2)) aplicarAT(S, C.clon, tipo.slice(2), serie); else S.proyecto.at.serie = serie || S.proyecto.at.serie; }
      else if (esAT(S)) { S.proyecto = C.clon(S.defaults); }
    }
    S.proyecto.nombre = nombre;
    S.meta = { ...meta }; S.hist = { pila: [], futuro: [] }; S.sel = -1;
    // proyecto nuevo: las hipótesis se llenan solas con el clima del municipio (IDEAM); siguen editables
    if (!estado && meta.municipio) {
      delete S.proyecto.clima;
      const v = C.climaProyecto?.(S.proyecto, meta.municipio);
      if (v) toast(`Hipótesis llenadas con el clima de ${meta.municipio} (IDEAM): TMAX ${v.TMAX} °C · EDS ${v.EDS} °C · FMAX ${v.FMAX} °C. Puede editarlas en Parámetros.`, 'success');
    }
    C.guardar(); C.actualizarCabecera();
    await guardarServidor(true);
  }

  // ===================================================================== PROYECTOS
  function vistaProyectos() {
    return `<div class="page-head"><div><h1>Proyectos</h1><p>Cada proyecto guarda sus parámetros, estructuras, trazado en el mapa y el último cálculo con sus resultados. ${servidor() ? 'Se guardan en el servidor (base de datos SQLite), con versiones e historial de cambios.' : 'Modo navegador: los proyectos se guardan en este dispositivo (y como archivo <code>.cmt.json</code>).'}</p></div>
      <div class="actions"><button class="btn btn-primary" id="btn-nuevo-proy">＋ Nuevo proyecto</button><button class="btn" id="btn-guardar-ver">⎘ Guardar versión</button><button class="btn" data-act="guardar-proyecto">⇩ Guardar como archivo</button><button class="btn" data-act="abrir-proyecto">⇪ Abrir archivo</button></div></div>
      <div class="card"><div class="section-head"><h2>Proyecto actual</h2><span class="muted small" id="estado-guardado"></span></div>
        <dl class="kv"><dt>Nombre</dt><dd>${h(S.proyecto.nombre)}</dd><dt>Ubicación</dt><dd>${h([S.meta.municipio, S.meta.departamento].filter(Boolean).join(', ') || '—')}</dd>
        <dt>Sistema de los datos</dt><dd>${h(S.meta.sistemaNombre || S.meta.sistema || '—')}</dd><dt>Estructuras</dt><dd>${S.apoyos.length}${hayGeo() ? ' (georreferenciadas)' : ''}</dd>
        <dt>Cálculo</dt><dd>${estadoCalculo({ calc_fecha: S.calculado, calc_desactualizado: S.desactualizado, calc_vanos: S.resultado?.resumen?.['Número de vanos'] }, !!S.resultado)}</dd></dl>
        <div class="actions" style="margin-top:12px"><button class="btn btn-small btn-soft" data-act="ir-datos">📍 Estructuras y mapa</button>${S.resultado ? '<button class="btn btn-small" data-ir="resumen">⌂ Resumen</button><button class="btn btn-small" data-ir="perfil">⌒ Perfil</button><button class="btn btn-small" data-ir="resultados">▦ Resultados</button>' : ''}<button class="btn btn-small btn-primary" data-act="calcular">${S.resultado && !S.desactualizado ? '↻ Recalcular' : '▶ Calcular'}</button></div></div>
      <div class="card" style="margin-top:18px"><div class="section-head"><h2>${servidor() ? 'Proyectos en el servidor' : 'Proyectos en este dispositivo'}</h2></div><div id="lista-proy" class="muted">Cargando…</div></div>`;
  }
  function estadoCalculo(p, hay = p.calc_fecha != null || p.calc_vanos != null) {
    if (!hay) return '<span class="badge">Sin calcular</span>';
    const f = p.calc_fecha ? String(p.calc_fecha).replace('T', ' ').slice(0, 16) : '';
    return p.calc_desactualizado ? `<span class="badge badge-orange" title="Cambiaron los datos después del cálculo">↻ Por recalcular</span> <span class="small muted">${h(f)}</span>`
      : `<span class="badge badge-green">✓ Calculado</span> <span class="small muted">${h(f)}</span>`;
  }
  async function enlazarProyectos(vc) {
    C.enlazarAcciones(vc); pintarEstadoProyecto();
    $$('[data-ir]', vc).forEach((b) => b.onclick = () => C.ir(b.dataset.ir));
    $('#btn-nuevo-proy', vc).onclick = asistenteNuevo;
    const bv = $('#btn-guardar-ver', vc);
    if (bv) bv.onclick = async () => {
      if (!S.meta.id) await guardarServidor(false);
      const com = prompt('Comentario de la versión (opcional):', '') ?? null;
      if (com === null) return;
      await guardarServidor(); await almacen().version(S.meta.id, com);
      toast('Versión guardada.', 'success'); C.ir('proyectos', true);
    };
    try {
      const lista = await almacen().listar();
      const el = $('#lista-proy', vc); if (!el) return;
      if (!lista.length) { el.innerHTML = '<div class="empty"><h3>Sin proyectos guardados</h3><p>Cree uno nuevo o guarde el actual.</p><button class="btn btn-soft" id="btn-guardar-actual">Guardar el proyecto actual</button></div>'; $('#btn-guardar-actual', vc).onclick = () => guardarServidor(false).then(() => C.ir('proyectos', true)); return; }
      el.className = '';
      el.innerHTML = `<div class="table-wrap"><table><thead><tr><th>Proyecto</th><th>Municipio</th><th>Estructuras</th><th>Longitud (m)</th><th>Cálculo</th><th>Verificación</th><th>Vers.</th><th>Actualizado</th><th></th></tr></thead><tbody>${lista.map((p) => `<tr class="${p.id === S.meta.id ? 'row-actual' : ''}"><td><b>${h(p.nombre)}</b>${p.id === S.meta.id ? ' <span class="small muted">(abierto)</span>' : ''}</td><td>${h(p.municipio || '')}</td><td class="num">${p.n_postes ?? 0}</td><td class="num">${p.calc_longitud_m != null ? nf(p.calc_longitud_m, 1) : '—'}</td><td>${estadoCalculo(p)}</td>
        <td class="small">${p.calc_vanos != null ? `${p.calc_no_cumplen ? `<span style="color:var(--danger)">${p.calc_no_cumplen} vano(s) sin distancia</span>` : 'Distancias OK'}${p.calc_arrancamiento ? ` · ${p.calc_arrancamiento} arranc.` : ''} · ${p.calc_advertencias ?? 0} adv.` : '—'}</td><td class="num">${p.n_versiones}</td><td>${h((p.actualizado || '').replace('T', ' '))}</td>
        <td><button class="btn btn-small btn-soft" data-abrir="${p.id}">Abrir</button> <button class="btn btn-small" data-vers="${p.id}" title="Versiones guardadas">⎘</button> <button class="btn btn-small" data-arch="${p.id}" title="Archivar (deja de aparecer en la lista; no se borra)">🗄</button></td></tr>`).join('')}</tbody></table></div>`;
      $$('[data-abrir]', el).forEach((b) => b.onclick = () => abrirGuardado(b.dataset.abrir).catch((e) => toast(e.message, 'error')));
      $$('[data-vers]', el).forEach((b) => b.onclick = () => modalVersiones(b.dataset.vers));
      $$('[data-arch]', el).forEach((b) => b.onclick = async () => { if (!confirm('¿Archivar el proyecto? Deja de aparecer en la lista (no se borra).')) return; await almacen().archivar(b.dataset.arch); if (b.dataset.arch === S.meta.id) S.meta.id = null; C.ir('proyectos', true); });
    } catch (e) { const el = $('#lista-proy', vc); if (el) el.textContent = 'No se pudo cargar la lista: ' + e.message; }
  }
  async function modalVersiones(pid) {
    const v = await almacen().versiones(pid);
    const m = modal('Versiones guardadas', v.length ? `<div class="table-wrap"><table><thead><tr><th>#</th><th>Fecha</th><th>Comentario</th><th></th></tr></thead><tbody>${v.map((x) => `<tr><td>${x.id}</td><td>${h(x.fecha.replace('T', ' '))}</td><td>${h(x.comentario || '')}</td><td><button class="btn btn-small btn-soft" data-rest="${x.id}">Restaurar</button></td></tr>`).join('')}</tbody></table></div>` : '<p class="muted">Este proyecto no tiene versiones guardadas.</p>');
    $$('[data-rest]', m.root).forEach((b) => b.onclick = async () => {
      const ver = await almacen().version_obtener(pid, b.dataset.rest);
      cargarProyecto({ id: pid, datos: ver.datos }); m.cerrar();
      await guardarServidor(); toast(`Versión ${b.dataset.rest} restaurada (el estado anterior sigue en el historial).`, 'success'); C.ir('proyectos', true);
    });
  }
  async function asistenteNuevo() {
    let info = { departamentos: { Huila: [] } }, sist = { sistemas: [] };
    try { info = await rpc('municipios'); sist = await listaSistemas(); } catch (e) { toast(e.message, 'error'); }
    const muni = info.departamentos.Huila;
    const m = modal('Nuevo proyecto', `<div class="form-grid">
      <label class="field-group full"><span class="field-label">Nombre del proyecto</span><input class="input" id="np-nombre" placeholder="Ej. Red MT vereda El Caguán"></label>
      <label class="field-group full"><span class="field-label">Tipo de proyecto</span><select class="select" id="np-tipo">
        <option value="MT">Media tensión · postes hasta 34,5 kV (EH-RAA-004)</option>
        <option value="AT115">Alta tensión 115 kV · torres (familias A, B, C, D, 2A–2D, postes PS/PA/PT…)</option>
        <option value="AT230">Alta tensión 230 kV · torres (familia tipo GEB)</option></select>
        <span class="field-help">Cada tipo calcula por su cuenta, con sus propios parámetros, estructuras y resultados.</span></label>
      <label class="field-group full" id="np-serie-g" hidden><span class="field-label">Serie de torres</span><select class="select" id="np-serie"><option value="sencillo">Circuito sencillo (A, B, C, D)</option><option value="doble">Doble circuito (2A, 2B, 2C, 2D)</option><option value="postes">Postes doble circuito (PS, PA, PT)</option></select></label>
      <label class="field-group"><span class="field-label">Departamento</span><select class="select" id="np-dep"><option>Huila</option></select></label>
      <label class="field-group"><span class="field-label">Municipio</span><select class="select" id="np-mun">${muni.map((x) => `<option ${x === 'Neiva' ? 'selected' : ''}>${h(x)}</option>`).join('')}</select></label>
      <label class="field-group full"><span class="field-label">¿Qué tipo de coordenadas tiene?</span><select class="select" id="np-sis">${sist.sistemas.map((s) => `<option value="${s.codigo}">${h(s.nombre)}</option>`).join('')}<option value="DESCONOCIDO">No sé — que la app lo identifique al importar</option></select><span class="field-help">Se puede cambiar en cada importación. Los cálculos internos usan MAGNA-SIRGAS Origen Nacional.</span></label>
      <label class="field-group full" style="display:flex;gap:8px;align-items:center"><input type="checkbox" id="np-copiar"> <span class="small">Copiar los parámetros del proyecto actual (conductor, hipótesis, criterios). Si no, usa los valores por defecto EH-RAA-004. En ambos casos, las temperaturas de las hipótesis se llenan con el clima del municipio (IDEAM).</span></label>
      <p class="small muted full" style="margin:0">El proyecto nuevo empieza sin estructuras ni cálculo. El proyecto actual queda guardado con todo lo suyo.</p></div>`,
    '<button class="btn" data-x>Cancelar</button><button class="btn btn-primary" data-ok>Crear proyecto</button>');
    $('[data-x]', m.root).onclick = m.cerrar;
    // la serie de torres solo aplica a alta tensión
    const verSerie = () => { const g = $('#np-serie-g'), at = $('#np-tipo').value.startsWith('AT'); g.hidden = !at; g.style.display = at ? '' : 'none'; };
    $('#np-tipo').onchange = verSerie; verSerie();
    $('[data-ok]', m.root).onclick = async () => {
      const nombre = $('#np-nombre').value.trim(); if (!nombre) return toast('Escriba un nombre.', 'warn');
      const tipo = $('#np-tipo').value, serie = $('#np-serie').value;
      const sel = $('#np-sis');
      const meta = { departamento: $('#np-dep').value, municipio: $('#np-mun').value, sistema: sel.value, sistemaNombre: sel.selectedOptions[0].textContent };
      if (['WGS84', 'MAGNA_GEO', 'ORIGEN_NACIONAL'].includes(sel.value) || sel.value.startsWith('GK_') || sel.value.startsWith('UTM')) meta.sisEntrada = sel.value;
      const copiar = $('#np-copiar').checked; m.cerrar();
      await crearProyecto({ nombre, meta, copiarParametros: copiar, tipo, serie });
      toast(tipo.startsWith('AT') ? `Proyecto de alta tensión ${tipo.slice(2)} kV creado. Registre las torres: la familia sale sola del ángulo o la elige en la tabla.` : 'Proyecto creado. Registre o importe sus estructuras.', 'success');
      C.ir('datos', true);
    };
  }

  // ===================================================================== ASISTENTE DE IMPORTACIÓN
  async function aBase64(archivo) {
    return new Promise((ok, mal) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1]); r.onerror = mal; r.readAsDataURL(archivo); });
  }
  async function asistente(archivo) {
    if (!archivo) return;
    let leido;
    try {
      cargando('Leyendo archivo…');
      leido = await rpc('importar_leer', { nombre: archivo.name, contenido: await aBase64(archivo) });
      await listaSistemas(); cargando('');
    } catch (e) { cargando(''); return modal('No se pudo leer el archivo', `<p>${h(e.message)}</p>`); }
    const st = { tabla: leido.tabla, mapeo: { ...leido.mapeo }, sistema: leido.tabla.sistema_declarado || (S.meta.sistema !== 'DESCONOCIDO' ? S.meta.sistema : '') || '', orden: leido.tabla.linea?.length ? 'linea_kml' : 'archivo', georref: { metodo: 'helmert', puntos: [], tolerancia_m: 0.10 }, previa: null, excluir: true };
    const esOriginal = /\.(xlsx|xlsm|xls)$/i.test(archivo.name) && leido.tabla.columnas.some((c) => /coordenada en x/i.test(c)) && leido.tabla.columnas.some((c) => /vano|flecha/i.test(c));
    const m = modal(`Importar ${archivo.name}`, '<div id="asis"></div>', '<button class="btn" data-x>Cancelar</button><button class="btn btn-soft" id="asis-prev">Revisar</button><button class="btn btn-primary" id="asis-ok" disabled>Importar postes</button>');
    $('.modal', m.root).style.width = 'min(1000px, 100%)';
    $('[data-x]', m.root).onclick = m.cerrar;
    const cuerpo = $('#asis', m.root);
    const opcCol = (sel) => `<option value="">—</option>${st.tabla.columnas.map((c) => `<option ${c === sel ? 'selected' : ''}>${h(c)}</option>`).join('')}`;
    function pintar() {
      const s = sistemas.sistemas.find((x) => x.codigo === st.sistema);
      const geoCampos = !s ? ['lat', 'lon', 'este', 'norte'] : s.tipo === 'geografico' ? ['lat', 'lon'] : ['este', 'norte'];
      const campos = ['nombre', 'id', ...geoCampos, 'z', 'altura', 'tipo', 'conductor', 'obs'];
      const cand = st.previa?.candidatos || [];
      cuerpo.innerHTML = `
        ${esOriginal ? `<div class="adv-list" style="margin-bottom:12px"><li class="info">ⓘ <span>Este Excel parece del formato original (abscisa X + cota Y, sin coordenadas geográficas). <button class="btn btn-small btn-soft" id="asis-orig">Importar como abscisa y cota</button></span></li></div>` : ''}
        <div class="form-grid cols-3">
          <label class="field-group full"><span class="field-label">1. Sistema de coordenadas de los datos</span>
            <select class="select" id="asis-sis"><option value="">— Seleccione —</option>${sistemas.sistemas.map((x) => `<option value="${x.codigo}" ${x.codigo === st.sistema ? 'selected' : ''}>${h(x.nombre)}${x.epsg ? ` (EPSG:${x.epsg})` : ''}</option>`).join('')}</select>
            ${cand.length ? `<span class="field-help">Probable según los valores y la ubicación esperada (Huila): ${cand.slice(0, 3).map((c) => `<a href="#" data-cand="${c.codigo}" data-inv="${c.ejes_invertidos ? 1 : 0}"><b>${h(c.nombre)}</b>${c.ejes_invertidos ? ' con ejes invertidos' : ''} (a ${c.distancia_km} km)</a>`).join(' · ')}. Confirme usted el sistema.</span>` : '<span class="field-help">Pulse «Revisar» para que la app proponga candidatos; usted confirma.</span>'}
            ${s?.nota ? `<span class="field-help">${h(s.nota)}</span>` : ''}</label>
          ${campos.map((c) => `<label class="field-group"><span class="field-label">${h(leido.campos[c] || c)}</span><select class="select" data-campo="${c}">${opcCol(st.mapeo[c])}</select></label>`).join('')}
          <label class="field-group"><span class="field-label">Orden de los postes</span><select class="select" id="asis-orden">
            <option value="archivo" ${st.orden === 'archivo' ? 'selected' : ''}>Orden de las filas del archivo</option>
            <option value="nombre" ${st.orden === 'nombre' ? 'selected' : ''}>Por nombre (AP-1, AP-2…)</option>
            ${st.tabla.linea?.length ? `<option value="linea_kml" ${st.orden === 'linea_kml' ? 'selected' : ''}>Según la línea del KML</option>` : ''}</select></label>
        </div>
        ${s?.tipo === 'local' ? `<div class="card" style="margin-top:12px;box-shadow:none"><div class="section-head"><h3>Puntos de control (georreferenciación local)</h3><span class="muted small">≥ 2 Helmert / ≥ 3 afín; con un punto más se verifican residuales</span></div>
          <p class="small muted">Una línea por punto: <code>x_local; y_local; Este; Norte</code> en MAGNA-SIRGAS Origen Nacional, o <code>x_local; y_local; latitud; longitud</code>. No se ubica nada sin estos puntos.</p>
          <textarea class="textarea" id="asis-ctrl" style="min-height:90px" placeholder="1000; 5000; 4746445.11; 1881735.44">${h(st.ctrlTexto || '')}</textarea>
          <div class="form-grid cols-3" style="margin-top:8px"><label class="field-group"><span class="field-label">Método</span><select class="select" id="asis-met"><option value="helmert" ${st.georref.metodo === 'helmert' ? 'selected' : ''}>Helmert 2D (4 parámetros)</option><option value="afin" ${st.georref.metodo === 'afin' ? 'selected' : ''}>Afín (6 parámetros)</option></select></label>
          <label class="field-group"><span class="field-label">Tolerancia RMS (m)</span><input class="input" id="asis-tol" value="${st.georref.tolerancia_m}"></label></div></div>` : ''}
        <div id="asis-res" style="margin-top:14px"></div>`;
      $('#asis-sis', cuerpo).onchange = (e) => { st.sistema = e.target.value; leerMapeo(); pintar(); };
      $$('[data-campo]', cuerpo).forEach((el) => el.onchange = () => { st.mapeo[el.dataset.campo] = el.value || undefined; });
      $('#asis-orden', cuerpo).onchange = (e) => { st.orden = e.target.value; };
      $$('[data-cand]', cuerpo).forEach((a) => a.onclick = (ev) => {
        ev.preventDefault(); st.sistema = a.dataset.cand;
        if (a.dataset.inv === '1') { // intercambiar columnas
          const [k1, k2] = sistemas.sistemas.find((x) => x.codigo === st.sistema).tipo === 'geografico' ? ['lat', 'lon'] : ['este', 'norte'];
          const o1 = st.mapeo.lat || st.mapeo.este, o2 = st.mapeo.lon || st.mapeo.norte;
          delete st.mapeo.lat; delete st.mapeo.lon; delete st.mapeo.este; delete st.mapeo.norte;
          st.mapeo[k1] = o2; st.mapeo[k2] = o1;
        }
        pintar(); revisar();
      });
      const bo = $('#asis-orig', cuerpo); if (bo) bo.onclick = () => { m.cerrar(); C.importarExcel(archivo); };
      if (st.previa) pintarPrevia();
    }
    function leerMapeo() {
      // pasar columnas asignadas entre lat/lon y este/norte al cambiar de tipo de sistema
      const s = sistemas.sistemas.find((x) => x.codigo === st.sistema);
      if (!s) return;
      if (s.tipo === 'geografico' && !st.mapeo.lat && st.mapeo.este) { st.mapeo.lat = st.mapeo.este; st.mapeo.lon = st.mapeo.norte; }
      if (s.tipo !== 'geografico' && !st.mapeo.este && st.mapeo.lat) { st.mapeo.este = st.mapeo.lat; st.mapeo.norte = st.mapeo.lon; }
    }
    async function controles() {
      const txt = $('#asis-ctrl', cuerpo)?.value || ''; st.ctrlTexto = txt;
      st.georref.metodo = $('#asis-met', cuerpo)?.value || 'helmert';
      st.georref.tolerancia_m = num($('#asis-tol', cuerpo)?.value) || 0.10;
      const filas = txt.split(/\r?\n/).map((l) => l.split(/[;\t]/).map((x) => x.trim())).filter((f) => f.length >= 4);
      const pts = [];
      for (const [i, f] of filas.entries()) {
        const x = num(f[0]), y = num(f[1]);
        let E = num(f[2]), N = num(f[3]);
        if (Math.abs(E) <= 90 && Math.abs(N) <= 180) { // lat/lon → Origen Nacional
          const r = await rpc('geo_transformar', { sistema: 'WGS84', puntos: [{ u: f[2], v: f[3] }] }); E = r.puntos[0].E; N = r.puntos[0].N;
        }
        pts.push({ id: `C${i + 1}`, x, y, E, N });
      }
      st.georref.puntos = pts;
    }
    async function revisar() {
      const s = sistemas.sistemas.find((x) => x.codigo === st.sistema);
      try {
        if (s?.tipo === 'local') await controles();
        const mapeo = Object.fromEntries(Object.entries(st.mapeo).filter(([, v]) => v));
        st.previa = await S.motor.rpc('importar_previa', { tabla: st.tabla, mapeo, sistema: st.sistema || null, georref: s?.tipo === 'local' ? st.georref : null, orden: st.orden });
      } catch (e) { st.previa = { ok: false, errores: [e.message], postes: [], avisos: [], candidatos: [] }; }
      pintar();
    }
    function pintarPrevia() {
      const r = st.previa, el = $('#asis-res', cuerpo);
      const conErr = r.postes.filter((p) => p.errores?.length).length;
      const validos = r.postes.filter((p) => !p.errores?.length);
      el.innerHTML = `${(r.errores || []).length ? `<ul class="adv-list">${r.errores.map((e) => `<li class="err">✖ ${h(e)}</li>`).join('')}</ul>` : ''}
        ${(r.avisos || []).length ? `<ul class="adv-list" style="margin-top:8px">${r.avisos.map((e) => `<li>⚠ ${h(e)}</li>`).join('')}</ul>` : ''}
        ${r.georref ? `<p class="small"><b>Georreferenciación ${h(r.georref.metodo)}:</b> RMS ${nf(r.georref.rms_m, 4)} m${r.georref.escala ? ` · escala ${nf(r.georref.escala, 7)} · rotación ${nf(r.georref.rotacion_grados, 4)}°` : ''} · residuales: ${r.georref.residuales.map((x) => `${h(x.id)} ${nf(x.d, 3)} m`).join(', ')}</p>` : ''}
        ${r.postes.length ? `<div class="grid grid-2" style="margin-top:10px;align-items:start"><div class="table-wrap" style="max-height:300px"><table><thead><tr><th>#</th><th>Poste</th><th>Latitud</th><th>Longitud</th><th>Cota Z</th><th>Vano</th><th>Estado</th></tr></thead><tbody>${r.postes.map((p, i) => `<tr class="${p.errores?.length ? 'row-alert' : ''}"><td>${i + 1}</td><td><b>${h(p.nombre)}</b></td><td class="num">${p.lat != null ? p.lat.toFixed(7) : '—'}</td><td class="num">${p.lon != null ? p.lon.toFixed(7) : '—'}</td><td class="num">${p.z ?? '—'}</td><td class="num">${p.vano_previo_m != null ? nf(p.vano_previo_m, 1) : ''}</td><td>${p.errores?.length ? h(p.errores.join('; ')) : '✓'}</td></tr>`).join('')}</tbody></table></div>
          <div><div class="perfil-wrap" id="asis-mini" style="height:300px;border:1px solid var(--border)"></div><p class="small muted">Vista previa del trazado en el orden elegido · ${h(r.motor_geo || '')}</p></div></div>
          <label class="small" style="display:flex;gap:6px;align-items:center;margin-top:10px"><input type="checkbox" id="asis-excl" ${st.excluir ? 'checked' : ''}> Excluir las ${conErr} fila(s) con errores</label>
          <label class="small" style="display:flex;gap:6px;align-items:center;margin-top:6px"><input type="checkbox" id="asis-reempl" checked> Reemplazar los postes actuales del proyecto (${S.apoyos.length})</label>` : ''}`;
      if (r.postes.length) {
        const mini = new PlantaSVG($('#asis-mini', el), {});
        mini.setPostes(validos, -1, true);
        $('#asis-excl', el).onchange = (e) => { st.excluir = e.target.checked; habilitar(); };
      }
      habilitar();
      function habilitar() {
        const ok = r.postes.length && (st.excluir ? validos.length >= 1 : conErr === 0);
        $('#asis-ok', m.root).disabled = !ok;
      }
    }
    $('#asis-prev', m.root).onclick = revisar;
    $('#asis-ok', m.root).onclick = () => {
      const r = st.previa; if (!r) return;
      const nuevos = r.postes.filter((p) => !(st.excluir && p.errores?.length)).map((p) => {
        const { errores, fila, vano_previo_m, ...resto } = p; return resto;
      });
      const reemplazar = $('#asis-reempl', m.root)?.checked ?? true;
      cambiar(() => { S.apoyos = reemplazar ? nuevos : S.apoyos.concat(nuevos); }, 'importar');
      const s = sistemas.sistemas.find((x) => x.codigo === st.sistema);
      S.meta.sistema = st.sistema; S.meta.sistemaNombre = s?.nombre; S.meta.georref = r.georref || null;
      S.archivo = archivo.name; S.resultado = null; C.guardar(); programarGuardado();
      m.cerrar(); toast(`${nuevos.length} postes importados y ubicados.`, 'success');
      C.ir('datos', true); planta?.ajustar();
    };
    pintar(); revisar();
  }

  // ===================================================================== ESTRUCTURAS Y MAPA (una sola pestaña)
  // Tabla CRUD de estructuras (crear, leer, editar, eliminar, reordenar) enlazada al mapa:
  // cada fila registrada se dibuja de inmediato y lo que se haga en el mapa se ve en la tabla.
  const SIS_DEF = 'WGS84';
  const sisEntrada = () => S.meta.sisEntrada || SIS_DEF;
  function siguienteNombre() {
    const ult = S.apoyos[S.apoyos.length - 1];
    const pref = tramoActivo(S)?.prefijo || 'AP-';
    if (!ult || ult.compartida) return nombreUnico(`${pref}001`); // tramo nuevo o derivación recién creada
    const m = String(ult.nombre).match(/^(.*?)(\d+)(\D*)$/);
    if (!m) return nombreUnico(`AP-${String(S.apoyos.length + 1).padStart(3, '0')}`);
    return nombreUnico(`${m[1]}${String(+m[2] + 1).padStart(m[2].length, '0')}${m[3]}`);
  }
  // ---- poste: la altura de amarre depende de la altura del poste
  // altura del conductor más bajo: poste − empotramiento − distancia bajo la cima (de la estructura EH si tiene)
  // Distancia de la cima al conductor más bajo de cada circuito del poste i: cada circuito con SU estructura EH,
  // apiladas de arriba abajo (mismo criterio que multicircuito.apilar_circuitos en el motor Python)
  function bajosCircuitos(i) {
    const c = S.proyecto.criterios, a = S.apoyos[i] || {}, n = S.apoyos.length, ppal = c.nombre_circuito_principal || 'Circuito 1';
    const noms = S.apoyos.map((x) => String(x.nombre));
    const pres = [{ nombre: ppal, conf: +(c.amarre_bajo_cima_m ?? 0.7), d: a }];
    (S.proyecto.circuitos || []).forEach((x) => {
      if (x.activo === false) return;
      let i0 = x.desde ? noms.indexOf(String(x.desde)) : 0, i1 = x.hasta ? noms.indexOf(String(x.hasta)) : n - 1;
      if (i0 < 0 || i1 < 0) return; if (i0 > i1) [i0, i1] = [i1, i0];
      if (i >= i0 && i <= i1) pres.push({ nombre: x.nombre, conf: +x.bajo_cima_m, d: (a.circuitos_eh || {})[x.nombre] || {} });
    });
    const sep = +(c.separacion_min_circuitos_m ?? 1.2), out = {}; let prev = null;
    pres.map((q, k) => ({ ...q, k })).sort((p1, p2) => p1.conf - p2.conf || p1.k - p2.k).forEach((q) => {
      const bs = q.d.bajo_cima_m != null && q.d.bajo_cima_m !== '' ? +q.d.bajo_cima_m : null;
      let b;
      if (bs == null) b = q.conf;
      else {
        const al = q.d.fase_alta_cima_m != null && q.d.fase_alta_cima_m !== '' ? +q.d.fase_alta_cima_m : bs;
        let mt = q.d.montaje_m != null && q.d.montaje_m !== '' ? +q.d.montaje_m : null;
        if (mt == null) mt = prev == null ? 0 : Math.max(0, prev + sep - al);
        b = mt + bs;
      }
      out[q.nombre] = b; prev = prev == null ? b : Math.max(prev, b);
    });
    return out;
  }
  function amarreDePoste(L, a = null) {
    const c = S.proyecto.criterios; if (!L) return null;
    const i = a ? S.apoyos.indexOf(a) : -1;
    const bajo = i >= 0 ? bajosCircuitos(i)[c.nombre_circuito_principal || 'Circuito 1'] : (a?.bajo_cima_m != null ? +a.bajo_cima_m : (c.amarre_bajo_cima_m ?? 0.7));
    return +(L - ((c.empotramiento_coef ?? 0.1) * L + (c.empotramiento_base_m ?? 0.6)) - bajo).toFixed(2);
  }
  const posteEtiqueta = (a) => a.poste_altura ? `${a.poste_altura} m${a.poste_rotura ? ` · ${a.poste_rotura} kgf` : ''}` : '';
  function opcionesPoste(sel = '') {
    return `<option value="">— sin poste —</option>${(S.catPostes || []).map((p, k) => `<option value="${k}" ${sel === String(k) ? 'selected' : ''}>${h(p.nombre)}</option>`).join('')}`;
  }
  function vistaEstructuras() {
    const herr = [['mover', '✥ Mover', 'Arrastrar y seleccionar estructuras'], ['insertar', '⊕ Insertar', 'Clic sobre un vano para insertar una estructura'], ['agregar', '＋ Nueva', 'Clic en el mapa para agregar una estructura al final'], ['medir', '📏 Medir', 'Medir distancia geodésica']];
    return `<div class="page-head" style="margin-bottom:12px"><div><h1>Estructuras y mapa</h1><p>Registre cada estructura con sus coordenadas: se agrega a la tabla y se dibuja en el mapa al instante. Edite en la tabla o arrastre en el mapa; todo queda sincronizado.</p></div>
      <div class="actions"><button class="btn btn-primary" id="dm-perfil" title="Cotas Z y perfil del terreno desde Google o un modelo de elevación gratuito">⛰ Perfil del terreno</button><button class="btn btn-primary" id="dm-topo" title="Subir la topografía (shapefile): malla de puntos DEM o curvas de nivel. Reemplaza las cotas de Google/SRTM">🗺 Subir topografía</button><button class="btn" data-act="importar" title="Estructuras del DISEÑO desde Excel, CSV, KML/KMZ o topografía">⇪ Importar archivo</button><button class="btn" id="dm-infra-subir" title="KMZ/KML de redes, postes o predios EXISTENTES: solo se ven en el mapa (se encienden y apagan como en Google Earth); no son estructuras del diseño ni sacan perfil">🗂 Subir KMZ/KML existente</button><button class="btn" id="dm-pegar">⎘ Pegar varias</button><button class="btn" id="m-kmz">⇩ KMZ</button><button class="btn" data-act="kml3d" title="Diseño 3D para Google Earth (requiere cálculo)">⇩ Google Earth 3D</button><button class="btn" data-act="cad-dxf" title="Planta y 3D para AutoCAD (requiere cálculo)">⇩ DXF planta+3D</button><button class="btn" id="m-html" title="Mapa satelital en un solo archivo HTML (Folium/Leaflet, gratis)">⇩ Mapa HTML</button></div></div>
      <div class="dm-layout">
        <div class="dm-izq">
          ${tarjetaTramos()}
          ${esAT(S) ? '' : tarjetaCircuitosPoste(S, h)}
          <div class="card dm-form-card">
            <div class="dm-masiva"><div><b>📥 Registro masivo</b><span class="small muted"> · Excel con columnas <b>Name</b>, <b>Latitud</b>, <b>Longitud</b>. ${esAT(S) ? 'Se registran con torre automática (por ángulo).' : 'Se registran como poste de 14 m · 750 kgf.'}</span></div>
              <div class="actions"><button type="button" class="btn btn-primary btn-small" id="f-excel-btn">📥 Cargar estructuras desde Excel</button><button type="button" class="btn btn-small btn-soft" id="f-excel-plantilla">⇩ Plantilla</button></div>
              <input type="file" id="f-excel" accept=".xlsx,.xlsm,.xls,.csv" hidden></div>
            <div class="section-head"><h2>Registrar estructura</h2>
              <select class="select" id="f-sis" title="Sistema en que escribe las coordenadas" style="width:auto;max-width:100%"><option value="WGS84">Latitud / longitud (GPS)</option></select></div>
            <form id="f-nueva" class="dm-form" autocomplete="off">
              <label class="field-group"><span class="field-label">Estructura</span><input class="input" name="nombre" value="${h(siguienteNombre())}" required></label>
              <label class="field-group"><span class="field-label" id="f-e1">Latitud</span><input class="input" name="u" placeholder="2.927222 o 2°55'38&quot;N" required></label>
              <label class="field-group"><span class="field-label" id="f-e2">Longitud</span><input class="input" name="v" placeholder="-75.281944 o 75°16'55&quot;W" required></label>
              <label class="field-group"><span class="field-label">Cota Z (m)</span><input class="input" name="z" inputmode="decimal" placeholder="opcional"></label>
              ${esAT(S) ? `<label class="field-group"><span class="field-label">Torre ${h(nivelAT(S))} kV</span><select class="select" name="torre">${opcionesTorre(S, S.meta.torreDef ?? '', h)}</select></label>
              <label class="field-group"><span class="field-label">Pata</span><select class="select" name="pata">${opcionesPata(S, S.meta.torreDef, 0)}</select></label>`
    : `<label class="field-group"><span class="field-label">Poste</span><select class="select" name="poste">${opcionesPoste(S.meta.posteDef ?? '')}</select></label>`}
              <label class="field-group"><span class="field-label">Tipo</span><select class="select" name="tipo"><option value="S">Suspensión</option><option value="R" ${S.apoyos.length ? '' : 'selected'}>Retención</option></select></label>
              <button class="btn btn-primary dm-agregar" type="submit">＋ Agregar</button>
            </form>
            ${esAT(S) ? '<div class="at-form-prev" id="f-torre-prev"></div>' : ''}
            <p class="small muted" style="margin:6px 0 0">Enter = agregar y seguir con la siguiente. Coordenadas en decimal o grados-minutos-segundos. ${esAT(S) ? 'Torre en «Auto»: la familia sale del ángulo de deflexión al calcular; la altura que cuenta es la fase más baja de la torre más su pata.' : 'La altura de amarre sale de la altura del poste; los templetes se agregan en la tabla (⚓) solo donde se necesiten.'}</p>
          </div>
          <div id="dm-avisos"></div>
          <div class="card" style="margin-top:12px"><div class="section-head"><h2>Estructuras <span class="badge" id="dm-n">${S.apoyos.length}</span></h2>
            <span class="small muted" id="dm-resumen"></span><button class="btn btn-small btn-peligro" id="dm-borrar-todo" title="Eliminar todas las estructuras de este proyecto (antes se guarda una versión para poder recuperarlas)" ${S.apoyos.length ? '' : 'disabled'}>🗑 Eliminar todas</button></div>
            <div id="dm-tabla"></div></div>
          <div class="card" style="margin-top:12px"><div class="section-head"><h3>Perfil del terreno <span class="badge" id="dm-nter">${S.terreno.length} puntos</span></h3>
            <div class="actions"><button class="btn btn-small btn-primary" id="dm-perfil2">⛰ Obtener del mapa</button><button class="btn btn-small btn-soft" id="dm-curvas" title="Topografía en shapefile: curvas de nivel o modelo de puntos DEM (.shp + .dbf + .prj, o un .zip con ellos)">🗺 Topografía (SHP)</button><button class="btn btn-small btn-soft" id="btn-pegar-terreno">⎘ Pegar topografía</button></div>
            <input type="file" id="f-curvas" accept=".shp,.dbf,.prj,.zip,.cpg,.shx" multiple hidden></div>
            <p class="muted small" style="margin:0" id="dm-ter-info"></p></div>
        </div>
        <div class="dm-der">
          <div class="mapa-toolbar card">
            <div class="tool-grupo">${herr.map(([k, t, ay]) => `<button class="tool ${S.mapaModo === k ? 'active' : ''}" data-modo="${k}" title="${ay}">${t}</button>`).join('')}</div>
            <div class="tool-grupo"><button class="tool" id="m-undo" title="Deshacer (Ctrl+Z)">↶</button><button class="tool" id="m-redo" title="Rehacer (Ctrl+Y)">↷</button><button class="tool" id="m-fit" title="Ajustar vista">⤢</button>
              <label class="tool chk" title="Etiquetas"><input type="checkbox" id="m-etq" ${S.capas.etiquetas ? 'checked' : ''}> Nombres</label><label class="tool chk" title="Coordenadas"><input type="checkbox" id="m-coord" ${S.capas.coords ? 'checked' : ''}> Coord.</label>
              <button class="tool ${infra.abierto ? 'active' : ''}" id="m-infra" title="Capas KMZ/KML de infraestructura existente (encender y apagar, como en Google Earth)">🗂 Capas <span class="badge" id="m-infra-n">${infra.capas.length}</span></button>
              <select class="select" id="m-motor" style="width:auto"><option value="leaflet">Satélite gratis</option><option value="google">Google Maps</option><option value="planta">Planta sin fondo</option></select></div>
          </div>
          <div class="card mapa-card"><div class="mapa-cont dm-mapa" id="mapa-cont"></div>
            <aside class="infra-panel" id="infra-panel" ${infra.abierto ? '' : 'hidden'}></aside>
            <input type="file" id="f-infra" accept=".kmz,.kml" multiple hidden></div>
        </div>
      </div>`;
  }

  // ------------------------------------------------------------- tramos de la red
  function tarjetaTramos() {
    iniciarTramos(S); volcar(S);
    const t = tramoActivo(S), red = hayRed(S);
    const padre = t.deriva ? tramoPorId(S, t.deriva.tramo) : null;
    const arr = padre ? (padre.apoyos || []).find((a) => a.id === t.deriva.apoyo) : null;
    const chips = S.tramos.map((x) => `<button class="tramo-chip ${x.id === S.tramoId ? 'on' : ''}" ${x.id === S.tramoId ? 'disabled' : `data-tramo="${h(x.id)}"`} title="${x.id === S.tramoId ? 'Tramo abierto' : 'Abrir este tramo'}"><span class="tramo-dot" style="background:${colorTramo(S, x)}"></span>${x.deriva ? '↳ ' : ''}${h(x.nombre)} <small>${(x.apoyos || []).length}</small></button>`).join('');
    return `<div class="card tramos-card"><div class="section-head"><h3>${red ? `Red de ${S.tramos.length} tramos` : 'Tramos de la red'}</h3>
        <div class="actions"><button class="btn btn-small btn-soft" id="tr-deriv" title="Una derivación (ramal) que sale de una estructura de un tramo; el poste de arranque es compartido y suma las cargas de los dos tramos">↳ Derivación</button><button class="btn btn-small btn-soft" id="tr-nuevo" title="Otra línea independiente, en otro sitio, dentro del mismo proyecto">＋ Red nueva</button></div></div>
      ${red ? `<div class="tramos-lista">${chips}</div>
      <div class="tramo-info small"><span>Abierto: <b>${h(t.nombre)}</b> · ${h(resumenCirc(circDe(S.proyecto)))}${padre ? ` · arranca en <b>${h(arr?.nombre || '—')}</b> de «${h(padre.nombre)}»` : ''}${t.deriva?.huerfana ? ' · <span style="color:var(--danger)">la estructura de arranque ya no existe</span>' : ''}</span>
        <span class="actions"><button class="btn btn-small" id="tr-editar">✎ Tramo</button><button class="btn btn-small btn-peligro" id="tr-quitar">🗑 Quitar tramo</button></span></div>`
    : '<p class="small muted" style="margin:0">Una red puede tener <b>derivaciones</b> (ramales que salen de una estructura, como las raíces) y <b>redes independientes</b> en otros sitios. Cada tramo tiene su tabla, su perfil y su cálculo; al calcular se calculan todos y en el poste compartido se suman las cargas.</p>'}</div>`;
  }
  const fmtKv = (v) => (+v).toLocaleString('es-CO', { maximumFractionDigits: 2 });
  const resumenCirc = (c) => [`${fmtKv(c.criterios.tension_kv)} kV ${c.conductor?.nombre || ''}`, ...(c.circuitos || []).filter((x) => x.activo !== false).map((x) => `${fmtKv(x.tension_kv)} kV ${x.conductor?.nombre || ''}`)].join(' + ');
  /** Circuitos del tramo `t` presentes en su estructura j: el principal (i = -1) y los adicionales que pasan por ahí. */
  function circuitosEn(t, j) {
    const c = circTramo(S, t), noms = (t.apoyos || []).map((a) => String(a.nombre)), n = noms.length;
    const idx = (v, def) => (v ? (noms.indexOf(String(v)) >= 0 ? noms.indexOf(String(v)) : def) : def);
    const out = [{ i: -1, nombre: c.criterios.nombre_circuito_principal || 'Circuito 1', kv: +c.criterios.tension_kv, fases: +c.criterios.n_fases || 3,
      bajo: +(c.criterios.amarre_bajo_cima_m ?? 0.7), conductor: c.conductor, completo: true }];
    (c.circuitos || []).forEach((x, k) => {
      if (x.activo === false) return;
      const i0 = idx(x.desde, 0), i1 = idx(x.hasta, n - 1);
      if (j >= i0 && j <= i1) out.push({ i: k, nombre: x.nombre, kv: +x.tension_kv, fases: +x.n_fases || 3, bajo: +x.bajo_cima_m, conductor: x.conductor,
        completo: i0 === 0 && i1 === n - 1, x });
    });
    return out;
  }
  const conductorOpts = (sel) => `<option value="">Igual al del tramo abierto (${h(S.proyecto.conductor?.nombre || '')})</option>${Object.keys(S.conductores || {}).map((k) => `<option ${sel === k ? 'selected' : ''}>${h(k)}</option>`).join('')}`;
  const conductorDe = (v) => (v && S.conductores?.[v] ? C.clon(S.conductores[v]) : null);
  function crearTramo(datos, primero = null) {
    volcar(S);
    const id = nuevoIdTramo(S);
    S.tramos.push({ id, apoyos: primero ? [primero] : [], terreno: [], terrenoMeta: null, resultado: null, desactualizado: false, calculado: null, ...datos });
    activar(S, id);
    S.mapaModo = 'agregar';
    C.marcarCambio(); C.ir('datos', true);
  }
  function nuevoTramo() {
    const k = S.tramos.filter((t) => !t.deriva).length + 1;
    const m = modal('Red nueva (independiente)', `<p class="small muted">Otra línea del mismo proyecto en otro sitio: tiene su propia tabla de estructuras, su perfil del terreno y su cálculo. Comparte los parámetros del proyecto; puede llevar otro conductor.</p>
      <div class="grid grid-2"><label class="field-group"><span class="field-label">Nombre</span><input class="input" id="tr-n" value="Red ${k}"></label>
      <label class="field-group"><span class="field-label">Prefijo de las estructuras</span><input class="input" id="tr-p" value="R${k}-"></label></div>
      <label class="field-group"><span class="field-label">Conductor</span><select class="select" id="tr-c">${conductorOpts('')}</select></label>
      <p class="small muted">Empieza con un solo circuito (el principal del tramo abierto). Después puede agregarle más en «Circuitos en los postes».</p>`,
    '<button class="btn" data-x>Cancelar</button><button class="btn btn-primary" data-ok>Crear y empezar a ubicar</button>');
    $('[data-x]', m.root).onclick = m.cerrar;
    $('[data-ok]', m.root).onclick = () => {
      const nombre = $('#tr-n', m.root).value.trim() || `Red ${k}`;
      const prefijo = $('#tr-p', m.root).value.trim(), conductor = conductorDe($('#tr-c', m.root).value);
      const circ = circDe(S.proyecto); circ.circuitos = []; if (conductor) circ.conductor = conductor;
      m.cerrar(); crearTramo({ nombre, prefijo, circ, deriva: null });
      toast(`«${nombre}» creada. Toque el mapa para ubicar sus estructuras (＋ Nueva está activa) o regístrelas en el formulario.`, 'success');
    };
  }
  function nuevaDerivacion(i = null) {
    volcar(S);
    const k = S.tramos.filter((t) => t.deriva).length + 1;
    const conApoyos = S.tramos.filter((t) => (t.apoyos || []).length);
    if (!conApoyos.length) return toast('Primero registre las estructuras de la línea de la que sale la derivación.', 'warn');
    const tIni = (S.apoyos.length ? S.tramoId : conApoyos[0].id);
    const iIni = i ?? (S.sel >= 0 ? S.sel : 0);
    const m = modal('Nueva derivación', `<p class="small muted">Un ramal que sale de una estructura existente. Esa estructura es el <b>mismo poste</b> en los dos tramos: se mueve y se edita en el tramo de origen y, al calcular, se verifica con las cargas de los dos.</p>
      <div class="grid grid-2"><label class="field-group"><span class="field-label">Sale del tramo</span><select class="select" id="dv-t">${conApoyos.map((t) => `<option value="${h(t.id)}" ${t.id === tIni ? 'selected' : ''}>${h(t.nombre)}</option>`).join('')}</select></label>
      <label class="field-group"><span class="field-label">En la estructura</span><select class="select" id="dv-a"></select></label>
      <label class="field-group"><span class="field-label">Nombre de la derivación</span><input class="input" id="dv-n" value="Derivación ${k}"></label>
      <label class="field-group"><span class="field-label">Prefijo de sus estructuras</span><input class="input" id="dv-p" value="D${k}-"></label></div>
      <div id="dv-circ"></div>`,
    '<button class="btn" data-x>Cancelar</button><button class="btn btn-primary" data-ok>Crear y empezar a ubicar</button>');
    // ¿qué circuitos se derivan? (en una línea con varios circuitos no siempre se van todos)
    let presentes = [];
    const pintarCirc = () => {
      const t = tramoPorId(S, $('#dv-t', m.root).value), j = +$('#dv-a', m.root).value;
      presentes = esAT(S) ? [] : circuitosEn(t, j);
      const caja = $('#dv-circ', m.root);
      if (presentes.length < 2) { caja.innerHTML = presentes.length ? `<p class="small muted">Se deriva ${h(presentes[0].nombre)} (${fmtKv(presentes[0].kv)} kV) y sigue también por la línea.</p>` : ''; return; }
      caja.innerHTML = `<div class="field-label" style="margin-top:6px">¿Qué circuitos se derivan aquí?</div>
        <div class="table-wrap"><table class="dv-circ"><thead><tr><th>Se deriva</th><th>Circuito</th><th>En la línea de origen</th></tr></thead><tbody>
        ${presentes.map((c, q) => `<tr><td><input type="checkbox" data-dq="${q}" ${q === 0 ? 'checked' : ''} aria-label="Derivar ${h(c.nombre)}"></td>
          <td><b>${h(c.nombre)}</b><div class="small muted">${fmtKv(c.kv)} kV · ${c.fases}φ · ${h(c.conductor?.nombre || '')}</div></td>
          <td><select class="select" data-sq="${q}" ${q === 0 ? '' : 'disabled'}><option value="sigue">Sigue también derecho</option><option value="sale">Deja la línea aquí</option></select></td></tr>`).join('')}
        </tbody></table></div>
        <p class="small muted" style="margin:4px 0 0">Los que no se derivan siguen derecho por la línea. Para que dos circuitos se deriven en sitios distintos, cree una derivación en cada estructura.</p>`;
      $$('[data-dq]', caja).forEach((ch) => ch.onchange = () => { $(`[data-sq="${ch.dataset.dq}"]`, caja).disabled = !ch.checked; });
    };
    const llenar = () => {
      const t = tramoPorId(S, $('#dv-t', m.root).value);
      $('#dv-a', m.root).innerHTML = (t.apoyos || []).map((a, j) => `<option value="${j}" ${t.id === tIni && j === iIni ? 'selected' : ''}>${h(a.nombre)}${a.compartida ? ' (arranque)' : ''}</option>`).join('');
      pintarCirc();
    };
    $('#dv-t', m.root).onchange = llenar; $('#dv-a', m.root).onchange = pintarCirc; llenar();
    $('[data-x]', m.root).onclick = m.cerrar;
    $('[data-ok]', m.root).onclick = () => {
      const padre = tramoPorId(S, $('#dv-t', m.root).value), src = padre.apoyos[+$('#dv-a', m.root).value];
      if (!src) return;
      if (!src.id) src.id = nuevoId();
      const nombre = $('#dv-n', m.root).value.trim() || `Derivación ${k}`;
      const prefijo = $('#dv-p', m.root).value.trim(); // antes de cerrar el modal
      // circuitos elegidos (con uno solo se deriva ese y sigue)
      const elegidos = presentes.length < 2 ? presentes.map((c) => ({ ...c, sale: false }))
        : presentes.map((c, q) => ({ ...c, deriva: $(`[data-dq="${q}"]`, m.root).checked, sale: $(`[data-sq="${q}"]`, m.root).value === 'sale' })).filter((c) => c.deriva);
      if (presentes.length >= 2 && !elegidos.length) return toast('Marque al menos un circuito que se derive.', 'warn');
      const primero = { ...C.clon(src), id: nuevoId(), tipo: 'R', bloqueado: true, compartida: { tramo: padre.id, nombre: padre.nombre } };
      delete primero.pos_original;
      m.cerrar();
      const avisos = presentes.length ? ajustarOrigen(padre, src, elegidos.filter((c) => c.sale)) : [];
      const circ = esAT(S) ? circTramo(S, padre) : circDerivacion(elegidos.length ? elegidos : presentes.slice(0, 1));
      if (esAT(S)) circ.circuitos = [];
      crearTramo({ nombre, prefijo, circ: C.clon(circ), deriva: { tramo: padre.id, apoyo: src.id } }, primero);
      toast(`«${nombre}» sale de ${src.nombre}${elegidos.length && presentes.length > 1 ? ` con ${elegidos.map((c) => c.nombre).join(' y ')}` : ''}. Toque el mapa para ubicar sus estructuras (＋ Nueva está activa).`, 'success');
      avisos.forEach((a) => toast(a, 'warn'));
    };
  }
  /** Circuitos de la derivación: el primero elegido es su principal; los demás, adicionales en todo el tramo. */
  function circDerivacion(lista) {
    const [p0, ...resto] = lista;
    return { conductor: C.clon(p0.conductor), criterios: { tension_kv: p0.kv, n_fases: p0.fases, amarre_bajo_cima_m: p0.bajo, nombre_circuito_principal: p0.nombre },
      circuitos: resto.map((c) => ({ ...(c.x ? C.clon(c.x) : {}), nombre: c.nombre, tension_kv: c.kv, n_fases: c.fases, conductor: C.clon(c.conductor), bajo_cima_m: c.bajo,
        desde: '', hasta: '', activo: true, peso_herrajes_kgf: c.x?.peso_herrajes_kgf ?? 40, long_cadena_aisladores_m: c.x?.long_cadena_aisladores_m ?? 0 })) };
  }
  /** En la línea de origen, los circuitos que «dejan la línea» terminan en la estructura de la derivación. */
  function ajustarOrigen(padre, src, salen) {
    if (!salen.length) return [];
    const activo = padre.id === S.tramoId;
    const c = activo ? circDe(S.proyecto) : C.clon(circTramo(S, padre));
    const avisos = [];
    for (const x of salen.filter((y) => y.i >= 0)) c.circuitos[x.i].hasta = src.nombre;
    if (salen.some((y) => y.i === -1)) {
      // el principal recorre todo el tramo: lo reemplaza un circuito que también vaya por toda la línea y siga
      const k = c.circuitos.findIndex((x, q) => x.activo !== false && !x.desde && !x.hasta && !salen.some((y) => y.i === q));
      if (k < 0) avisos.push(`${c.criterios.nombre_circuito_principal || 'El circuito principal'} sigue por «${padre.nombre}»: no hay otro circuito en toda la línea que lo reemplace después de ${src.nombre}.`);
      else {
        const nuevo = c.circuitos[k], viejo = c.criterios;
        c.circuitos[k] = { ...C.clon(nuevo), nombre: viejo.nombre_circuito_principal || 'Circuito 1', tension_kv: viejo.tension_kv, n_fases: viejo.n_fases,
          conductor: C.clon(c.conductor), bajo_cima_m: viejo.amarre_bajo_cima_m ?? 0.7, desde: '', hasta: src.nombre };
        c.conductor = C.clon(nuevo.conductor);
        c.criterios = { tension_kv: nuevo.tension_kv, n_fases: nuevo.n_fases, amarre_bajo_cima_m: nuevo.bajo_cima_m, nombre_circuito_principal: nuevo.nombre };
        avisos.push(`En «${padre.nombre}», ${nuevo.nombre} pasa a ser el circuito principal (va por toda la línea) y ${viejo.nombre_circuito_principal || 'Circuito 1'} termina en ${src.nombre}.`);
      }
    }
    if (activo) { S.proyecto.conductor = c.conductor; Object.assign(S.proyecto.criterios, c.criterios); S.proyecto.circuitos = c.circuitos; }
    else padre.circ = c;
    return avisos;
  }
  function editarTramo() {
    const t = tramoActivo(S);
    const m = modal(`Tramo «${t.nombre}»`, `<div class="grid grid-2"><label class="field-group"><span class="field-label">Nombre</span><input class="input" id="te-n" value="${h(t.nombre)}"></label>
      <label class="field-group"><span class="field-label">Prefijo de las estructuras nuevas</span><input class="input" id="te-p" value="${h(t.prefijo || '')}"></label></div>
      <p class="small muted">Circuitos de este tramo: ${h(resumenCirc(circDe(S.proyecto)))}. Se cambian en la tarjeta «Circuitos en los postes» (cada tramo tiene los suyos). Las hipótesis y criterios son los del proyecto.</p>`,
    '<button class="btn" data-x>Cancelar</button><button class="btn btn-primary" data-ok>Guardar</button>');
    $('[data-x]', m.root).onclick = m.cerrar;
    $('[data-ok]', m.root).onclick = () => {
      t.nombre = $('#te-n', m.root).value.trim() || t.nombre; t.prefijo = $('#te-p', m.root).value.trim();
      S.tramos.forEach((x) => { if (x.deriva?.tramo === t.id && x.apoyos?.[0]?.compartida) x.apoyos[0].compartida.nombre = t.nombre; });
      m.cerrar(); C.marcarCambio(); C.ir('datos', true); toast('Tramo actualizado.', 'success');
    };
  }
  async function quitarTramo() {
    const t = tramoActivo(S); if (!hayRed(S)) return;
    const hijos = S.tramos.filter((x) => x.deriva?.tramo === t.id);
    const ok = await confirmar(`¿Quitar el tramo «${t.nombre}»?`, `<p>Se quita <b>${h(t.nombre)}</b> con sus <b>${S.apoyos.length}</b> estructuras, su perfil y su cálculo. Los demás tramos no cambian${hijos.length ? `; ${hijos.map((x) => `«${h(x.nombre)}»`).join(', ')} queda(n) como red independiente (su poste de arranque se conserva)` : ''}.</p>
      <p class="small muted">Antes se guarda una <b>versión</b> del proyecto para poder recuperarlo (Proyectos → ⎘ Versiones).</p>`, 'Sí, quitar el tramo');
    if (!ok) return;
    try { if (almacen()) { await guardarServidor(); if (S.meta.id) await almacen().version(S.meta.id, `Antes de quitar el tramo ${t.nombre}`); } } catch (e) { console.warn('Versión de respaldo:', e.message); }
    volcar(S);
    for (const x of hijos) { x.deriva = null; const a0 = x.apoyos?.[0]; if (a0) { delete a0.compartida; a0.bloqueado = false; } }
    S.tramos = S.tramos.filter((x) => x.id !== t.id);
    // se abre el primero que queda, sin volcar el tramo quitado
    const sig = S.tramos[0], csig = circTramo(S, sig); S.tramoId = sig.id; ponerCirc(S, csig);
    S.apoyos = sig.apoyos || []; S.terreno = sig.terreno || []; S.meta.terreno = sig.terrenoMeta ?? null; S.resultado = sig.resultado || null;
    S.desactualizado = !!sig.desactualizado; S.calculado = sig.calculado || null; S.hist = sig.hist || { pila: [], futuro: [] }; S.sel = -1; S.pagina = sig.pagina || 0;
    C.marcarCambio(); C.ir('datos', true); toast(`Tramo «${t.nombre}» quitado.`, 'success');
  }
  function otrosTramos() {
    if (!hayRed(S)) return [];
    sincronizar(S);
    return S.tramos.filter((t) => t.id !== S.tramoId && (t.apoyos || []).length).map((t) => ({ id: t.id, nombre: t.nombre, color: colorTramo(S, t), postes: t.apoyos }));
  }

  // poste de la tabla: lista desplegable del catálogo; la rotura y el peso se llenan solos
  function indicePoste(a) {
    return (S.catPostes || []).findIndex((c) => Math.abs(c.altura - (+a.poste_altura)) < 0.01 && Math.abs(c.rotura - (+a.poste_rotura)) < 0.5);
  }
  function selectPoste(a) {
    const k = a.poste_altura ? indicePoste(a) : -2;
    const propio = a.poste_altura && k < 0;
    return `<select class="sel-poste" data-poste title="Elija el poste: la rotura y el peso se ponen solos">
      <option value="" ${k === -2 ? 'selected' : ''}>—</option>
      ${(S.catPostes || []).map((p, j) => `<option value="${j}" ${j === k ? 'selected' : ''}>${h(p.altura)} m · ${h(p.rotura)}</option>`).join('')}
      ${propio ? `<option value="propio" selected>${h(a.poste_altura)} m · ${a.poste_rotura ? `${h(a.poste_rotura)} (otro)` : 'elija rotura'}</option>` : ''}
      <option value="otro">Otro…</option></select>`;
  }
  function posteOtro(i) {
    const a = S.apoyos[i];
    const m = modal(`Poste de ${a.nombre}`, `<p class="small muted">Para un poste que no está en la lista.</p><div class="form-grid cols-3">
      <label class="field-group"><span class="field-label">Altura (m)</span><input class="input" id="po-l" inputmode="decimal" value="${h(a.poste_altura ?? '')}"></label>
      <label class="field-group"><span class="field-label">Rotura (kgf)</span><input class="input" id="po-r" inputmode="decimal" value="${h(a.poste_rotura ?? '')}"></label>
      <label class="field-group"><span class="field-label">Peso (kg)</span><input class="input" id="po-p" inputmode="decimal" value="${h(a.poste_peso ?? '')}" placeholder="opcional"></label></div>`,
    '<button class="btn" data-x>Cancelar</button><button class="btn btn-primary" data-ok>Guardar</button>');
    $('[data-x]', m.root).onclick = () => { m.cerrar(); pintarTabla(); };
    $('[data-ok]', m.root).onclick = () => {
      const L = num($('#po-l', m.root).value), Rr = num($('#po-r', m.root).value), P = num($('#po-p', m.root).value);
      if (!(L > 0) || !(Rr > 0)) return toast('Escriba la altura y la rotura del poste.', 'warn');
      m.cerrar();
      cambiar(() => Object.assign(S.apoyos[i], { poste_altura: L, poste_rotura: Rr, poste_peso: P > 0 ? P : null }), 'poste');
    };
  }
  function elegirPoste(i, v) {
    if (v === 'otro') return posteOtro(i);
    if (v === 'propio') return;
    const c = v === '' ? null : (S.catPostes || [])[+v];
    cambiar(() => Object.assign(S.apoyos[i], c ? { poste_altura: c.altura, poste_rotura: c.rotura, poste_peso: c.peso ?? null }
      : { poste_altura: null, poste_rotura: null, poste_peso: null }), 'poste');
    if (c) toast(`${S.apoyos[i].nombre}: poste ${c.altura} m · rotura ${c.rotura} kgf · peso ${c.peso ?? '—'} kg.`, 'success');
  }
  function pesoCat(a) {
    const p = (S.catPostes || []).find((c) => Math.abs(c.altura - (+a.poste_altura)) < 0.01 && Math.abs(c.rotura - (+a.poste_rotura)) < 0.5);
    return p ? p.peso : null;
  }
  // Estructura normalizada de Electrohuila para el poste i (buscador con filtros y miniaturas)
  async function elegirEstructura(i) {
    const cat = await cargarCatalogo();
    if (!cat.estructuras?.length) return toast('No se encontró el catálogo web/estructuras_eh.json. Ejecute estructuras_eh/construir_catalogo.py.', 'error');
    abrirSelector(C, i, {
      onElegir: (e, todas) => cambiar(() => {
        const poner = (a) => {
          if (!e) { Object.assign(a, { estructura: null, estructura_id: null, bajo_cima_m: null, cadena_m: null, guarda_eh: null, guarda_cima_m: null, fase_alta_cima_m: null, n_guardas_eh: null, n_postes: null, funcion_eh: null, estructura2: null, estructura2_id: null, bajo_cima2_m: null }); return; }
          Object.assign(a, geometriaGuardaEH(e)); // cable de guarda y fase más alta de la lámina
          a.estructura = e.codigo; a.estructura_id = e.id;
          if (e.tipo) a.tipo = e.tipo;
          // altura real del conductor más bajo según la estructura (EH)
          a.bajo_cima_m = e.geometria ? e.geometria.bajo_cima_m : null;
          a.cadena_m = e.cadena_m || 0;
        };
        poner(S.apoyos[i]);
        let n = 1;
        if (e && todas) S.apoyos.forEach((a, k) => { if (k !== i && !a.estructura) { poner(a); n++; } });
        const np = e ? Math.max((e.geometria?.postes || []).length, 1) : 1;
        toast(e ? `${e.codigo} asignada a ${n} estructura(s)${e.tipo ? ` · tipo ${e.tipo === 'R' ? 'retención' : 'suspensión'}` : ''}${np > 1 ? ` · lleva ${np} postes (en ${np === 2 ? 'H' : 'triple'}): se calcula con los ${np}` : ''}${e.funcion === 'Terminal' ? ' · para una retención con dos terminales use «＋ 2.ª terminal»' : ''}.` : 'Estructura quitada.', 'success');
      }, 'estructura EH'),
    });
  }
  // Estructura EH de un circuito ADICIONAL en el poste i (p. ej. 34,5 kV arriba y 13,8 kV abajo en el mismo poste)
  async function elegirEstructuraCircuito(i, nombre) {
    await cargarCatalogo();
    const cx = (S.proyecto.circuitos || []).find((x) => x.nombre === nombre); if (!cx) return;
    const noms = S.apoyos.map((x) => String(x.nombre)), n = S.apoyos.length;
    let i0 = cx.desde ? noms.indexOf(String(cx.desde)) : 0, i1 = cx.hasta ? noms.indexOf(String(cx.hasta)) : n - 1; if (i0 > i1) [i0, i1] = [i1, i0];
    const d0 = (S.apoyos[i].circuitos_eh || {})[nombre] || {};
    abrirSelector(C, i, {
      kv: +cx.tension_kv, actual: d0.estructura || null, actualId: d0.estructura_id || null,
      titulo: `Estructura de ${nombre} (${fmtKv(cx.tension_kv)} kV) · ${S.apoyos[i].nombre}`,
      onElegir: (e, todas) => cambiar(() => {
        const poner = (a) => {
          a.circuitos_eh = { ...(a.circuitos_eh || {}) };
          if (!e) { delete a.circuitos_eh[nombre]; return; }
          const g = geometriaGuardaEH(e);
          a.circuitos_eh[nombre] = { estructura: e.codigo, estructura_id: e.id, bajo_cima_m: e.geometria ? e.geometria.bajo_cima_m : null,
            fase_alta_cima_m: g.fase_alta_cima_m, cadena_m: e.cadena_m || 0, montaje_m: d0.montaje_m ?? null };
        };
        poner(S.apoyos[i]);
        let k = 1;
        if (e && todas) S.apoyos.forEach((a, j) => { if (j !== i && j >= i0 && j <= i1 && !(a.circuitos_eh || {})[nombre]) { poner(a); k++; } });
        toast(e ? `${nombre}: ${e.codigo} asignada a ${k} estructura(s). Se monta debajo (o encima) del otro circuito según el orden de Parámetros → Circuitos, con ${nf(S.proyecto.criterios.separacion_min_circuitos_m ?? 1.2, 2)} m de separación.` : `${nombre}: estructura quitada.`, 'success');
      }, `estructura EH de ${nombre}`),
    });
  }
  // retención armada con DOS estructuras terminales (una por cada lado del poste)
  async function elegirSegunda(i) {
    await cargarCatalogo();
    const a0 = S.apoyos[i];
    abrirSelector(C, i, {
      funcion: 'Terminal', titulo: `Segunda estructura terminal · ${a0.nombre}`,
      onElegir: (e) => cambiar(() => {
        const a = S.apoyos[i];
        if (!e) { Object.assign(a, { estructura2: null, estructura2_id: null, bajo_cima2_m: null }); return toast('Segunda terminal quitada.', 'success'); }
        Object.assign(a, { estructura2: e.codigo, estructura2_id: e.id, bajo_cima2_m: e.geometria ? e.geometria.bajo_cima_m : null, tipo: 'R' });
        toast(`${a.nombre}: retención con dos terminales (${a.estructura} + ${e.codigo}). Cada lado se amarra en su terminal y corta la sección de tendido.`, 'success');
      }, 'segunda terminal'),
    });
  }
  // Torre de alta tensión para la estructura i (buscador con imágenes de los planos de familias)
  function elegirTorre(i) {
    abrirSelectorAT(C, i, {
      deflexion,
      onElegir: (cod, pata, todas, nivel) => cambiar(() => {
        if (nivel && nivel !== nivelAT(S)) { // torre del otro nivel: el proyecto pasa a ese catálogo
          aplicarAT(S, C.clon, nivel);
          const cods = new Set(catalogoAT(S).map((t) => t.codigo));
          S.apoyos.forEach((a) => { if (a.torre && !cods.has(a.torre)) a.torre = ''; });
          toast(`Proyecto en ${nivel} kV.`, 'success');
        }
        const tt = torreAT(S, cod);
        const poner = (a) => { a.torre = cod || ''; a.pata = cod ? pata : 0; if (tt) a.tipo = tt.funcion === 'S' ? 'S' : 'R'; };
        poner(S.apoyos[i]);
        let k = 1;
        if (todas) S.apoyos.forEach((a, j) => { if (j !== i && !a.torre) { poner(a); k++; } });
        toast(cod ? `${cod}${pata ? ` + pata ${String(pata).replace('.', ',')} m` : ''} asignada a ${k} estructura(s).` : `${k} estructura(s) en «Auto» (torre por ángulo).`, 'success');
      }, 'torre AT'),
    });
  }
  function modalTempletes(i) {
    const p = S.apoyos[i]; if (!p) return;
    let filas = C.clon(p.templetes || []);
    const amarre = p.poste_altura ? amarreDePoste(+p.poste_altura, p) : p.altura;
    const cables = S.catCables || [];
    const m = modal(`Templetes · ${p.nombre}`, '<div id="tp-cuerpo"></div>', '<button class="btn" data-x>Cancelar</button><button class="btn btn-primary" data-ok>Guardar</button>');
    const pintar = () => {
      $('#tp-cuerpo', m.root).innerHTML = `<p class="small muted">Agregue templetes solo si la estructura los necesita (terminales, ángulos, retenciones o postes que no resisten solos). Se suponen orientados contra la resultante de las cargas. La app verifica la tensión del cable y le avisa en <b>Resultados → Postes y templetes</b> si el poste requiere templete.</p>
      ${filas.length ? `<div class="table-wrap"><table class="grid-edit"><thead><tr><th>Cant.</th><th>Cable</th><th>Rotura (kgf)</th><th>Distancia al anclaje (m)</th><th>Altura en el poste (m)</th><th></th></tr></thead><tbody>
        ${filas.map((t, k) => `<tr data-k="${k}"><td><input data-c="cantidad" inputmode="numeric" value="${h(t.cantidad ?? 1)}" style="width:52px"></td>
          <td><select data-c="cable"><option value="">— elija —</option>${cables.map((c) => `<option ${c.nombre === t.cable ? 'selected' : ''}>${h(c.nombre)}</option>`).join('')}</select></td>
          <td><input data-c="rotura_kgf" inputmode="decimal" value="${h(t.rotura_kgf ?? '')}" style="width:80px"></td>
          <td><input data-c="distancia_m" inputmode="decimal" placeholder="${amarre ? nf(amarre / 2, 1) : ''}" value="${h(t.distancia_m ?? '')}" style="width:80px"></td>
          <td><input data-c="altura_m" inputmode="decimal" placeholder="${amarre ? nf(amarre, 2) : ''}" value="${h(t.altura_m ?? '')}" style="width:80px"></td>
          <td><button class="del" data-q="${k}" title="Quitar">✕</button></td></tr>`).join('')}</tbody></table></div>`
        : '<div class="empty" style="padding:16px"><h3>Sin templetes</h3><p>Esta estructura no tiene templetes.</p></div>'}
      <button class="btn btn-small btn-soft" id="tp-add" style="margin-top:10px">＋ Agregar templete</button>
      <p class="small muted" style="margin-top:8px">Vacíos: distancia al anclaje = ½ de la altura; altura en el poste = altura de amarre (${amarre ? nf(amarre, 2) + ' m' : 'sin poste'}).</p>`;
      $$('[data-c]', m.root).forEach((el) => el.onchange = () => {
        const k = +el.closest('tr').dataset.k, c = el.dataset.c;
        if (c === 'cable') { filas[k].cable = el.value; const cat = cables.find((x) => x.nombre === el.value); if (cat) filas[k].rotura_kgf = cat.rotura; return pintar(); }
        const n = num(el.value); filas[k][c] = Number.isNaN(n) ? null : n;
      });
      $$('[data-q]', m.root).forEach((b) => b.onclick = () => { filas.splice(+b.dataset.q, 1); pintar(); });
      $('#tp-add', m.root).onclick = () => { const c = cables.find((x) => x.nombre.startsWith('3/8" alta')) || cables[0]; filas.push({ cantidad: 1, cable: c?.nombre || '', rotura_kgf: c?.rotura ?? null, distancia_m: null, altura_m: null }); pintar(); };
    };
    pintar();
    $('[data-x]', m.root).onclick = m.cerrar;
    $('[data-ok]', m.root).onclick = () => {
      const limpias = filas.filter((t) => (+t.cantidad || 0) > 0);
      if (limpias.some((t) => !t.rotura_kgf)) return toast('Indique el cable o la carga de rotura de cada templete.', 'warn');
      m.cerrar();
      cambiar(() => { S.apoyos[i].templetes = limpias; }, 'templetes');
      toast(limpias.length ? `Templetes de ${p.nombre} guardados.` : `${p.nombre} sin templetes.`, 'success');
    };
  }
  const firmaTrazado = () => S.apoyos.map((a) => `${(+a.lat).toFixed(7)},${(+a.lon).toFixed(7)}`).join(';');
  function pintarAvisos() {
    const el = $('#dm-avisos'); if (!el) return;
    const sinZ = S.apoyos.filter((a) => a.z == null).length, ter = S.meta.terreno;
    const viejo = ter && S.terreno.length && ter.firma !== firmaTrazado();
    const items = [];
    if (S.apoyos.length >= 2 && sinZ) items.push(`<li>⚠ <span>${sinZ} estructura(s) sin cota Z. Pulse <b>⛰ Perfil del terreno</b> para sacar las cotas y el perfil desde las coordenadas.</span></li>`);
    if (viejo) items.push(`<li>⚠ <span>Movió, agregó o quitó estructuras después de obtener el perfil del terreno. Vuelva a pulsar <b>⛰ Perfil del terreno</b> para actualizarlo.</span></li>`);
    el.innerHTML = items.length ? `<ul class="adv-list" style="margin-top:12px">${items.join('')}</ul>` : '';
    const nt = $('#dm-nter'); if (nt) nt.textContent = `${S.terreno.length} puntos`;
    const info = $('#dm-ter-info');
    if (info) info.innerHTML = S.terreno.length
      ? (ter?.topografia ? `Fuente: <b>${h(ter.fuente)}</b> · ${h((ter.fecha || '').replace('T', ' ').slice(0, 16))} · ${h(ter.detalle || '')}. Topografía del proyecto: «Obtener del mapa» no la reemplaza a menos que lo pida.`
        : ter ? `Fuente: <b>${h(FUENTES[ter.fuente] || ter.fuente)}</b> · ${h((ter.fecha || '').replace('T', ' ').slice(0, 16))} · un punto cada ${nf(ter.paso, 1)} m. Las cotas son estimadas: reemplácelas por topografía para planos definitivos.` : 'Perfil de topografía pegado manualmente.')
      : 'Sin perfil del terreno: se supondrá terreno recto entre las cotas de las estructuras. Use <b>⛰ Obtener del mapa</b> para sacarlo de las coordenadas, o cargue su <b>🗺 Topografía (SHP)</b>: curvas de nivel o modelo de puntos.';
  }
  function pintarTabla() {
    pintarAvisos();
    const el = $('#dm-tabla'); if (!el) return;
    const act = document.activeElement, foco = el.contains(act) && act.dataset.k ? { i: act.closest('tr')?.dataset.i, k: act.dataset.k } : null;
    const n = S.apoyos.length;
    $('#dm-n').textContent = n;
    const chip = $('.tramo-chip.on small'); if (chip) chip.textContent = n;
    const bt = $('#dm-borrar-todo'); if (bt) bt.disabled = !n;
    const sinZ = S.apoyos.filter((a) => a.z == null).length;
    let total = 0; for (let k = 1; k < n; k++) { const a = S.apoyos[k - 1], b = S.apoyos[k]; if (a.E != null && b.E != null) total += Math.hypot(b.E - a.E, b.N - a.N); }
    $('#dm-resumen').innerHTML = n ? `${nf(total, 1)} m en planta${sinZ ? ` · <span style="color:var(--danger)">${sinZ} sin cota Z</span>` : ''}` : '';
    if (!n) {
      el.innerHTML = '<div class="empty" style="padding:22px"><div class="big">📍</div><h3>Aún no hay estructuras</h3><p>Escriba las coordenadas de la primera estructura arriba, importe un archivo (Excel, CSV, KML/KMZ) o active <b>＋ Nueva</b> y toque el mapa.</p></div>';
      return;
    }
    // circuitos presentes en cada estructura (por tramos desde–hasta)
    const nombres = S.apoyos.map((a) => String(a.nombre));
    const circs = (S.proyecto.circuitos || []).filter((c) => c.activo !== false).map((c) => {
      let i0 = c.desde ? nombres.indexOf(String(c.desde)) : 0, i1 = c.hasta ? nombres.indexOf(String(c.hasta)) : n - 1;
      if (i0 > i1) [i0, i1] = [i1, i0];
      return { nombre: c.nombre, kv: +c.tension_kv, i0, i1 };
    }).filter((c) => c.i0 >= 0 && c.i1 >= 0);
    const ppal = S.proyecto.criterios.nombre_circuito_principal || 'Circuito 1';
    const AT = esAT(S);
    const celdaCirc = (i) => {
      const a = S.apoyos[i], aqui = circs.filter((c) => i >= c.i0 && i <= c.i1), bj = bajosCircuitos(i);
      const L = +a.poste_altura || 0, e = L ? (S.proyecto.criterios.empotramiento_coef ?? 0.1) * L + (S.proyecto.criterios.empotramiento_base_m ?? 0.6) : 0;
      const alt = (nom) => (L && bj[nom] != null ? ` · amarre ${nf(L - e - bj[nom], 2)} m` : '');
      const btns = aqui.map((c) => { const d = (a.circuitos_eh || {})[c.nombre]; return `<button class="eh-btn ehc ${d?.estructura ? 'con' : ''}" data-a="ehc" data-c="${h(c.nombre)}" title="${h(`${c.nombre} (${fmtKv(c.kv)} kV): ${d?.estructura ? `estructura ${d.estructura}` : `sin estructura EH (se usa ${nf(bj[c.nombre] ?? 0, 2)} m bajo la cima)`}${alt(c.nombre)} · clic para elegir su estructura`)}">${h(fmtKv(c.kv))} kV: ${d?.estructura ? h(String(d.estructura).replace(/^EH[-–\s]*/i, '')) : 'Elegir…'}</button>`; }).join('');
      return `<td class="small" title="${h([ppal, ...aqui.map((c) => c.nombre)].join(' · '))}"><div class="poste-cel">${btns || `<span class="badge">1</span>`}</div></td>`;
    };
    const filas = S.apoyos.map((a, i) => {
      const prev = S.apoyos[i - 1];
      const vano = prev && prev.E != null && a.E != null ? nf(Math.hypot(a.E - prev.E, a.N - prev.N), 1) : '—';
      const bl = a.bloqueado ? 'disabled' : '';
      const hijos = a.id && hayRed(S) ? derivacionesDe(S, S.tramoId, a.id) : [];
      return `<tr data-i="${i}" class="${i === S.sel ? 'row-actual' : ''} ${a.z == null ? 'row-warn' : ''} ${a.compartida ? 'row-compartida' : ''}">
        <td class="idx">${i + 1}</td>
        <td><div class="nombre-cel">${a.compartida ? `<span class="badge tramo-badge" title="Poste compartido: es la estructura ${h(a.nombre)} de «${h(a.compartida.nombre)}». Se mueve y se edita allá; aquí se suman las cargas de los dos tramos.">🔗</span>` : ''}<input class="name" data-k="nombre" value="${h(a.nombre)}">${hijos.map((t) => `<button class="badge tramo-badge" data-tramo="${h(t.id)}" style="border-color:${colorTramo(S, t)}" title="De aquí sale la derivación «${h(t.nombre)}» (clic para abrirla)">↳ ${h(t.nombre)}</button>`).join('')}</div></td>
        <td><input data-k="lat" value="${h(a.lat != null ? (+a.lat).toFixed(6) : '')}" title="${h(a.lat ?? '')}" ${bl}></td>
        <td><input data-k="lon" value="${h(a.lon != null ? (+a.lon).toFixed(6) : '')}" title="${h(a.lon ?? '')}" ${bl}></td>
        <td><input data-k="z" inputmode="decimal" placeholder="sin dato" value="${h(a.z ?? '')}" title="${h(a.z_fuente || '')}"></td>
        ${AT ? (() => { const fb = faseBajaAT(S, a, i), t = torreAT(S, a.torre); const cod = a.torre || fb?.cod || torreAutoJS(S, deflexion(S.apoyos, i) ?? 0, i === 0 || i === n - 1, a.tipo === 'R'); return `<td><button class="eh-btn at-btn ${a.torre ? 'con' : ''}" data-a="torre" title="${h(t ? `${t.codigo} · ${t.descripcion} · H ${t.H} m · clic para cambiar` : `Automática por el ángulo${cod ? ` (${cod})` : ''} · clic para elegir con imágenes`)}">${cod ? `<img src="${imgTorre(S, cod)}" alt="" loading="lazy">` : ''}${a.torre ? h(a.torre) : `Auto${cod ? ` · ${h(cod)}` : ''}`}</button></td>
        <td><select data-k="pata" ${t && !t.patas ? 'disabled' : ''}>${opcionesPata(S, a.torre || fb?.cod, a.pata || 0)}</select></td>
        <td class="num muted small" title="Fase más baja de la torre + pata (gobierna la distancia al terreno)">${fb ? (fb.auto ? `<i>${nf(fb.valor, 2)}</i>` : nf(fb.valor, 2)) : '—'}</td>
        <td><select data-k="tipo" title="En «Auto», Ret. en tangente da una torre de retención (anticascada)"><option value="S" ${a.tipo !== 'R' ? 'selected' : ''}>Susp.</option><option value="R" ${a.tipo === 'R' ? 'selected' : ''}>Ret.</option></select></td>`; })() : `
        <td><div class="poste-cel">${selectPoste(a)}${(+a.n_postes || 1) > 1 ? `<span class="badge badge-blue" title="La estructura ${h(a.estructura || '')} lleva ${a.n_postes} postes (${a.n_postes === 2 ? 'en H' : 'triple'}): la carga de trabajo es ${a.n_postes} × la del poste">×${a.n_postes}</span>` : ''}</div></td>
        <td class="num" title="Carga de rotura del poste elegido${(+a.n_postes || 1) > 1 ? ` (la estructura lleva ${a.n_postes} postes)` : ''}">${a.poste_rotura != null ? `${(+a.n_postes || 1) > 1 ? `${a.n_postes} × ` : ''}${h(nf(a.poste_rotura, 0))}` : '<span class="muted">—</span>'}</td>
        <td class="num" title="${a.poste_peso != null ? 'Peso del poste' : 'Peso de catálogo'}">${a.poste_peso != null ? h(nf(a.poste_peso, 0)) : (pesoCat(a) != null ? `<span class="muted">${h(nf(pesoCat(a), 0))}</span>` : '<span class="muted">—</span>')}</td>
        <td class="num muted small" title="Conductor más bajo = poste − empotramiento − ${a.bajo_cima_m != null ? `${a.bajo_cima_m} m (estructura ${a.estructura})` : `${S.proyecto.criterios.amarre_bajo_cima_m ?? 0.7} m`}">${a.poste_altura ? nf(amarreDePoste(+a.poste_altura, a), 2) : (a.altura != null ? `<i>${nf(a.altura, 2)}</i>` : '—')}</td>
        <td><select data-k="tipo"><option value="S" ${a.tipo !== 'R' ? 'selected' : ''}>Susp.</option><option value="R" ${a.tipo === 'R' ? 'selected' : ''}>Ret.</option></select></td>
        <td><button class="eh-btn ${a.estructura ? 'con' : ''}" data-a="eh" title="${h(a.estructura ? `${a.estructura}${S.proyecto.guarda?.activo && a.guarda_eh === false ? ' · NO trae cable de guarda: se supone bayoneta' : ''} · clic para cambiar` : 'Elegir la estructura normalizada de Electrohuila')}">${a.estructura ? h(String(a.estructura).replace(/^EH[-–\s]*/i, '')) : 'Elegir…'}${S.proyecto.guarda?.activo && a.estructura && a.guarda_eh === false ? ' ⚠' : ''}</button>${a.estructura && (a.funcion_eh === 'Terminal' || a.estructura2) ? `<button class="eh-btn eh2 ${a.estructura2 ? 'con' : ''}" data-a="eh2" title="${a.estructura2 ? `Retención con dos terminales: ${h(a.estructura)} + ${h(a.estructura2)} · clic para cambiar o quitar` : 'Agregar una segunda estructura terminal para formar una retención (una terminal por cada lado)'}">${a.estructura2 ? `+ ${h(String(a.estructura2).replace(/^EH[-–\s]*/i, ''))}` : '＋ 2.ª terminal'}</button>` : ''}</td>
        <td><button class="tpl ${(a.templetes || []).length ? 'con' : ''}" data-a="tpl" title="Templetes de esta estructura">${(a.templetes || []).reduce((s, t) => s + (+t.cantidad || 0), 0) ? `⚓ ${(a.templetes || []).reduce((s, t) => s + (+t.cantidad || 0), 0)}` : '＋'}</button></td>
        ${circs.length ? celdaCirc(i) : ''}`}<td class="num muted small">${vano}</td>
        <td class="dm-acc">${a.compartida ? `<button class="del" data-tramo="${h(a.compartida.tramo)}" title="Abrir «${h(a.compartida.nombre)}», donde se edita este poste">🔗 ${h(a.compartida.nombre)}</button>` : `<button class="del" data-a="deriv" title="Nueva derivación (ramal) desde esta estructura">↳</button><button class="del" data-a="sube" title="Mover antes" ${i === 0 || S.apoyos[i - 1]?.compartida ? 'disabled' : ''}>↑</button>`}${a.compartida ? '' : `<button class="del" data-a="baja" title="Mover después" ${i === n - 1 ? 'disabled' : ''}>↓</button><button class="del" data-a="bloq" title="${a.bloqueado ? 'Desbloquear' : 'Bloquear coordenadas'}">${a.bloqueado ? '🔒' : '🔓'}</button><button class="del" data-a="del" title="Eliminar" ${bl}>✕</button>${a.pos_original ? '<button class="del" data-a="rest" title="Volver a la posición original (antes de moverla en el mapa)">↺</button>' : ''}`}</td></tr>`;
    }).join('');
    el.innerHTML = `<div class="table-wrap dm-tabla-wrap"><table class="grid-edit"><thead><tr><th>#</th><th>${AT ? 'Torre N.º' : 'NO. CIRCUITO'}</th><th>Latitud</th><th>Longitud</th><th>Cota Z (m)</th>${AT ? `<th title="Torre del catálogo ${h(nivelAT(S))} kV («Auto» = por el ángulo de deflexión)">Torre</th><th title="Pata de extensión">Pata</th><th title="Fase más baja + pata">Fase baja (m)</th><th>Tipo</th>` : `<th title="Elija el poste de la lista: altura · rotura">Poste (m · kgf)</th><th title="Carga de rotura del poste">Rotura (kgf)</th><th>Peso (kg)</th><th title="Calculada desde el poste">Amarre (m)</th><th>Tipo</th><th title="Estructura normalizada de Electrohuila">Estructura EH</th><th>Templetes</th>${circs.length ? '<th title="Circuitos que lleva la estructura (Parámetros → Circuitos)">Circ.</th>' : ''}`}<th>Vano (m)</th><th></th></tr></thead><tbody>${filas}</tbody></table></div>`;
    // poste de arranque de una derivación: se edita en su tramo de origen (aquí solo la estructura EH propia)
    $$('tr.row-compartida [data-k], tr.row-compartida [data-poste], tr.row-compartida [data-a="torre"], tr.row-compartida [data-a="tpl"]', el).forEach((x) => { x.disabled = true; });
    $$('select[data-poste]', el).forEach((sel) => sel.addEventListener('change', () => elegirPoste(+sel.closest('tr').dataset.i, sel.value)));
    $$('[data-tramo]', el).forEach((b) => b.onclick = (ev) => { ev.stopPropagation(); C.cambiarTramo(b.dataset.tramo); });
    $$('input[data-k], select[data-k]', el).forEach((inp) => inp.addEventListener('change', () => editarCampo(+inp.closest('tr').dataset.i, inp.dataset.k, inp.value)));
    $$('tbody tr', el).forEach((tr) => tr.addEventListener('focusin', () => seleccionar(+tr.dataset.i, true, false)));
    $$('[data-a]', el).forEach((b) => b.onclick = () => {
      const i = +b.closest('tr').dataset.i;
      if (b.dataset.a === 'del') return eliminar(i);
      if (b.dataset.a === 'deriv') return nuevaDerivacion(i);
      if (b.dataset.a === 'eh2') return elegirSegunda(i);
      if (b.dataset.a === 'tpl') return modalTempletes(i);
      if (b.dataset.a === 'eh') return elegirEstructura(i);
      if (b.dataset.a === 'ehc') return elegirEstructuraCircuito(i, b.dataset.c);
      if (b.dataset.a === 'torre') return elegirTorre(i);
      if (b.dataset.a === 'rest') return restaurarPosicion(i);
      if (b.dataset.a === 'bloq') return cambiar(() => { S.apoyos[i].bloqueado = !S.apoyos[i].bloqueado; }, 'bloqueo');
      const j = b.dataset.a === 'sube' ? i - 1 : i + 1;
      cambiar(() => { [S.apoyos[j], S.apoyos[i]] = [S.apoyos[i], S.apoyos[j]]; S.sel = j; }, 'reordenar');
    });
    if (foco) { const x = el.querySelector(`tr[data-i="${foco.i}"] [data-k="${foco.k}"]`); if (x) x.focus(); }
  }
  function seleccionar(i, enMapa = true, enTabla = true) {
    if (S.sel === i) return;
    S.sel = i;
    if (enMapa) { planta?.setPostes(S.apoyos, S.sel); if (i >= 0) planta?.enfocar?.(i); }
    $$('#dm-tabla tbody tr').forEach((tr) => tr.classList.toggle('row-actual', +tr.dataset.i === i));
    if (enTabla && i >= 0) $(`#dm-tabla tr[data-i="${i}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  async function prepararFormulario(vc) {
    const sel = $('#f-sis', vc), f = $('#f-nueva', vc);
    try {
      const lista = (await listaSistemas()).sistemas.filter((s) => s.tipo !== 'local');
      sel.innerHTML = lista.map((s) => `<option value="${s.codigo}">${h(s.nombre)}</option>`).join('');
    } catch { /* sin motor: solo lat/lon */ }
    sel.value = sisEntrada(); if (!sel.value) sel.value = SIS_DEF;
    const ejes = () => {
      const geo = ['WGS84', 'MAGNA_GEO'].includes(sel.value);
      $('#f-e1', vc).textContent = geo ? 'Latitud' : 'Este (m)'; $('#f-e2', vc).textContent = geo ? 'Longitud' : 'Norte (m)';
      f.u.placeholder = geo ? "2.927222 o 2°55'38\"N" : 'p. ej. 4746440.15'; f.v.placeholder = geo ? "-75.281944 o 75°16'55\"W" : 'p. ej. 1881726.85';
    };
    sel.onchange = () => { S.meta.sisEntrada = sel.value; C.guardar(); ejes(); };
    const prevTorre = () => {
      const el = $('#f-torre-prev', vc); if (!el) return;
      const t = torreAT(S, f.torre.value);
      el.innerHTML = t ? `<img src="${imgTorre(S, t.codigo)}" alt="${h(t.codigo)}" title="Ver grande"><span><b>${h(t.codigo)}</b> · ${h(t.descripcion)} · H ${nf(t.H, 1)} m · fase baja ${nf(t.fase_baja, 1)} m · ángulo hasta ${nf(t.ang_max)}°</span>`
        : '<span>Torre automática: la familia sale del ángulo de deflexión al calcular. En la tabla, el botón de cada estructura abre el buscador con las imágenes de las torres.</span>';
      const im = $('img', el); if (im) im.onclick = () => { const m = modal(t.codigo, `<div style="text-align:center;background:#fff"><img src="${imgTorre(S, t.codigo)}" style="max-width:100%;max-height:70vh"></div>`, '<button class="btn" data-x>Cerrar</button>'); $('[data-x]', m.root).onclick = m.cerrar; };
    };
    if (f.torre) { f.torre.onchange = () => { f.pata.innerHTML = opcionesPata(S, f.torre.value, f.pata.value); prevTorre(); }; prevTorre(); }
    ejes();
    f.onsubmit = async (e) => {
      e.preventDefault();
      const d = Object.fromEntries(new FormData(f));
      try {
        const nuevo = await crearEstructura(d, sel.value);
        cambiar(() => { S.apoyos.push(nuevo); S.sel = S.apoyos.length - 1; }, 'agregar');
        planta?.ajustar?.(); // muestra toda la línea con la nueva estructura
        if (f.poste) S.meta.posteDef = f.poste.value; if (f.torre) S.meta.torreDef = f.torre.value; C.guardar();
        f.nombre.value = siguienteNombre(); f.u.value = ''; f.v.value = ''; f.z.value = ''; f.tipo.value = 'S';
        f.u.focus();
        toast(`${nuevo.nombre} registrada y dibujada en el mapa.`, 'success');
      } catch (err) { toast(err.message, 'error'); }
    };
  }
  async function crearEstructura(d, sistema, base = null) {
    if (!String(d.u ?? '').trim() || !String(d.v ?? '').trim()) throw new Error('Escriba las dos coordenadas.');
    const r = await rpc('geo_transformar', { sistema, puntos: [{ u: String(d.u).trim(), v: String(d.v).trim() }] });
    const q = r.puntos[0]; if (!q.ok) throw new Error(`${d.nombre || 'Estructura'}: ${q.error}`);
    const z = num(d.z ?? ''), alt = num(d.altura ?? '');
    const cat = d.poste !== undefined && d.poste !== '' ? (S.catPostes || [])[+d.poste] : null;
    const pL = cat ? cat.altura : num(d.poste_altura ?? ''), pR = cat ? cat.rotura : num(d.poste_rotura ?? ''), pP = cat ? null : num(d.poste_peso ?? '');
    for (const [v, n] of [[pL, 'Altura del poste'], [pR, 'Carga de rotura'], [pP, 'Peso del poste']]) if (Number.isNaN(v)) throw new Error(`${n} no numérica.`);
    if (Number.isNaN(z)) throw new Error(`Cota Z no numérica: «${d.z}»`);
    if (Number.isNaN(alt)) throw new Error(`Altura no numérica: «${d.altura}»`);
    const nombre = String(d.nombre || '').trim() || siguienteNombre();
    if (S.apoyos.some((a) => String(a.nombre) === nombre) || base?.has(nombre)) throw new Error(`Ya existe la estructura «${nombre}».`);
    if (esAT(S)) {
      const tor = String(d.torre ?? '').trim().toUpperCase(), pata = num(d.pata ?? '') || 0;
      if (tor && !torreAT(S, tor)) throw new Error(`${nombre}: la torre «${tor}» no existe en el catálogo ${nivelAT(S)} kV.`);
      return { id: nuevoId(), nombre, lat: +q.lat.toFixed(9), lon: +q.lon.toFixed(9), E: +q.E.toFixed(4), N: +q.N.toFixed(4),
        z: z ?? null, z_fuente: z != null ? 'manual' : null, altura: null, torre: tor, pata: Number.isNaN(pata) ? 0 : pata,
        tipo: String(d.tipo || 'S').toUpperCase().startsWith('R') ? 'R' : 'S', bloqueado: false,
        orig: { sistema, u: String(d.u).trim(), v: String(d.v).trim(), nota: 'registrada en la tabla' } };
    }
    return { id: nuevoId(), nombre, lat: +q.lat.toFixed(9), lon: +q.lon.toFixed(9), E: +q.E.toFixed(4), N: +q.N.toFixed(4),
      z: z ?? null, z_fuente: z != null ? 'manual' : null, altura: pL ? null : (alt ?? null),
      poste_altura: pL ?? null, poste_rotura: pR ?? null, poste_peso: pP ?? null, templetes: [], tipo: String(d.tipo || 'S').toUpperCase().startsWith('R') ? 'R' : 'S',
      bloqueado: false, orig: { sistema, u: String(d.u).trim(), v: String(d.v).trim(), nota: 'registrada en la tabla' } };
  }
  function pegarVarias() {
    const sis = sisEntrada();
    const m = modal('Pegar varias estructuras',
      `<p class="muted small">Copie las filas desde Excel y péguelas. Columnas: <b>Estructura, ${['WGS84', 'MAGNA_GEO'].includes(sis) ? 'Latitud, Longitud' : 'Este, Norte'}</b> [, Cota Z] ${esAT(S) ? '[, Torre (p. ej. A3; vacío = automática)] [, Pata (m)]' : '[, Altura poste (m)] [, Carga rotura (kgf)] [, Peso (kg)] [, Tipo R/S]'}. Sistema: el elegido en «Registrar estructura». Se agregan al final.</p>
       <textarea class="textarea" id="dm-txt" placeholder="AP-001\t2.927222\t-75.281944\t440.2\t12\t750\t\tR\nAP-002\t2.928100\t-75.281000\t441.0\t12\t510\t\tS"></textarea>`,
      '<button class="btn" data-x>Cancelar</button><button class="btn btn-primary" data-ok>Agregar</button>');
    $('[data-x]', m.root).onclick = m.cerrar;
    setTimeout(() => $('#dm-txt').focus(), 50);
    $('[data-ok]', m.root).onclick = async () => {
      const lineas = $('#dm-txt').value.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      const sep = (l) => (l.includes('\t') ? l.split('\t') : l.split(';')).map((x) => x.trim());
      const nuevos = [], errores = [], usados = new Set();
      for (const [k, l] of lineas.entries()) {
        const c = sep(l);
        if (k === 0 && /estructura|poste|nombre|apoyo/i.test(c[0]) && Number.isNaN(num(c[1]))) continue; // encabezado
        try { const p = await crearEstructura(esAT(S) ? { nombre: c[0], u: c[1], v: c[2], z: c[3] ?? '', torre: c[4] ?? '', pata: c[5] ?? '' } : { nombre: c[0], u: c[1], v: c[2], z: c[3] ?? '', poste_altura: c[4] ?? '', poste_rotura: c[5] ?? '', poste_peso: c[6] ?? '', tipo: c[7] || 'S' }, sis, usados); usados.add(p.nombre); nuevos.push(p); }
        catch (e) { errores.push(`Fila ${k + 1}: ${e.message}`); }
      }
      if (!nuevos.length) return toast(errores[0] || 'No se reconocieron filas.', 'warn');
      m.cerrar();
      cambiar(() => { S.apoyos.push(...nuevos); }, 'pegar');
      planta?.ajustar();
      toast(`${nuevos.length} estructuras agregadas${errores.length ? `; ${errores.length} con error: ${errores.slice(0, 3).join(' · ')}` : ''}.`, errores.length ? 'warn' : 'success');
    };
  }

  // ---- perfil del terreno desde latitud/longitud
  function modalPerfil() {
    const con = S.apoyos.filter((a) => a.lat != null);
    if (con.length < 2 || con.length !== S.apoyos.length) return toast('Todas las estructuras (mínimo 2) deben tener latitud y longitud.', 'warn');
    const clave = S.config?.google_maps_key;
    const m = modal('Perfil del terreno desde las coordenadas', `<p class="small muted">La app traza la línea por sus estructuras, toma puntos a lo largo del recorrido y consulta la altura del terreno en cada uno. Con eso llena la <b>cota Z</b> de cada estructura (el poste queda parado sobre el terreno) y arma el <b>perfil del terreno</b> entre estructuras.</p>
      <p class="small" style="margin:0 0 10px">¿Tiene topografía (malla DEM o curvas de nivel en shapefile)? <button type="button" class="btn btn-small btn-soft" id="pf-topo">🗺 Subir topografía</button></p>
      <div class="form-grid">
        <label class="field-group full"><span class="field-label">Fuente de las alturas</span><select class="select" id="pf-fuente">
          <option value="google" ${clave ? 'selected' : 'disabled'}>${FUENTES.google}${clave ? '' : ' — falta la clave'}</option>
          <option value="srtm" ${clave ? '' : 'selected'}>${servidor() ? FUENTES.srtm : FUENTES.terreno} (sin clave)</option></select>
          <span class="field-help">${clave ? 'Google requiere tener habilitada «Elevation API» para su clave.' : 'Para usar Google, pegue su clave en Parámetros → Mapa satelital y habilite «Elevation API».'}</span></label>
        <label class="field-group"><span class="field-label">Un punto cada (m)</span><input class="input" id="pf-paso" inputmode="decimal" value="${S.meta.terreno?.paso && S.meta.terreno.paso < 50 ? S.meta.terreno.paso : 10}"></label>
        <label class="field-group" style="display:flex;gap:8px;align-items:center;margin-top:22px"><input type="checkbox" id="pf-reemp"> <span class="small">Reemplazar también las cotas de topografía o escritas a mano</span></label>
      </div>
      <p class="small muted">Son modelos de superficie (pueden medir sobre árboles o construcciones; error típico de 2 a 10 m). Sirven para prediseño; para planos definitivos use topografía.</p>`,
      '<button class="btn" data-x>Cancelar</button><button class="btn btn-primary" data-ok>⛰ Obtener perfil</button>');
    $('[data-x]', m.root).onclick = m.cerrar;
    $('#pf-topo', m.root).onclick = () => { m.cerrar(); elegirTopografia(); };
    $('[data-ok]', m.root).onclick = async () => {
      const fuente = $('#pf-fuente', m.root).value, paso = Math.max(2, num($('#pf-paso', m.root).value) || 10), reemp = $('#pf-reemp', m.root).checked;
      m.cerrar();
      try { await obtenerPerfil(fuente, paso, reemp); } catch (e) { cargando(''); toast(e.message, 'error'); }
    };
  }
  // ---- perfil desde la topografía en shapefile: curvas de nivel o modelo de puntos (DEM / MDT)
  function elegirTopografia() {
    const i = document.createElement('input');
    i.type = 'file'; i.multiple = true; i.accept = '.shp,.dbf,.prj,.zip,.cpg,.shx';
    i.onchange = () => { const fs = [...i.files]; if (fs.length) modalCurvas(fs); };
    i.click();
  }
  async function modalCurvas(files) {
    const con = S.apoyos.filter((a) => a.lat != null);
    if (con.length < 2 || con.length !== S.apoyos.length) return toast('Primero registre las estructuras con sus coordenadas (mínimo 2).', 'warn');
    let todas;
    try { cargando('Leyendo la topografía…'); todas = await analizarCurvas(files); cargando(''); }
    catch (e) { cargando(''); return toast(e.message, 'error'); }
    const capas = todas.filter((c) => !c.sinCotas && c.n);
    const ignoradas = todas.filter((c) => c.sinCotas || !c.n);
    if (!capas.length) return toast(`${todas.map((c) => c.nombre).join(', ')}: no tiene(n) cotas. Cargue las curvas de nivel o el modelo de puntos (DEM) con su .dbf.`, 'error');
    capas.sort((a, b) => (a.tipo === 'puntos' ? -1 : 1) - (b.tipo === 'puntos' ? -1 : 1));
    const sis = sistemasCurvas(), clave = S.config?.google_maps_key;
    const desc = (c) => (c.tipo === 'puntos' ? `modelo de puntos (DEM), ${c.n.toLocaleString('es-CO')} puntos` : `curvas de nivel, ${c.n} curvas`);
    const m = modal('Perfil desde la topografía', `
      <p class="small muted">Las cotas de la topografía <b>reemplazan</b> las del mapa (Google / SRTM) en las estructuras y en el perfil del terreno. Con un <b>modelo de puntos</b> (DEM, malla de 1×1 m…) la cota de cada punto del recorrido se interpola con los puntos vecinos; con <b>curvas de nivel</b>, cada cruce del eje con una curva es un punto del perfil.</p>
      <div class="form-grid">
        <label class="field-group full"><span class="field-label">Capa</span><select class="select" id="cv-capa">${capas.map((c, i) => `<option value="${i}">${h(c.nombre)} — ${desc(c)}</option>`).join('')}</select>
          ${ignoradas.length ? `<span class="field-help">Sin cotas, no se usa${ignoradas.length > 1 ? 'n' : ''}: ${ignoradas.map((c) => h(c.nombre)).join(', ')} (p. ej. el eje de la línea).</span>` : ''}</label>
        <label class="field-group"><span class="field-label">Campo con la cota</span><select class="select" id="cv-campo"></select></label>
        <label class="field-group"><span class="field-label">Sistema de coordenadas del archivo</span><select class="select" id="cv-sis">${sis.map((s) => `<option value="${s.codigo}">${h(s.nombre)}</option>`).join('')}</select><span class="field-help" id="cv-sis-ayuda"></span></label>
        <label class="field-group full" style="display:flex;gap:8px;align-items:center"><input type="checkbox" id="cv-completar" checked> <span class="small">Completar con el mapa (${clave ? 'Google' : 'SRTM'}) los tramos y estructuras que la topografía no cubra</span></label>
        <label class="field-group full" style="display:flex;gap:8px;align-items:center"><input type="checkbox" id="cv-reemp" checked> <span class="small">Reemplazar también las cotas Z escritas a mano o importadas</span></label>
      </div><div id="cv-aviso"></div>`,
      '<button class="btn" data-x>Cancelar</button><button class="btn btn-primary" data-ok>🗺 Usar la topografía</button>');
    const pintar = () => {
      const c = capas[+$('#cv-capa', m.root).value];
      $('#cv-campo', m.root).innerHTML = (c.conZ ? ['__z'] : []).concat(c.campos).map((k) => `<option value="${h(k)}" ${k === c.campo ? 'selected' : ''}>${k === '__z' ? 'Z de la geometría (3D)' : h(k)}</option>`).join('') || '<option value="">(el archivo no tiene campos numéricos)</option>';
      $('#cv-sis', m.root).value = c.sistema;
      $('#cv-sis-ayuda', m.root).textContent = c.tienePrj ? 'Leído del archivo .prj.' : 'Sin archivo .prj: se dedujo por el rango de las coordenadas; verifíquelo.';
      $('#cv-aviso', m.root).innerHTML = c.datumViejo ? '<ul class="adv-list"><li class="err">✖ <span>El .prj indica el datum antiguo <b>Bogotá 1975</b>, que difiere de MAGNA-SIRGAS en cientos de metros. Reproyecte la topografía a MAGNA-SIRGAS antes de cargarla.</span></li></ul>' : '';
    };
    $('#cv-capa', m.root).onchange = pintar; pintar();
    $('[data-x]', m.root).onclick = m.cerrar;
    $('[data-ok]', m.root).onclick = async () => {
      const c = capas[+$('#cv-capa', m.root).value], campo = $('#cv-campo', m.root).value, sistema = $('#cv-sis', m.root).value;
      if (!campo) return toast('Elija el campo que tiene la cota.', 'warn');
      const op = { reemplazar: $('#cv-reemp', m.root).checked, completar: $('#cv-completar', m.root).checked };
      m.cerrar();
      try { await aplicarTopografia(c, campo, sistema, op); } catch (e) { cargando(''); toast(e.message, 'error'); }
    };
  }
  async function aplicarTopografia(capa, campo, sistema, { reemplazar, completar }) {
    cargando('Preparando los puntos del recorrido…');
    const pts = S.apoyos.map((a) => ({ lat: +a.lat, lon: +a.lon }));
    const paso = capa.tipo === 'puntos' ? 2 : 10, maxM = capa.tipo === 'puntos' ? 8000 : 2000;
    let r;
    try { r = await rpc('perfil_muestras', { puntos: pts, paso_m: paso, max_muestras: maxM }); } catch { r = muestrasRecorrido(pts, paso, maxM); }
    cargando('Leyendo las cotas de la topografía…');
    await new Promise((ok) => setTimeout(ok, 30));
    const ev = evaluarTopo(capa, { sistema, campo }, r.muestras);
    if (!ev.cubiertos) { cargando(''); throw new Error('La topografía no toca la línea. Revise el sistema de coordenadas del archivo o que cubra el corredor de la línea.'); }
    // lo que falta (null) se completa con el mapa, corrido verticalmente para empatar con la topografía
    const z = ev.z.slice();
    const faltan = z.map((v, k) => (v === null ? k : -1)).filter((k) => k >= 0);
    let completadas = 0, fuenteMapa = null, ajuste = 0;
    if (faltan.length && completar) {
      const vecinos = new Set();
      faltan.forEach((k) => { for (const d of [-3, -2, -1, 1, 2, 3]) { const q = k + d; if (z[q] != null && Number.isFinite(z[q])) vecinos.add(q); } });
      const cal = [...vecinos].slice(0, 60), idx = faltan.concat(cal);
      try {
        const clave = S.config?.google_maps_key;
        const res = await obtenerCotas(idx.map((k) => r.muestras[k]), clave ? 'google' : 'srtm', { clave, avance: cargando, rpc: servidor() ? (n, d) => S.motor.rpc(n, d) : null });
        // ajuste vertical por tramo faltante (con los puntos de topografía vecinos) para que no quede un escalón
        const mapaEn = new Map(idx.map((k, j) => [k, res.cotas[j]]));
        const mediana = (v) => { const o = v.slice().sort((a, b) => a - b); return o.length ? o[Math.floor(o.length / 2)] : null; };
        ajuste = mediana(cal.map((k) => z[k] - mapaEn.get(k))) ?? 0;
        const tramos = [];
        faltan.forEach((k) => { const t = tramos.at(-1); if (t && k === t.at(-1) + 1) t.push(k); else tramos.push([k]); });
        for (const t of tramos) {
          const vec = [];
          for (const d of [1, 2, 3]) for (const q of [t[0] - d, t.at(-1) + d]) if (mapaEn.has(q) && z[q] != null) vec.push(z[q] - mapaEn.get(q));
          const a = mediana(vec) ?? ajuste;
          t.forEach((k) => { z[k] = mapaEn.get(k) + a; });
        }
        completadas = faltan.length; fuenteMapa = res.fuente;
      } catch (e) { toast(`No se pudo completar con el mapa: ${e.message}`, 'warn'); }
    }
    cargando('');
    const etiquetaTopo = capa.tipo === 'puntos' ? 'topografía (DEM)' : 'topografía (curvas de nivel)';
    const etiquetaMapa = fuenteMapa === 'google' ? 'Google (completa la topografía)' : 'SRTM (completa la topografía)';
    const protegida = (a) => !reemplazar && a.z != null && /manual|archivo/i.test(a.z_fuente || '');
    const completada = new Set(faltan.slice(0, completadas));
    let n = 0, prot = 0, sinZ = 0;
    cambiar(() => {
      r.muestras.forEach((p, k) => {
        if (p.apoyo == null) return;
        const a = S.apoyos[p.apoyo];
        if (z[k] == null || !Number.isFinite(z[k])) { sinZ++; return; }
        if (protegida(a)) { prot++; return; }
        a.z = +z[k].toFixed(2); a.z_fuente = completada.has(k) ? etiquetaMapa : etiquetaTopo; n++;
      });
      const ter = [];
      r.muestras.forEach((p, k) => {
        if (p.apoyo != null) { const a = S.apoyos[p.apoyo]; if (a.z != null) ter.push({ x: p.x, cota: +a.z }); return; }
        if (z[k] != null && Number.isFinite(z[k])) ter.push({ x: p.x, cota: +z[k].toFixed(2) });
      });
      for (const c of ev.extra) if (ter.every((t) => Math.abs(t.x - c.x) > 0.5)) ter.push({ x: +c.x.toFixed(3), cota: +c.cota.toFixed(2) });
      S.terreno = ter.sort((a, b) => a.x - b.x);
      const ahora = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 19);
      S.meta.terreno = { fuente: `Topografía: ${capa.tipo === 'puntos' ? 'modelo de puntos' : 'curvas de nivel'} (${capa.nombre})`, topografia: true, fecha: ahora, firma: firmaTrazado(),
        puntos: S.terreno.length, detalle: ev.detalle + (completadas ? `; ${completadas} completados con ${fuenteMapa === 'google' ? 'Google' : 'el mapa'} (empatados con la topografía; ajuste típico ${ajuste >= 0 ? '+' : ''}${nf(ajuste, 2)} m)` : ''), campo, sistema };
    }, 'perfil desde la topografía');
    const falta = faltan.length - completadas;
    toast(`Perfil de topografía listo: ${ev.detalle}. ${n} cota(s) Z de estructuras${prot ? `, ${prot} conservadas` : ''}${completadas ? `. ${completadas} punto(s) fuera de la topografía se completaron con el mapa` : ''}${falta ? `. ${falta} punto(s) quedaron sin cota` : ''}${sinZ ? ` (${sinZ} estructura(s) conservan su cota anterior: revísela(s))` : ''}.`, falta || sinZ ? 'warn' : 'success');
    const listos = esAT(S) || S.apoyos.every((a) => a.poste_altura || a.altura != null);
    if (listos) await C.calcular({ irA: 'perfil' });
  }

  async function obtenerPerfil(fuente, paso, reemplazar) {
    cargando('Preparando los puntos del recorrido…');
    const pts = S.apoyos.map((a) => ({ lat: +a.lat, lon: +a.lon }));
    let r;
    try { r = await rpc('perfil_muestras', { puntos: pts, paso_m: paso }); }
    catch { r = muestrasRecorrido(pts, paso); } // servidor viejo o sin esa función: se calcula aquí mismo
    const { cotas, fuente: usada } = await obtenerCotas(r.muestras, fuente, { clave: S.config?.google_maps_key, avance: cargando, rpc: servidor() ? (n, d) => S.motor.rpc(n, d) : null });
    cargando('');
    const etiqueta = usada === 'google' ? 'Google (estimada)' : usada === 'srtm' ? 'SRTM 30 m (estimada)' : usada === 'terreno' ? 'SRTM AWS (estimada)' : 'Copernicus 90 m (estimada)';
    const protegida = (a) => !reemplazar && a.z != null && /topograf|manual|archivo/i.test(a.z_fuente || '');
    const topoConservada = !reemplazar && S.terreno.length > 0 && (!S.meta.terreno || S.meta.terreno.topografia);
    let n = 0, prot = 0;
    cambiar(() => {
      r.muestras.forEach((p, k) => {
        if (p.apoyo == null) return;
        const a = S.apoyos[p.apoyo];
        if (protegida(a)) { prot++; return; }
        a.z = cotas[k]; a.z_fuente = etiqueta; n++;
      });
      if (topoConservada) return; // el perfil de topografía (curvas o pegado) se conserva
      // el terreno pasa por la base de cada estructura (su cota Z final)
      S.terreno = r.muestras.map((p, k) => ({ x: p.x, cota: p.apoyo != null ? S.apoyos[p.apoyo].z : cotas[k] }));
      const ahora = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 19);
      S.meta.terreno = { fuente: usada, fecha: ahora, paso: r.paso_m, firma: firmaTrazado(), puntos: r.muestras.length };
    }, 'perfil del terreno');
    toast(topoConservada ? `Se conservó el perfil de topografía; ${n} cota(s) Z sin topografía se llenaron con el mapa. Para usar el perfil del mapa marque «Reemplazar también las cotas de topografía o escritas a mano».`
      : `Perfil listo: ${r.muestras.length} puntos (${FUENTES[usada]}). ${n} cota(s) Z actualizadas${prot ? `, ${prot} de topografía conservadas${n ? '' : ' (para usar las del mapa marque «Reemplazar también las cotas de topografía o escritas a mano»)'}` : ''}.`, 'success');
    const listos = esAT(S) || S.apoyos.every((a) => a.poste_altura || a.altura != null);
    if (listos) await C.calcular({ irA: 'perfil' });
    else toast('Asigne el poste a cada estructura para calcular el plantillado.', 'warn');
  }

  // ---- carga masiva desde Excel: Name, Latitud, Longitud (poste 14 m · 750 kgf por defecto)
  async function cargarExcelEstructuras(archivo) {
    let r;
    try {
      cargando('Leyendo el archivo…');
      r = await rpc('estructuras_excel', { contenido: await aBase64(archivo), nombre: archivo.name, existentes: S.apoyos.map((a) => a.nombre) });
      cargando('');
    } catch (e) { cargando(''); return toast(e.message, 'error'); }
    const cat = S.catPostes || [];
    let kDef = cat.findIndex((p) => p.altura === 14 && p.rotura === 750);
    const filasHtml = r.filas.map((f) => `<tr class="${f.errores.length ? 'row-alert' : f.avisos.length ? 'row-warn' : ''}">
      <td class="num">${f.fila}</td><td><b>${h(f.nombre)}</b>${f.nombre_auto ? ' <span class="badge">auto</span>' : ''}</td>
      <td class="num">${f.lat != null ? f.lat.toFixed(7) : '—'}</td><td class="num">${f.lon != null ? f.lon.toFixed(7) : '—'}</td>
      <td class="small">${f.errores.length ? `<span style="color:var(--danger)">✖ ${h(f.errores.join(' · '))}</span>` : f.avisos.length ? `⚠ ${h(f.avisos.join(' · '))}` : '<span style="color:var(--teal)">✓</span>'}</td></tr>`).join('');
    const m = modal(`Cargar estructuras: ${archivo.name}`, `
      <div class="grid grid-3" style="gap:10px;margin-bottom:12px">
        <div class="card stat"><span class="stat-label">Filas leídas</span><span class="stat-value">${r.filas.length}</span></div>
        <div class="card stat good"><span class="stat-label">Listas para registrar</span><span class="stat-value">${r.validas}</span></div>
        <div class="card stat ${r.con_error ? 'alert' : ''}"><span class="stat-label">Con error</span><span class="stat-value">${r.con_error}</span></div></div>
      ${r.con_error ? `<ul class="adv-list" style="margin-bottom:10px"><li class="err">✖ <span>Corrija en el Excel las filas <b>${r.filas_con_error.join(', ')}</b> (en rojo). Si continúa, esas filas no se registran.</span></li></ul>` : ''}
      <p class="small muted" style="margin:0 0 8px">Columnas usadas: Name = «${h(r.columnas_usadas.nombre)}», Latitud = «${h(r.columnas_usadas.lat)}», Longitud = «${h(r.columnas_usadas.lon)}».</p>
      <div class="table-wrap" style="max-height:300px"><table><thead><tr><th>Fila</th><th>Name</th><th>Latitud</th><th>Longitud</th><th>Revisión</th></tr></thead><tbody>${filasHtml}</tbody></table></div>
      <div class="form-grid" style="margin-top:12px">
        ${esAT(S) ? `<label class="field-group"><span class="field-label">Torre para todas</span><select class="select" id="cx-torre">${opcionesTorre(S, '', h)}</select><span class="field-help">«Auto»: la familia sale del ángulo al calcular. Se cambia luego por estructura.</span></label>` : `<label class="field-group"><span class="field-label">Poste para todas (valor por defecto)</span><select class="select" id="cx-poste">${cat.map((p, k) => `<option value="${k}" ${k === kDef ? 'selected' : ''}>${h(p.nombre)}</option>`).join('')}</select><span class="field-help">Altura 14 m · resistencia 750 kgf. Se puede cambiar luego por estructura en la tabla.</span></label>`}
        <label class="field-group"><span class="field-label">¿Qué hacer con las ${S.apoyos.length} estructura(s) actuales?</span><select class="select" id="cx-modo"><option value="agregar">Agregar al final</option><option value="reemplazar" ${S.apoyos.length ? '' : 'selected'}>Reemplazarlas</option></select></label>
      </div>`,
      `<button class="btn" data-x>Cancelar</button><button class="btn btn-primary" data-ok ${r.validas ? '' : 'disabled'}>Registrar ${r.validas} estructura(s)</button>`);
    $('[data-x]', m.root).onclick = m.cerrar;
    $('[data-ok]', m.root).onclick = async () => {
      const AT = esAT(S), torreTodas = AT ? $('#cx-torre', m.root).value : '';
      const p = AT ? { altura: null, rotura: null } : (cat[+$('#cx-poste', m.root).value] || { altura: 14, rotura: 750, peso: null });
      const reemplazar = $('#cx-modo', m.root).value === 'reemplazar';
      const validas = r.filas.filter((f) => !f.errores.length);
      try {
        cargando('Registrando estructuras…');
        const t = await rpc('geo_transformar', { sistema: 'WGS84', puntos: validas.map((f) => ({ u: f.lat, v: f.lon })) });
        cargando('');
        const nuevos = validas.map((f, k) => {
          const q = t.puntos[k];
          return { id: nuevoId(), nombre: f.nombre, lat: +q.lat.toFixed(9), lon: +q.lon.toFixed(9), E: +q.E.toFixed(4), N: +q.N.toFixed(4),
            z: null, z_fuente: null, altura: null, poste_altura: p.altura, poste_rotura: p.rotura, poste_peso: null, templetes: [],
            tipo: 'S', ...(AT ? { torre: torreTodas, pata: 0 } : { estructura: 'poste' }), bloqueado: false, orig: { sistema: 'WGS84', u: String(f.lat), v: String(f.lon), nota: `Excel ${archivo.name}, fila ${f.fila}` } };
        });
        m.cerrar();
        cambiar(() => {
          if (reemplazar) { S.apoyos = nuevos; S.terreno = []; S.meta.terreno = null; S.resultado = null; } else S.apoyos.push(...nuevos);
          if (S.apoyos.length) { S.apoyos[0].tipo = 'R'; S.apoyos[S.apoyos.length - 1].tipo = 'R'; } // los extremos de la línea son retención
          S.sel = -1;
        }, 'carga desde Excel');
        planta?.ajustar();
        toast(`${nuevos.length} estructuras registradas (poste ${p.altura} m · ${p.rotura} kgf)${r.con_error ? `; ${r.con_error} fila(s) con error no se cargaron` : ''}. Ahora pulse ⛰ Perfil del terreno para sacar las cotas.`, r.con_error ? 'warn' : 'success');
      } catch (e) { cargando(''); toast(e.message, 'error'); }
    };
  }

  async function enlazarEstructuras(vc) {
    C.enlazarAcciones(vc);
    const cont = $('#mapa-cont', vc);
    const op = {
      onSelect: (i) => seleccionar(i, true, true),
      onMove: (i, pt) => moverPoste(i, pt),
      onInsert: (i, pt) => insertarPoste(i, pt),
      onAdd: (pt) => agregarPoste(pt),
      onMedir: async (a, b) => medir(a, b),
      onAviso: (t) => toast(t, 'warn'),
      onTramo: (id) => C.cambiarTramo(id),
    };
    const sel = $('#m-motor', vc);
    const clave = S.config?.google_maps_key;
    let preferido = 'leaflet'; try { preferido = localStorage.getItem('cm-mapa') || 'leaflet'; } catch { /* */ }
    sel.value = preferido;
    async function montar(tipo) {
      planta?.destruir?.(); planta = null;
      if (tipo === 'google') {
        if (!clave) {
          cont.innerHTML = `<div class="empty"><div class="big">🛰</div><h3>Falta la clave de Google Maps</h3><p>Configúrela en <b>Parámetros → Mapa satelital</b>, o use el satélite gratuito, que no requiere clave.</p><button class="btn btn-soft" id="m-a-planta">Usar satélite gratis</button></div>`;
          $('#m-a-planta', cont).onclick = () => { sel.value = 'leaflet'; sel.onchange(); };
          return;
        }
        try { cargando('Cargando Google Maps…'); await cargarGoogle(clave); cargando(''); planta = new PlantaGoogle(cont, op); }
        catch (e) { cargando(''); toast(e.message, 'error'); sel.value = 'planta'; return montar('planta'); }
      } else if (tipo === 'leaflet') {
        try { cargando('Cargando mapa satelital gratuito…'); await cargarLeaflet(); cargando(''); planta = new PlantaLeaflet(cont, op); }
        catch (e) { cargando(''); toast(e.message, 'warn'); sel.value = 'planta'; return montar('planta'); }
      } else planta = new PlantaSVG(cont, op);
      planta.setModo(S.mapaModo); planta.setCapas(S.capas); planta.setOtros?.(otrosTramos()); planta.setPostes(S.apoyos, S.sel, true);
      dibujarInfra(); encuadrarInfraSiNoHayLinea();
    }
    sel.onchange = () => { try { localStorage.setItem('cm-mapa', sel.value); } catch { /* */ } montar(sel.value); };
    $$('[data-modo]', vc).forEach((b) => b.onclick = () => {
      S.mapaModo = b.dataset.modo; $$('[data-modo]', vc).forEach((x) => x.classList.toggle('active', x === b)); planta?.setModo(S.mapaModo);
    });
    $('#m-undo', vc).onclick = deshacer; $('#m-redo', vc).onclick = rehacer; $('#m-fit', vc).onclick = () => planta?.ajustar();
    $('#m-etq', vc).onchange = (e) => { S.capas.etiquetas = e.target.checked; planta?.setCapas(S.capas); };
    $('#m-coord', vc).onchange = (e) => { S.capas.coords = e.target.checked; planta?.setCapas(S.capas); };
    $('#m-kmz', vc).onclick = () => C.exportar('kmz');
    $('#m-html', vc).onclick = () => C.exportar('html');
    $('#dm-pegar', vc).onclick = pegarVarias;
    enlazarInfra(vc);
    $('#dm-borrar-todo', vc).onclick = eliminarTodas;
    C.completarGeometriaEH?.().then((n) => { if (n) pintarTabla(); }).catch(() => {});   // proyectos anteriores: postes de cada estructura
    enlazarCircuitosPoste(vc, { S, $, $$, h, modal, toast, clon: C.clon, num, marcarCambio: C.marcarCambio, completarGeometriaEH: C.completarGeometriaEH, alTerminar: () => C.ir('datos', true) });
    $('#tr-nuevo', vc).onclick = nuevoTramo; $('#tr-deriv', vc).onclick = () => nuevaDerivacion();
    if ($('#tr-editar', vc)) { $('#tr-editar', vc).onclick = editarTramo; $('#tr-quitar', vc).onclick = quitarTramo; }
    $('#f-excel-btn', vc).onclick = () => $('#f-excel', vc).click();
    $('#f-excel', vc).onchange = (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) cargarExcelEstructuras(f); };
    $('#f-excel-plantilla', vc).onclick = async () => {
      try { const r = await rpc('plantilla_estructuras'); C.descargar(new Blob([Uint8Array.from(atob(r.contenido), (c) => c.charCodeAt(0))]), r.nombre); }
      catch (e) { toast(e.message, 'error'); }
    };
    $('#dm-perfil', vc).onclick = modalPerfil; $('#dm-perfil2', vc).onclick = modalPerfil;
    $('#btn-pegar-terreno', vc).onclick = () => C.pegarTerreno?.();
    $('#dm-curvas', vc).onclick = () => $('#f-curvas', vc).click();
    $('#dm-topo', vc).onclick = () => $('#f-curvas', vc).click();
    $('#f-curvas', vc).onchange = (e) => { const fs = [...e.target.files]; e.target.value = ''; if (fs.length) modalCurvas(fs); };
    pintarTabla();
    await Promise.all([prepararFormulario(vc), montar(preferido), cargarInfra()]);
  }

  // ======================================================= capas KMZ/KML de infraestructura existente
  // Se suben aparte de las estructuras del diseño: solo se dibujan (no se calculan ni sacan perfil).
  // Se guardan con el proyecto (servidor o este dispositivo); qué está encendido lo recuerda cada equipo.
  function guardarUiInfra() { try { localStorage.setItem('cm-infra-ui', JSON.stringify({ nombres: infra.nombres, abierto: infra.abierto })); } catch { /* */ } }
  async function cargarInfra(forzar = false) {
    const pid = S.meta.id || null;
    if (!forzar && infra.pid === pid) { pintarInfra(); dibujarInfra(); return; }
    infra.pid = pid; infra.capas = [];
    if (pid && almacen()?.capas) {
      try { infra.capas = (await almacen().capas(pid)).map((c) => ({ ...c, vis: leerVisibilidad(c) })); }
      catch (e) { console.warn('Capas KMZ/KML:', e.message); }
    }
    pintarInfra(); dibujarInfra(); encuadrarInfraSiNoHayLinea();
  }
  function dibujarInfra() { planta?.setInfra?.(infra.capas, { nombres: infra.nombres }); }
  function encuadrarInfraSiNoHayLinea() { // proyecto sin estructuras: el mapa se abre sobre las capas
    if (hayGeo() || !infra.capas.length) return;
    const bs = infra.capas.map((c) => c.bbox).filter(Boolean);
    planta?.enfocarInfra?.([Math.min(...bs.map((b) => b[0])), Math.min(...bs.map((b) => b[1])), Math.max(...bs.map((b) => b[2])), Math.max(...bs.map((b) => b[3]))]);
  }
  function cuentaNodos(capa) {
    if (capa._cnt) return capa._cnt;
    const cnt = new Map();
    const rec = (n) => { const v = n.e != null ? 1 : (n.h || []).reduce((a, x) => a + rec(x), 0); cnt.set(n.i, v); return v; };
    rec(capa.arbol); capa._cnt = cnt; return cnt;
  }
  const ICONO_GEOM = { p: '📍', l: '〰', a: '⬠' };
  const plural = (n, uno, varios) => `${n.toLocaleString('es-CO')} ${n === 1 ? uno : varios}`;
  const resumenCuenta = (cu = {}, sep) => [cu.p && plural(cu.p, 'punto', 'puntos'), cu.l && plural(cu.l, 'línea', 'líneas'), cu.a && plural(cu.a, 'polígono', 'polígonos')].filter(Boolean).join(sep);
  function filaNodo(capa, n, nivel) {
    const hoja = n.e != null;
    const abierto = capa.vis.abiertos.has(n.i);
    const on = !capa.vis.ocultos.has(n.i);
    const e = hoja ? capa.elementos[n.e] : null;
    const ico = hoja ? (ICONO_GEOM[e.g[0].k] || '•') : '📁';
    const cnt = hoja ? '' : `<span class="infra-n">${cuentaNodos(capa).get(n.i)}</span>`;
    let html = `<div class="infra-fila${on ? '' : ' off'}" style="padding-left:${8 + nivel * 14}px" data-c="${h(capa.id)}" data-n="${n.i}">
      ${hoja ? '<span class="infra-tg"></span>' : `<button class="infra-tg" data-a="abrir" title="${abierto ? 'Contraer' : 'Expandir'}">${abierto ? '▾' : '▸'}</button>`}
      <input type="checkbox" data-a="ver" ${on ? 'checked' : ''} title="Encender / apagar">
      <span class="infra-nom" ${hoja ? 'data-a="ir" title="Ver en el mapa"' : 'data-a="abrir"'}>${ico} ${h(n.n)}</span>${cnt}</div>`;
    if (!hoja && abierto) {
      const hs = n.h || [], max = 300;
      html += hs.slice(0, max).map((x) => filaNodo(capa, x, nivel + 1)).join('');
      if (hs.length > max) html += `<div class="infra-fila muted small" style="padding-left:${22 + (nivel + 1) * 14}px">… y ${hs.length - max} más (se ven en el mapa)</div>`;
    }
    return html;
  }
  function pintarInfra() {
    const el = $('#infra-panel'); if (!el) return;
    const nb = $('#m-infra-n'); if (nb) nb.textContent = infra.capas.length;
    const capas = infra.capas.map((c) => {
      const abierto = c.vis.abiertos.has(0);
      const cu = c.cuenta || {};
      const det = resumenCuenta(cu, ' · ');
      return `<div class="infra-capa${c.vis.on ? '' : ' off'}">
        <div class="infra-fila infra-raiz" data-c="${h(c.id)}" data-n="0">
          <button class="infra-tg" data-a="abrir">${abierto ? '▾' : '▸'}</button>
          <input type="checkbox" data-a="capa" ${c.vis.on ? 'checked' : ''} title="Encender / apagar toda la capa">
          <span class="infra-nom" data-a="abrir" title="${h(c.archivo || '')}">🗺 ${h(c.nombre)}</span>
          <button class="infra-acc" data-a="zoom" title="Acercar a la capa">⤢</button><button class="infra-acc" data-a="borrar" title="Quitar la capa del proyecto">✕</button></div>
        ${abierto ? `<div class="small muted infra-det">${h(det)}</div>${(c.arbol.h || []).map((n) => filaNodo(c, n, 1)).join('')}` : ''}</div>`;
    }).join('');
    el.innerHTML = `<div class="infra-cab"><b>🗂 Capas existentes</b><button class="infra-acc" data-a="cerrar" title="Ocultar el panel">✕</button></div>
      <div class="infra-barra"><button class="btn btn-small btn-primary" data-a="subir">＋ Subir KMZ/KML</button>
        <label class="small" title="Nombres de los puntos de las capas (desde zoom 15)"><input type="checkbox" data-a="nombres" ${infra.nombres ? 'checked' : ''}> Nombres</label></div>
      <div class="infra-lista">${capas || `<p class="small muted" style="margin:10px">Suba los KMZ o KML de la red existente (postes, redes, transformadores, predios…). Se dibujan en el mapa para tenerlos de referencia y se encienden o apagan aquí, como en Google Earth. No se convierten en estructuras ni sacan perfil.</p>`}</div>
      <div class="infra-detalle" id="infra-detalle" hidden></div>
      <p class="small muted infra-pie">En «＋ Nueva», tocar un punto de una capa pone la estructura en ese mismo sitio.</p>`;
  }
  function enlazarInfra(vc) {
    const panel = $('#infra-panel', vc), input = $('#f-infra', vc);
    const abrirPanel = (v) => { infra.abierto = v; panel.hidden = !v; $('#m-infra', vc).classList.toggle('active', v); guardarUiInfra(); };
    $('#m-infra', vc).onclick = () => abrirPanel(!infra.abierto);
    $('#dm-infra-subir', vc).onclick = () => input.click();
    input.onchange = (e) => { const fs = [...e.target.files]; e.target.value = ''; if (fs.length) { abrirPanel(true); subirInfra(fs); } };
    panel.addEventListener('click', (ev) => {
      const b = ev.target.closest('[data-a]'); if (!b) return;
      const a = b.dataset.a, fila = b.closest('[data-c]');
      const capa = fila ? infra.capas.find((c) => String(c.id) === fila.dataset.c) : null;
      const nid = fila ? +fila.dataset.n : null;
      if (a === 'cerrar') return abrirPanel(false);
      if (a === 'cerrar-det') { $('#infra-detalle', vc).hidden = true; return; }
      if (a === 'subir') return input.click();
      if (!capa) return;
      if (a === 'abrir') { capa.vis.abiertos.has(nid) ? capa.vis.abiertos.delete(nid) : capa.vis.abiertos.add(nid); guardarVisibilidad(capa); return pintarInfra(); }
      if (a === 'zoom') return planta?.enfocarInfra?.(capa.bbox);
      if (a === 'borrar') return borrarInfra(capa);
      if (a === 'ir') {
        const e = capa.elementos.find((x) => x.i === nid); if (!e) return;
        const det = $('#infra-detalle', vc);
        if (planta?.abrirInfra) { det.innerHTML = `<button class="infra-acc" data-a="cerrar-det" title="Cerrar">✕</button>${planta.abrirInfra(capa, e)}`; det.hidden = false; }
        else { const ps = e.g.flatMap((g) => (g.k === 'p' ? [g.c] : g.k === 'l' ? g.c : g.c[0])); planta?.enfocarInfra?.([Math.min(...ps.map((p) => p[0])), Math.min(...ps.map((p) => p[1])), Math.max(...ps.map((p) => p[0])), Math.max(...ps.map((p) => p[1]))]); }
      }
    });
    panel.addEventListener('change', (ev) => {
      const b = ev.target.closest('[data-a]'); if (!b) return;
      if (b.dataset.a === 'nombres') { infra.nombres = b.checked; guardarUiInfra(); return dibujarInfra(); }
      const fila = b.closest('[data-c]'); const capa = infra.capas.find((c) => String(c.id) === fila?.dataset.c); if (!capa) return;
      if (b.dataset.a === 'capa') capa.vis.on = b.checked;
      if (b.dataset.a === 'ver') { const nid = +fila.dataset.n; b.checked ? capa.vis.ocultos.delete(nid) : capa.vis.ocultos.add(nid); }
      guardarVisibilidad(capa); pintarInfra(); dibujarInfra();
    });
  }
  async function subirInfra(files) {
    if (!almacen()?.guardarCapa) return toast('Este modo no permite guardar capas.', 'error');
    if (!S.meta.id) {
      await guardarServidor(false);
      if (!S.meta.id) return toast('Primero guarde el proyecto (Proyectos → Guardar) y vuelva a subir el KMZ/KML.', 'warn');
      infra.pid = S.meta.id;
    }
    let ultima = null;
    for (const f of files) {
      if (!/\.(kmz|kml)$/i.test(f.name)) { toast(`«${f.name}»: solo se aceptan archivos .kmz o .kml.`, 'warn'); continue; }
      try {
        cargando(`Leyendo ${f.name}…`);
        const capa = await leerCapa(f);
        cargando(`Guardando ${f.name} en el proyecto…`);
        const { avisos, ...guardable } = capa;
        const r = await almacen().guardarCapa(S.meta.id, { ...guardable, creado: new Date().toISOString() });
        const nueva = { ...guardable, id: r.id };
        nueva.vis = leerVisibilidad(nueva); nueva.vis.abiertos.add(0);
        guardarVisibilidad(nueva);
        infra.capas.push(nueva); ultima = nueva;
        const cu = capa.cuenta;
        toast(`«${capa.nombre}»: ${resumenCuenta(cu, ', ')}. Solo de referencia: no se agregan como estructuras.${avisos.length ? ' ' + avisos.join(' ') : ''}`, avisos.length ? 'warn' : 'success');
      } catch (e) { toast(`${f.name}: ${e.message}`, 'error'); }
      finally { cargando(''); }
    }
    pintarInfra(); dibujarInfra();
    if (ultima) planta?.enfocarInfra?.(ultima.bbox);
  }
  async function borrarInfra(capa) {
    const ok = await confirmar(`¿Quitar «${capa.nombre}»?`, `<p>Se quita la capa <b>${h(capa.nombre)}</b> (${capa.n} elementos) de este proyecto. Su archivo original (${h(capa.archivo || '')}) no se toca; puede volver a subirlo cuando quiera.</p>`, 'Quitar capa');
    if (!ok) return;
    try { await almacen().borrarCapa(S.meta.id, capa.id); }
    catch (e) { return toast(e.message, 'error'); }
    borrarVisibilidad(capa.id);
    infra.capas = infra.capas.filter((c) => c !== capa);
    pintarInfra(); dibujarInfra(); toast(`Capa «${capa.nombre}» quitada.`, 'success');
  }

  function pintarPlanta() { planta?.setOtros?.(otrosTramos()); planta?.setPostes(S.apoyos, S.sel); }

  async function ubicar(pt) { // completa lat/lon/E/N desde lo que venga
    const r = pt.E != null
      ? await rpc('geo_transformar', { sistema: 'ORIGEN_NACIONAL', puntos: [{ u: pt.E, v: pt.N }] })
      : await rpc('geo_transformar', { sistema: 'WGS84', puntos: [{ u: pt.lat, v: pt.lon }] });
    const p = r.puntos[0]; if (!p.ok) throw new Error(p.error);
    return { lat: +p.lat.toFixed(9), lon: +p.lon.toFixed(9), E: +p.E.toFixed(4), N: +p.N.toFixed(4) };
  }
  function confirmar(titulo, html, textoOk) {
    return new Promise((res) => {
      const m = modal(titulo, html, `<button class="btn" data-x>Cancelar</button><button class="btn btn-primary" data-ok>${textoOk}</button>`);
      let hecho = false; const fin = (v) => { if (hecho) return; hecho = true; m.cerrar(); res(v); };
      $('[data-x]', m.root).onclick = () => fin(false); $('[data-ok]', m.root).onclick = () => fin(true);
      $('.modal-close', m.root).addEventListener('click', () => fin(false));
      m.root.addEventListener('click', (e) => { if (e.target === m.root) fin(false); });
    });
  }
  function restaurarPosicion(i) {
    const q = S.apoyos[i], o = q?.pos_original; if (!o) return;
    cambiar(() => { Object.assign(q, { lat: o.lat, lon: o.lon, E: o.E, N: o.N, z: o.z, z_fuente: o.z_fuente }); q.orig = { ...(q.orig || {}), nota: 'posición original restaurada' }; delete q.pos_original; }, 'restaurar posición');
    planta?.enfocar?.(i);
    toast(`${q.nombre} volvió a su posición original.`, 'success');
  }
  async function eliminarTodas() {
    const n = S.apoyos.length; if (!n) return;
    const bl = S.apoyos.filter((a) => a.bloqueado).length;
    const ok = await confirmar(`¿Eliminar las ${n} estructuras?`, `<p>Se eliminarán <b>las ${n} estructuras</b> de <b>${h(S.proyecto?.nombre || S.meta?.nombre || 'este proyecto')}</b>, junto con su perfil del terreno y el último cálculo.${bl ? ` Incluye ${bl} estructura(s) bloqueada(s).` : ''}</p>
      <p class="small muted">Antes de borrar, la app guarda una <b>versión</b> del proyecto («Antes de eliminar todas las estructuras»): si se arrepiente, en <b>Proyectos → ⎘ Versiones</b> pulse <b>Restaurar</b>. También puede deshacer con Ctrl+Z mientras siga en esta pestaña.</p>`, `Sí, eliminar las ${n}`);
    if (!ok) return;
    let respaldo = false;
    try {
      if (almacen()) { await guardarServidor(); if (!S.meta.id) throw new Error('sin id'); await almacen().version(S.meta.id, `Antes de eliminar todas las estructuras (${n})`); respaldo = true; }
    } catch (e) { console.warn('Versión de respaldo:', e.message); }
    if (!respaldo && !(await confirmar('No se pudo guardar la versión de respaldo', '<p>¿Eliminar de todas formas? Solo podrá recuperarlas con Ctrl+Z mientras no cierre esta pestaña.</p>', 'Eliminar de todas formas'))) return;
    cambiar(() => { S.apoyos = []; S.terreno = []; if (S.meta) S.meta.terreno = null; S.resultado = null; S.sel = null; }, 'eliminar todas');
    toast(`${n} estructuras eliminadas.${respaldo ? ' Quedó una versión de respaldo.' : ''}`, 'success');
  }
  const UMBRAL_MOVER_M = 25; // mover más que esto pide confirmación (evita arrastres accidentales)
  async function moverPoste(i, pt) {
    const p = S.apoyos[i]; if (!p || p.bloqueado) return pintarPlanta();
    try {
      const u = await ubicar(pt);
      const d = p.lat != null ? vincenty(+p.lat, +p.lon, u.lat, u.lon) : 0;
      if (d > UMBRAL_MOVER_M) {
        const ok = await confirmar(`¿Mover ${p.nombre}?`, `<p>La estructura <b>${h(p.nombre)}</b> se movería <b>${d >= 1000 ? nf(d / 1000, 2) + ' km' : nf(d, 1) + ' m'}</b> de donde está.</p>
          <p class="small muted">Si fue un arrastre sin querer (por ejemplo, al mover el mapa), pulse <b>Cancelar</b> y la estructura queda donde estaba. Movimientos de menos de ${UMBRAL_MOVER_M} m no preguntan.</p>`, 'Sí, moverla');
        if (!ok) { pintarPlanta(); return toast(`${p.nombre} no se movió.`); }
      }
      cambiar(() => {
        const q = S.apoyos[i];
        if (!q.pos_original) q.pos_original = { lat: q.lat, lon: q.lon, E: q.E, N: q.N, z: q.z ?? null, z_fuente: q.z_fuente ?? null };
        Object.assign(q, u, { orig: { sistema: 'ORIGEN_NACIONAL', u: String(u.E), v: String(u.N), nota: 'movido en el mapa' } });
        if (S.apoyos[i].z != null) S.apoyos[i].z_fuente = 'por verificar (poste movido)';
      }, 'mover');
      S.sel = i; pintarTabla(); toast(`${p.nombre} movido. Verifique su cota Z en el nuevo sitio.`, 'warn');
    } catch (e) { toast(e.message, 'error'); pintarPlanta(); }
  }
  async function insertarPoste(i, pt) {
    const a = S.apoyos[i], b = S.apoyos[i + 1]; if (!a || !b) return;
    try {
      const u = await ubicar(pt);
      const da = Math.hypot(u.E - a.E, u.N - a.N), db = Math.hypot(u.E - b.E, u.N - b.N);
      const t = da / (da + db || 1);
      const z = a.z != null && b.z != null ? +(a.z + t * (b.z - a.z)).toFixed(3) : null;
      const nuevo = { id: nuevoId(), nombre: nombreUnico(`${a.nombre}A`), ...u, z, z_fuente: z != null ? 'interpolada (verificar)' : null,
        altura: a.poste_altura ? null : (a.altura ?? b.altura ?? null), poste_altura: a.poste_altura ?? b.poste_altura ?? null, poste_rotura: a.poste_rotura ?? null, templetes: [],
        tipo: 'S', bloqueado: false, conductor: a.conductor ?? null, orig: { sistema: 'ORIGEN_NACIONAL', u: String(u.E), v: String(u.N), nota: 'insertado en el mapa' } };
      cambiar(() => { S.apoyos.splice(i + 1, 0, nuevo); }, 'insertar');
      S.sel = i + 1; pintarPlanta(); pintarTabla(); toast(`Poste ${nuevo.nombre} insertado entre ${a.nombre} y ${b.nombre}.`, 'success');
    } catch (e) { toast(e.message, 'error'); }
  }
  // Inserta una estructura entre i e i+1 en la fracción t del vano, con la cota del terreno z
  // (desde el perfil). Copia el poste del vecino; el usuario lo ajusta después en la tabla.
  async function insertarEnPerfil(i, t, z) {
    const a = S.apoyos[i], b = S.apoyos[i + 1]; if (!a || !b) throw new Error('Vano no encontrado.');
    const terrenoVigente = S.meta.terreno && S.meta.terreno.firma === firmaTrazado();
    const susp = [a, b].find((q) => q.tipo !== 'R') || a;
    const base = { id: nuevoId(), nombre: nombreUnico(`${a.nombre}A`), tipo: 'S', bloqueado: false, conductor: a.conductor ?? null,
      poste_altura: susp.poste_altura ?? a.poste_altura ?? b.poste_altura ?? null, poste_rotura: susp.poste_rotura ?? null,
      poste_peso: null, templetes: [], altura: (susp.poste_altura ?? a.poste_altura) ? null : (a.altura ?? b.altura ?? null) };
    let nuevo;
    if (a.lat != null && b.lat != null) {
      const u = await ubicar({ lat: +a.lat + t * (b.lat - a.lat), lon: +a.lon + t * (b.lon - a.lon) });
      nuevo = { ...base, ...u, z, z_fuente: 'perfil del terreno', orig: { sistema: 'ORIGEN_NACIONAL', u: String(u.E), v: String(u.N), nota: 'colocado en el perfil' } };
    } else {
      nuevo = { ...base, x: +(+a.x + t * (b.x - a.x)).toFixed(3), y: z };
    }
    cambiar(() => {
      S.apoyos.splice(i + 1, 0, nuevo);
      if (terrenoVigente) S.meta.terreno.firma = firmaTrazado(); // el poste queda sobre el mismo recorrido
    }, 'colocar en el perfil');
    return nuevo;
  }
  // ¿Se puede mover la estructura i a lo largo de la línea (desde el perfil)? -> motivo o null
  function bloqueoMoverPerfil(i) {
    const p = S.apoyos[i]; if (!p) return 'Recalcule: la tabla cambió.';
    if (i === 0 || i === S.apoyos.length - 1) return `${p.nombre} es ${i === 0 ? 'el inicio' : 'el final'} de la línea: muévala en Estructuras y mapa.`;
    if (p.compartida) return `${p.nombre} es el poste compartido con «${p.compartida.nombre}»: se mueve en ese tramo.`;
    if (p.id && hayRed(S) && derivacionesDe(S, S.tramoId, p.id).length) return `De ${p.nombre} sale una derivación: muévala en Estructuras y mapa para no desconectar el ramal.`;
    if (p.bloqueado) return `${p.nombre} tiene las coordenadas bloqueadas (🔒). Desbloquéela en Estructuras y mapa para moverla.`;
    const d = deflexion(S.apoyos, i);
    if (d != null && d > 1) return `${p.nombre} es un vértice (deflexión ${d.toFixed(1)}°): correrla por el perfil cambiaría el trazado. Muévala en Estructuras y mapa.`;
    return null;
  }
  // Corre la estructura i dx metros a lo largo de la línea (hacia atrás o adelante), con la cota z del perfil.
  async function moverEnPerfil(i, dx, z) {
    const motivo = bloqueoMoverPerfil(i); if (motivo) throw new Error(motivo);
    const p = S.apoyos[i], q = dx < 0 ? S.apoyos[i - 1] : S.apoyos[i + 1];
    const terrenoVigente = S.meta.terreno && S.meta.terreno.firma === firmaTrazado();
    let cambio;
    if (p.lat != null && q.lat != null) {
      const L = vincenty(+p.lat, +p.lon, +q.lat, +q.lon) || 1, t = Math.min(0.98, Math.abs(dx) / L);
      const u = await ubicar({ lat: +p.lat + t * (q.lat - p.lat), lon: +p.lon + t * (q.lon - p.lon) });
      cambio = { ...u, z: +(+z).toFixed(2), z_fuente: 'perfil del terreno', orig: { sistema: 'ORIGEN_NACIONAL', u: String(u.E), v: String(u.N), nota: 'movida en el perfil' } };
    } else {
      cambio = { x: +(+p.x + dx).toFixed(3), y: +(+z).toFixed(2) };
    }
    cambiar(() => {
      const r = S.apoyos[i];
      if (!r.pos_original && r.lat != null) r.pos_original = { lat: r.lat, lon: r.lon, E: r.E, N: r.N, z: r.z ?? null, z_fuente: r.z_fuente ?? null };
      Object.assign(r, cambio);
      if (terrenoVigente) S.meta.terreno.firma = firmaTrazado(); // sigue sobre el mismo recorrido (vértice recto)
    }, 'mover en el perfil');
    return p;
  }
  async function agregarPoste(pt) {
    try {
      const u = await ubicar(pt); const ult = S.apoyos[S.apoyos.length - 1];
      const nuevo = { id: nuevoId(), nombre: nombreUnico(`AP-${String(S.apoyos.length + 1).padStart(3, '0')}`), ...u, z: null, z_fuente: null,
        altura: ult?.altura ?? null, tipo: 'S', bloqueado: false, orig: { sistema: 'ORIGEN_NACIONAL', u: String(u.E), v: String(u.N), nota: 'agregado en el mapa' } };
      cambiar(() => { S.apoyos.push(nuevo); }, 'agregar');
      S.sel = S.apoyos.length - 1; pintarPlanta(); pintarTabla(); toast(`Poste ${nuevo.nombre} agregado. Ingrese su cota Z.`, 'success');
    } catch (e) { toast(e.message, 'error'); }
  }
  async function medir(a, b) {
    const pa = a.lat != null ? a : await ubicar(a), pb = b.lat != null ? b : await ubicar(b);
    const r = await S.motor.rpc('geo_distancia', { a: pa, b: pb });
    return r.ok ? r.distancia_m : null;
  }

  async function editarCampo(i, k, v) {
    const p = S.apoyos[i];
    try {
      if (['lat', 'lon'].includes(k)) {
        const r = await rpc('geo_transformar', { sistema: 'WGS84', puntos: [{ u: k === 'lat' ? v : p.lat, v: k === 'lon' ? v : p.lon }] });
        const q = r.puntos[0]; if (!q.ok) throw new Error(q.error);
        return cambiar(() => Object.assign(S.apoyos[i], { lat: +q.lat.toFixed(9), lon: +q.lon.toFixed(9), E: +q.E.toFixed(4), N: +q.N.toFixed(4), orig: { sistema: 'WGS84', u: String(k === 'lat' ? v : p.lat), v: String(k === 'lon' ? v : p.lon), nota: 'editado' } }), 'coordenadas');
      }
      if (['E', 'N'].includes(k)) {
        const u = await ubicar({ E: k === 'E' ? num(v) : p.E, N: k === 'N' ? num(v) : p.N });
        return cambiar(() => Object.assign(S.apoyos[i], u, { orig: { sistema: 'ORIGEN_NACIONAL', u: String(u.E), v: String(u.N), nota: 'editado' } }), 'coordenadas');
      }
      if (['z', 'altura', 'poste_altura', 'poste_rotura', 'poste_peso', 'pata'].includes(k)) {
        const n = num(v); if (Number.isNaN(n)) throw new Error(`Valor no numérico: «${v}»`);
        return cambiar(() => { S.apoyos[i][k] = n; if (k === 'z' && n != null) S.apoyos[i].z_fuente = 'manual'; if (k === 'z' && n == null) S.apoyos[i].z_fuente = null; }, k);
      }
      cambiar(() => { S.apoyos[i][k] = v === '' ? null : v; }, k);
    } catch (e) { toast(e.message, 'error'); pintarTabla(); }
  }
  async function duplicar(i) {
    const p = S.apoyos[i];
    const u = await ubicar({ E: p.E + 5, N: p.N + 5 });
    const nuevo = { ...C.clon(p), ...u, id: nuevoId(), nombre: nombreUnico(`${p.nombre}-copia`), bloqueado: false, z_fuente: p.z != null ? 'por verificar (poste movido)' : null, orig: { sistema: 'ORIGEN_NACIONAL', u: String(u.E), v: String(u.N), nota: 'duplicado' } };
    cambiar(() => { S.apoyos.splice(i + 1, 0, nuevo); S.sel = i + 1; }, 'duplicar');
  }
  async function eliminar(i) {
    const p = S.apoyos[i]; if (!p) return;
    if (p.compartida) return toast(`${p.nombre} es el poste de arranque de esta derivación: pertenece a «${p.compartida.nombre}». Para quitar la derivación use 🗑 Quitar tramo.`, 'warn');
    if (p.bloqueado) return toast('El poste está bloqueado. Desbloquéelo para eliminarlo.', 'warn');
    const hijos = p.id ? derivacionesDe(S, S.tramoId, p.id) : [];
    if (hijos.length && !(await confirmar(`¿Eliminar ${p.nombre}?`, `<p>De <b>${h(p.nombre)}</b> sale(n) ${hijos.map((t) => `«${h(t.nombre)}»`).join(', ')}. Si la elimina, esa derivación queda sin poste de arranque (se calcula sola, sin sumar cargas).</p>`, 'Eliminar de todas formas'))) return;
    cambiar(() => { S.apoyos.splice(i, 1); S.sel = -1; }, 'eliminar');
    toast(`Poste ${p.nombre} eliminado (Ctrl+Z para deshacer).`);
  }

  // ------------------------------------------------------------- atajos
  document.addEventListener('keydown', (e) => {
    if (e.target.matches('input, textarea, select')) return;
    if (e.ctrlKey && e.key.toLowerCase() === 'z') { e.preventDefault(); deshacer(); }
    if (e.ctrlKey && e.key.toLowerCase() === 'y') { e.preventDefault(); rehacer(); }
    if (e.ctrlKey && e.key.toLowerCase() === 's') { e.preventDefault(); guardarServidor(false); }
    if (e.key === 'Delete' && S.vista === 'datos' && S.sel >= 0) eliminar(S.sel);
  });

  return {
    titulos: { proyectos: 'Proyectos' },
    vistas: { proyectos: vistaProyectos },
    enlaces: { proyectos: enlazarProyectos },
    vistaEstructuras, enlazarEstructuras,
    asistente, cambiar, topografia: modalCurvas, elegirTopografia, deshacer, rehacer, guardarServidor, crearProyecto, sincronizarAlIniciar, insertarEnPerfil, moverEnPerfil, bloqueoMoverPerfil, editar: editarCampo, eliminar, programarGuardado, hayGeo, rpc, listaSistemas,
  };
}

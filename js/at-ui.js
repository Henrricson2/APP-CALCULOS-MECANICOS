// Alta tensión (115 / 230 kV): piezas de interfaz propias. Un proyecto de media tensión no usa
// nada de este archivo: cada tipo de proyecto tiene sus parámetros, estructuras y resultados.

export const esAT = (S) => S.proyecto?.tipo_linea === 'AT';
export const nivelAT = (S) => String(S.proyecto?.at?.nivel || '115');
export const infoNivel = (S, nivel = nivelAT(S)) => S.infoAT?.niveles?.[nivel] || { torres: [], limites: {}, defectos: {} };
export const catalogoAT = (S, nivel) => infoNivel(S, nivel).torres || [];
export const torreAT = (S, cod, nivel) => catalogoAT(S, nivel).find((t) => t.codigo === String(cod || '').toUpperCase()) || null;
const SERIES = { sencillo: 'Circuito sencillo · torres A, B, C, D', doble: 'Doble circuito · torres 2A, 2B, 2C, 2D', postes: 'Postes doble circuito · PS, PA, PT' };
const FUNC = { S: 'Suspensión', R: 'Retención', T: 'Terminal' };

/** Convierte el proyecto abierto en alta tensión con los valores por defecto del nivel. */
export function aplicarAT(S, clon, nivel = '115', serie) {
  const inf = infoNivel(S, nivel), def = inf.defectos || {};
  const base = clon(S.defaults.at || {});
  S.proyecto.tipo_linea = 'AT';
  S.proyecto.at = { ...base, ...(S.proyecto.at || {}), nivel: String(nivel), serie: serie || S.proyecto.at?.serie || 'sencillo',
    variante_defecto: def.variante_defecto ?? 3, peso_cadena_susp_kgf: def.peso_cadena_susp_kgf ?? 55, peso_cadena_ret_kgf: def.peso_cadena_ret_kgf ?? 110, limites: {} };
  if (def.conductor && S.conductores[def.conductor]) S.proyecto.conductor = clon(S.conductores[def.conductor]);
  S.proyecto.criterios.tension_kv = +nivel;
  S.proyecto.circuitos = [];
  if (!S.proyecto.nombre || /media tensión/i.test(S.proyecto.nombre)) S.proyecto.nombre = `Proyecto de línea de ${nivel} kV`;
}
/** Vuelve a media tensión con los criterios por defecto (EH-RAA-004). */
export function aplicarMT(S, clon) {
  S.proyecto.tipo_linea = 'MT';
  S.proyecto.criterios = clon(S.defaults.criterios);
  S.proyecto.conductor = clon(S.defaults.conductor);
}

export function etiquetaTipo(S) {
  return esAT(S) ? `Alta tensión ${nivelAT(S)} kV` : 'Media tensión';
}

// ------------------------------------------------------------------ estructuras (tabla y formulario)
export function opcionesTorre(S, sel = '', h) {
  const cat = catalogoAT(S);
  const fams = [...new Set(cat.map((t) => t.familia))];
  const v = String(sel || '').toUpperCase();
  return `<option value="" ${!v ? 'selected' : ''}>Auto (por ángulo)</option>${fams.map((f) => {
    const ts = cat.filter((t) => t.familia === f);
    return `<optgroup label="${h(`${f} · ${FUNC[ts[0].funcion]} hasta ${ts[0].ang_max}°`)}">${ts.map((t) => `<option value="${t.codigo}" ${t.codigo === v ? 'selected' : ''}>${h(t.codigo)} · ${t.H} m</option>`).join('')}</optgroup>`;
  }).join('')}${v && !cat.some((t) => t.codigo === v) ? `<option selected value="${h(v)}">${h(v)} (no existe)</option>` : ''}`;
}
export function opcionesPata(S, cod, sel = 0) {
  const t = torreAT(S, cod);
  const patas = t && !t.patas ? [0] : (S.infoAT?.patas || [0, 1.5, 3, 4.5, 6, 7.5, 9]);
  return patas.map((p) => `<option value="${p}" ${Math.abs(+sel - p) < 0.01 ? 'selected' : ''}>${p ? `+${String(p).replace('.', ',')} m` : '0'}</option>`).join('');
}
/** Torre asignada en el último cálculo (para las estructuras en «Auto»). */
export function torreCalculada(S, i) {
  const t = S.resultado?.at?.torres; if (!t) return null;
  const c = t.columnas.indexOf('Torre'); return t.filas[i]?.[c] ?? null;
}
export function faseBajaAT(S, a, i) {
  const cod = a.torre || torreCalculada(S, i);
  const t = torreAT(S, cod); if (!t) return null;
  return { valor: +(t.fase_baja + (t.patas ? (+a.pata || 0) : 0)).toFixed(2), cod, auto: !a.torre };
}

// ------------------------------------------------------------------ parámetros
export function tarjetasParametrosAT(S, { h, nf }) {
  const at = S.proyecto.at || {}, nivel = nivelAT(S), inf = infoNivel(S), g = at.guarda || {};
  const dist = S.infoAT?.distancias || {};
  const campo = (path, etq, val, ayuda = '', extra = '') => `<label class="field-group"><span class="field-label">${etq}</span><input class="input" data-path="${path}" inputmode="decimal" value="${h(val ?? '')}" ${extra}>${ayuda ? `<span class="field-help">${ayuda}</span>` : ''}</label>`;
  const fams = [...new Set(inf.torres.map((t) => t.familia))];
  const lim = (f, k) => at.limites?.[f]?.[k];
  const filasLim = fams.map((f) => {
    const sup = inf.limites?.[f] || {};
    const celda = (k) => `<td><input class="input" data-lim="${f}.${k}" inputmode="decimal" placeholder="${h(sup[k] ?? '')}" value="${h(lim(f, k) ?? '')}" style="width:84px"></td>`;
    const t0 = inf.torres.find((t) => t.familia === f);
    return `<tr><td><b>${h(f)}</b><div class="small muted">${h(t0?.descripcion || '')}</div></td>${['ang_max', 'eolo_max', 'grav_max', 'grav_min'].map(celda).join('')}</tr>`;
  }).join('');
  const filasCat = inf.torres.map((t) => `<tr><td><img class="at-mini" src="${imgTorre(S, t.codigo)}" alt="" loading="lazy"></td><td><b>${h(t.codigo)}</b></td><td>${h(t.descripcion)}</td><td>${FUNC[t.funcion]}</td><td class="num">${t.circuitos}</td><td class="num">${nf(t.ang_max)}°</td><td class="num">${nf(t.H)}</td><td class="num">${nf(t.fase_baja)}</td><td class="num">${nf(t.fase_alta)}</td><td class="num">${nf(t.guarda)}</td><td>${t.patas ? '0 a 9 m' : '—'}</td><td class="small">${h(t.estado)}</td></tr>`).join('');
  const opcGuarda = Object.keys(S.infoAT?.guardas || {}).map((k) => `<option>${h(k)}</option>`).join('');
  return `
    <div class="card at-card"><div class="section-head"><h2>Alta tensión · torres ${h(nivel)} kV</h2><span class="muted small">${h(inf.nombre || '')}</span></div>
      <div class="form-grid cols-3">
        <label class="field-group"><span class="field-label">Nivel de tensión</span><select class="select" id="at-nivel"><option value="115" ${nivel === '115' ? 'selected' : ''}>115 kV</option><option value="230" ${nivel === '230' ? 'selected' : ''}>230 kV</option></select><span class="field-help">Cambia el catálogo de torres, el conductor y las distancias RETIE</span></label>
        <label class="field-group"><span class="field-label">Serie de estructuras</span><select class="select" data-path="at.serie" data-texto="1" data-rerender="1">${Object.entries(SERIES).map(([k, v]) => `<option value="${k}" ${at.serie === k ? 'selected' : ''}>${h(v)}</option>`).join('')}</select><span class="field-help">Para las estructuras en «Auto»: la familia sale del ángulo de deflexión</span></label>
        <label class="field-group"><span class="field-label">Altura por defecto (variante)</span><select class="select" data-path="at.variante_defecto">${[1, 2, 3, 4, 5].map((v) => `<option value="${v}" ${+at.variante_defecto === v ? 'selected' : ''}>${v} (p. ej. A${v})</option>`).join('')}</select><span class="field-help">Torres automáticas. «Ajustar alturas» las sube donde falte distancia</span></label>
        <label class="field-group"><span class="field-label">Terreno (distancia RETIE)</span><select class="select" data-path="at.terreno" data-texto="1">${Object.entries(dist).map(([k, d]) => `<option value="${k}" ${at.terreno === k ? 'selected' : ''}>${h(d.descripcion)} · ${nf(d.valores[nivel])} m</option>`).join('')}</select><span class="field-help">RETIE Tabla 3.10.2.a. Se corrige +3 % por cada 300 m sobre 1000 m s. n. m.</span></label>
        <label class="field-group"><span class="field-label">Altitud media (m s. n. m.)</span><input class="input" data-path="at.altitud_m" data-nulo="1" inputmode="decimal" placeholder="automática (cotas de la línea)" value="${h(at.altitud_m ?? '')}"></label>
        ${campo('at.margen_m', 'Margen adicional de diseño (m)', at.margen_m ?? 0, 'Se suma a la distancia RETIE')}
        ${campo('at.peso_cadena_susp_kgf', 'Peso cadena de suspensión (kgf/fase)', at.peso_cadena_susp_kgf)}
        ${campo('at.peso_cadena_ret_kgf', 'Peso cadena de retención (kgf/fase/lado)', at.peso_cadena_ret_kgf)}
        ${campo('at.oscilacion_max_grados', 'Oscilación máx. de la cadena (°)', at.oscilacion_max_grados ?? 55, 'Con el viento de la hipótesis de cargas (supuesto)')}
        ${campo('at.factor_rotura_susp', 'Rotura en suspensión (× tiro)', at.factor_rotura_susp ?? 0.5, '1 conductor roto: carga longitudinal')}
        ${campo('at.factor_rotura_ret', 'Rotura en retención (× tiro)', at.factor_rotura_ret ?? 1)}
        ${campo('criterios.desperdicio_conductor', 'Desperdicio de conductor (fracción)', S.proyecto.criterios.desperdicio_conductor, '0.03 = 3 %')}
        ${campo('criterios.fluencia_delta_t_c', 'Fluencia: Δt equivalente (°C)', S.proyecto.criterios.fluencia_delta_t_c)}
        <label class="field-group"><span class="field-label">Hipótesis de cargas en torres</span><select class="select" data-path="criterios.hipotesis_estructuras" data-texto="1">${Object.keys(S.proyecto.hipotesis).map((k) => `<option ${k === (S.proyecto.criterios.hipotesis_estructuras || 'TMAX') ? 'selected' : ''}>${k}</option>`).join('')}</select></label>
        ${campo('salida.exageracion_vertical_perfil', 'Escala vertical del perfil (Y n:1)', S.proyecto.salida.exageracion_vertical_perfil ?? 5)}
      </div>
      <p class="small muted" style="margin:10px 0 0">La altura que gobierna la distancia al terreno es la de la <b>fase más baja</b> de cada torre (grapa al final de la cadena en suspensión, cruceta en retención) más su pata. Las torres de retención (B, C, D, 2B…, PA, PT, E, CR) cortan las secciones de tendido.</p></div>
    <div class="card"><div class="section-head"><h2>Cable de guarda</h2><select class="select" id="sel-guarda" style="max-width:300px"><option value="">Biblioteca de cables de guarda…</option>${opcGuarda}</select></div>
      <div class="form-grid cols-3">
        <label class="field-group"><span class="field-label">Nombre</span><input class="input" data-path="at.guarda.nombre" data-texto="1" value="${h(g.nombre)}"></label>
        ${campo('at.guarda.seccion_mm2', 'Sección (mm²)', g.seccion_mm2)}
        ${campo('at.guarda.carga_rotura_kgf', 'Carga de rotura (kgf)', g.carga_rotura_kgf)}
        ${campo('at.guarda.peso_kgf_m', 'Peso (kgf/m)', g.peso_kgf_m)}
        ${campo('at.guarda.modulo_elasticidad', 'Módulo E (kgf/mm²)', g.modulo_elasticidad)}
        ${campo('at.guarda.coef_dilatacion', 'Coef. dilatación α (1/°C)', g.coef_dilatacion)}
        ${campo('at.guarda.diametro_mm', 'Diámetro (mm)', g.diametro_mm)}
        ${campo('at.guarda_factor_flecha', 'Flecha del guarda / flecha del conductor (EDS)', at.guarda_factor_flecha ?? 0.9, '0,90: el guarda cuelga un 10 % menos que el conductor')}
      </div></div>
    <div class="card"><div class="section-head"><h2>Límites de las familias</h2><span class="muted small">Supuestos de anteproyecto: no venían en los planos. Vacío = valor gris</span></div>
      <div class="table-wrap" style="max-height:none"><table><thead><tr><th>Familia</th><th>Ángulo máx. (°)</th><th>Vano viento máx. (m)</th><th>Vano peso máx. (m)</th><th>Vano peso mín. (m)</th></tr></thead><tbody>${filasLim}</tbody></table></div>
      <div class="actions" style="margin-top:8px"><button class="btn btn-small" id="at-lim-reset">Volver a los supuestos</button></div></div>
    <div class="card"><div class="section-head"><h2>Catálogo de torres ${h(nivel)} kV</h2><span class="muted small">De los DXF de familias · alturas sobre el terreno sin pata</span></div>
      <p class="small muted" style="margin-top:0">${h(inf.notas || '')}</p>
      <div class="table-wrap" style="max-height:420px"><table><thead><tr><th></th><th>Torre</th><th>Descripción</th><th>Función</th><th>Circ.</th><th>Ángulo</th><th>H (m)</th><th>Fase baja (m)</th><th>Fase alta (m)</th><th>Guarda (m)</th><th>Patas</th><th>Estado</th></tr></thead><tbody>${filasCat}</tbody></table></div></div>`;
}

export function enlazarParametrosAT(vc, C) {
  const { S, $, $$, num, toast, marcarCambio, ir, clon, modal } = C;
  const nv = $('#at-nivel', vc);
  if (nv) nv.onchange = () => {
    const nuevo = nv.value;
    const m = modal(`Cambiar a ${nuevo} kV`, `<p>Se carga el catálogo de torres de <b>${nuevo} kV</b>, su conductor típico, los pesos de cadenas y las distancias RETIE. Las estructuras que tengan una torre elegida a mano que no exista en ${nuevo} kV pasan a «Auto».</p>`,
      '<button class="btn" data-x>Cancelar</button><button class="btn btn-primary" data-ok>Cambiar</button>');
    $('[data-x]', m.root).onclick = () => { nv.value = nivelAT(S); m.cerrar(); };
    $('[data-ok]', m.root).onclick = () => {
      aplicarAT(S, clon, nuevo);
      const cods = new Set(catalogoAT(S).map((t) => t.codigo));
      S.apoyos.forEach((a) => { if (a.torre && !cods.has(a.torre)) a.torre = ''; });
      m.cerrar(); marcarCambio(); ir('parametros', true); toast(`Proyecto en ${nuevo} kV.`, 'success');
    };
  };
  const sg = $('#sel-guarda', vc);
  if (sg) sg.onchange = () => {
    const g = S.infoAT?.guardas?.[sg.value]; if (!g) return;
    S.proyecto.at.guarda = clon(g); marcarCambio(); ir('parametros', true); toast(`Cable de guarda ${g.nombre} cargado.`, 'success');
  };
  $$('[data-lim]', vc).forEach((el) => el.addEventListener('change', () => {
    const [f, k] = el.dataset.lim.split('.');
    const n = num(el.value);
    if (Number.isNaN(n)) { el.classList.add('bad'); return toast(`Valor inválido: «${el.value}»`, 'warn'); }
    el.classList.remove('bad');
    const L = (S.proyecto.at.limites ||= {});
    L[f] = { ...(L[f] || {}) };
    if (n == null) delete L[f][k]; else L[f][k] = n;
    if (!Object.keys(L[f]).length) delete L[f];
    marcarCambio();
  }));
  const rl = $('#at-lim-reset', vc);
  if (rl) rl.onclick = () => { S.proyecto.at.limites = {}; marcarCambio(); ir('parametros', true); toast('Límites de las familias: supuestos de anteproyecto.'); };
}

// ------------------------------------------------------------------ resumen y resultados
export function tarjetasResumenAT(r, { h, nf }) {
  const s = r.resumen, nMal = s['Torres que no cumplen'] || 0, nG = s['Vanos con guarda cerca de la fase'] || 0;
  const claveG = Object.keys(s).find((k) => k.startsWith('Cable de guarda total'));
  return `<div class="card stat ${nMal ? 'alert' : 'good'}"><span class="stat-label">Torres que no cumplen</span><span class="stat-value">${nMal}</span><span class="stat-note ${nMal ? 'note-warn' : 'note-good'}">ángulo, vanos viento/peso u oscilación · <a href="#resultados" data-tabres="at_torres">ver</a></span></div>
    <div class="card stat"><span class="stat-label">Distancia RETIE aplicada</span><span class="stat-value">${nf(s['Distancia mínima al terreno aplicada (m)'], 2)}<small>m</small></span><span class="stat-note">${h(s['Tipo de línea'] || '')}</span></div>
    <div class="card stat ${nG ? 'alert' : ''}"><span class="stat-label">Cable de guarda</span><span class="stat-value" style="font-size:18px">${h(s['Cable de guarda'] || '')}</span><span class="stat-note ${nG ? 'note-warn' : ''}">${claveG ? `${nf(s[claveG], 0)} m para compra` : ''}${nG ? ` · ${nG} vano(s) cerca de la fase` : ''} · <a href="#resultados" data-tabres="at_guarda">ver</a></span></div>`;
}
export function tabsAT(r) {
  return r.at ? [['at_torres', 'Torres'], ['at_cargas', 'Árbol de cargas'], ['at_guarda', 'Cable de guarda']] : [];
}
export function tablaAT(r, k) {
  return { at_torres: r.at?.torres, at_cargas: r.at?.cargas, at_guarda: r.at?.guarda }[k] || null;
}

// ------------------------------------------------------------------ buscador visual de torres (como el de EH en MT)
export const imgTorre = (S, cod, nivel) => `torres_at/${nivel || nivelAT(S)}/${String(cod).replace(/[^A-Za-z0-9]+/g, '_')}.svg`;
const GRUPOS = { S: 'Suspensión', R: 'Retención', T: 'Terminal' };

/** Torre automática en el navegador (misma regla que el motor: la familia más liviana que admite el ángulo). */
export function torreAutoJS(S, ang, extremo, retencion) {
  const at = S.proyecto.at || {}, inf = infoNivel(S);
  const fams = (S.infoAT?.series || {})[at.serie] || ['A', 'B', 'C', 'D'];
  const lim = (f) => ({ ...(inf.limites?.[f] || {}), ...(at.limites?.[f] || {}) });
  let fam = extremo ? fams.at(-1) : (fams.find((f) => (lim(f).ang_max ?? 0) >= (ang || 0) - 1e-9) || fams.at(-1));
  if (!extremo && retencion && fam === fams[0]) fam = fams[1];
  const ts = inf.torres.filter((t) => t.familia === fam);
  if (ts.length === 1 && !ts[0].variante) return ts[0].codigo;
  const v = +at.variante_defecto || 3;
  return ts.slice().sort((a, b) => Math.abs(a.variante - v) - Math.abs(b.variante - v) || b.variante - a.variante)[0]?.codigo || null;
}

export function abrirSelectorAT(C, i, { deflexion, onElegir }) {
  const { S, $, $$, h, nf, modal } = C;
  const ap = S.apoyos[i], n = S.apoyos.length, inf = infoNivel(S);
  const extremo = i === 0 || i === n - 1;
  const ang = deflexion ? deflexion(S.apoyos, i) : null;
  const sugCod = torreAutoJS(S, ang ?? 0, extremo, ap.tipo === 'R');
  const sugT = torreAT(S, sugCod);
  const sugTxt = extremo ? `${i === 0 ? 'Inicio' : 'Fin'} de la línea → terminal: ${sugCod}`
    : ang == null ? 'Sin coordenadas para calcular el ángulo' : `Ángulo ${nf(ang, 1)}° → ${sugT ? `${GRUPOS[sugT.funcion].toLowerCase()} ${sugCod}` : sugCod} (la familia más liviana que lo admite)`;
  const nivP = nivelAT(S);
  const st = { q: '', funcion: '', circ: '', nivel: nivP, sel: ap.torre ? `${nivP}|${ap.torre}` : '', pata: +ap.pata || 0 };
  const otro = (t) => t.nivel !== nivP;
  const chips = (k, ops, todas) => `<div class="eh-chips" data-f="${k}"><button class="chip ${!st[k] ? 'on' : ''}" data-v="">${todas}</button>${ops.map(([v, t]) => `<button class="chip ${st[k] === v ? 'on' : ''}" data-v="${v}">${h(t)}</button>`).join('')}</div>`;
  const m = modal(`Torre de alta tensión · ${ap.nombre}`, `
    <div class="eh-sel at-sel">
      <div class="eh-sug">💡 ${h(sugTxt)}${ap.torre ? ` · Actual: <b>${h(ap.torre)}</b>${+ap.pata ? ` + pata ${nf(ap.pata, 1)} m` : ''}` : ' · Actual: <b>Auto</b>'}</div>
      <div class="at-nivel-fil"><span class="small"><b>Tensión</b></span><div class="eh-chips" id="at-niv"></div><span class="small muted">Proyecto en <b>${nivP} kV</b></span></div>
      <div id="at-prev" class="at-prev" hidden></div>
      <input class="input" id="at-q" placeholder="Buscar: código o palabras (ej. «A3», «retención», «doble», «poste»)" autocomplete="off">
      <div id="at-filtros"></div>
      <div class="small muted" id="at-cuenta"></div>
      <div class="eh-lista at-lista" id="at-lista"></div>
      <div class="at-pie"><label class="small">Pata de extensión <select class="select" id="at-pata" style="width:auto"></select></label>
        <label class="small" style="display:flex;gap:6px;align-items:center"><input type="checkbox" id="at-todas"> Aplicar también a las demás estructuras en «Auto»</label></div>
    </div>`, `<button class="btn" data-auto>Usar «Auto» (por ángulo)</button><button class="btn" data-x>Cerrar</button>`);
  $('.modal', m.root).style.width = 'min(1040px, 100%)';
  $('[data-x]', m.root).onclick = m.cerrar;
  $('[data-auto]', m.root).onclick = () => { const todas = !!$('#at-todas', m.root)?.checked; m.cerrar(); onElegir('', 0, todas); };
  const norm = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const torreSel = () => { const [nv, c] = st.sel ? st.sel.split('|') : [nivP, sugCod]; return torreAT(S, c, nv); };
  const pataSel = () => { const t = torreSel(); $('#at-pata', m.root).innerHTML = opcionesPata(S, t?.codigo, st.pata); $('#at-pata', m.root).disabled = !!t && !t.patas; };
  $('#at-pata', m.root).onchange = (ev) => { st.pata = +ev.target.value; };
  const usar = (cod, nivel = nivP) => {
    const t = torreAT(S, cod, nivel), todas = !!$('#at-todas', m.root)?.checked;
    const pata = t?.patas ? st.pata : 0;
    if (nivel === nivP) { m.cerrar(); return onElegir(cod, pata, todas, nivel); }
    // torre del otro nivel: un proyecto usa un solo catálogo (115 o 230 kV) → se ofrece cambiar el proyecto
    const c = modal(`¿Cambiar el proyecto a ${nivel} kV?`, `<p>La torre <b>${h(cod)}</b> es de la familia de <b>${nivel} kV</b> y el proyecto está en <b>${nivP} kV</b>. Un proyecto usa un solo catálogo de torres.</p>
      <p>Si continúa, el proyecto pasa a ${nivel} kV: se carga el conductor típico, los pesos de cadenas y las distancias RETIE de ${nivel} kV, y las estructuras con torre elegida a mano que no exista en ${nivel} kV pasan a «Auto». Puede volver a cambiarlo en Parámetros → Tipo de proyecto.</p>`,
      '<button class="btn" data-x>Cancelar</button><button class="btn btn-primary" data-ok>Cambiar a ' + nivel + ' kV y usar ' + h(cod) + '</button>');
    $('[data-x]', c.root).onclick = c.cerrar;
    $('[data-ok]', c.root).onclick = () => { c.cerrar(); m.cerrar(); onElegir(cod, pata, todas, nivel); };
  };
  function vista(t) {
    const box = $('#at-prev', m.root);
    box.hidden = false;
    const fases = [...new Set(t.fases.map((f) => f[1]))].sort((a, b) => a - b);
    box.innerHTML = `<div class="at-prev-img"><img src="${imgTorre(S, t.codigo, t.nivel)}" alt="${h(t.codigo)}"></div>
      <div class="at-prev-info"><div class="at-prev-head"><b>${h(t.codigo)}</b><span class="badge ${otro(t) ? 'badge-orange' : 'badge-blue'}">${t.nivel} kV</span><span>${h(t.descripcion)}</span><button class="btn btn-small" id="at-prev-x">Cerrar</button></div>
        <table class="at-ficha"><tbody>
          <tr><th>Función</th><td>${GRUPOS[t.funcion]} · ángulo hasta ${nf(t.ang_max)}°</td></tr>
          <tr><th>Circuitos</th><td>${t.circuitos} (${t.n_fases} fases, ${t.n_guardas} cable(s) de guarda)</td></tr>
          <tr><th>Altura total</th><td>${nf(t.H, 2)} m${t.patas ? ' + pata (0 a 9 m)' : ' (sin patas)'}</td></tr>
          <tr><th>Fases (m sobre el terreno)</th><td>${fases.map((v) => nf(v, 2)).join(' · ')}</td></tr>
          <tr><th>Fase más baja</th><td><b>${nf(t.fase_baja, 2)} m</b> · gobierna la distancia al terreno</td></tr>
          <tr><th>Cable de guarda</th><td>${nf(t.guarda, 2)} m</td></tr>
          <tr><th>Estado en el catálogo</th><td>${h(t.estado)}</td></tr></tbody></table>
        ${otro(t) ? `<p class="small" style="color:var(--warn,#b45309)">⚠ Torre de ${t.nivel} kV: al usarla el proyecto pasa de ${nivP} a ${t.nivel} kV.</p>` : ''}
        <div class="actions"><button class="btn btn-primary" id="at-prev-usar">Usar ${h(t.codigo)}${otro(t) ? ` (${t.nivel} kV)` : ''}</button></div></div>`;
    $('#at-prev-x', m.root).onclick = () => { box.hidden = true; };
    $('#at-prev-usar', m.root).onclick = () => usar(t.codigo, t.nivel);
    box.scrollIntoView({ block: 'nearest' });
  }
  const niveles = Object.keys(S.infoAT?.niveles || { 115: 1, 230: 1 }).sort();
  function pintar() {
    $('#at-niv', m.root).innerHTML = [...niveles.map((v) => [v, `${v} kV`]), ['', 'Ambas']].map(([v, t]) => `<button class="chip ${st.nivel === v ? 'on' : ''}" data-v="${v}">${h(t)}${v === nivP ? ' · proyecto' : ''}</button>`).join('');
    $$('#at-niv button', m.root).forEach((b) => b.onclick = () => { st.nivel = b.dataset.v; pintar(); });
    $('#at-filtros', m.root).innerHTML = chips('funcion', [['S', 'Suspensión'], ['R', 'Retención'], ['T', 'Terminal']], 'Todas las funciones') + chips('circ', [['1', 'Un circuito'], ['2', 'Dos circuitos'], ['4', 'Cuatro']], 'Todos los circuitos');
    $$('#at-filtros .eh-chips', m.root).forEach((g) => $$('button', g).forEach((b) => b.onclick = () => { st[g.dataset.f] = b.dataset.v; pintar(); }));
    const q = norm(st.q);
    const base = (st.nivel ? [st.nivel] : [nivP, ...niveles.filter((v) => v !== nivP)]).flatMap((nv) => catalogoAT(S, nv).map((t) => ({ ...t, nivel: nv })));
    let lista = base.filter((t) => (!st.funcion || t.funcion === st.funcion) && (!st.circ || String(t.circuitos) === st.circ)
      && (!q || q.split(/\s+/).every((p) => norm(`${t.codigo} ${t.descripcion} ${GRUPOS[t.funcion]} ${t.circuitos > 1 ? 'doble' : 'sencillo'} ${t.patas ? '' : 'poste'} ${t.nivel}kv ${t.nivel}`).includes(p))));
    const sugFam = sugT?.familia;
    if (sugFam && !st.funcion && !q) lista = [...lista.filter((t) => !otro(t) && t.familia === sugFam), ...lista.filter((t) => otro(t) || t.familia !== sugFam)];
    const nOtro = lista.filter(otro).length;
    $('#at-cuenta', m.root).textContent = `${lista.length} torre(s)${st.nivel ? ` de ${st.nivel} kV` : ` (${lista.length - nOtro} de ${nivP} kV y ${nOtro} de otro nivel)`}${sugFam && !st.funcion && !q && st.nivel !== '' && !otro({ nivel: st.nivel }) ? ` · primero la familia ${sugFam}` : ''}${st.nivel && st.nivel !== nivP ? ` · elegir una cambia el proyecto a ${st.nivel} kV` : ''}`;
    $('#at-lista', m.root).innerHTML = lista.map((t) => `
      <div class="eh-card at-card-t ${st.sel === `${t.nivel}|${t.codigo}` ? 'sel' : ''} ${!otro(t) && t.codigo === sugCod ? 'sug' : ''}" data-c="${h(t.codigo)}" data-n="${t.nivel}" tabindex="0">
        <img loading="lazy" src="${imgTorre(S, t.codigo, t.nivel)}" alt="">
        <div class="eh-info"><b>${h(t.codigo)} <span class="badge ${otro(t) ? 'badge-orange' : 'badge-blue'}">${t.nivel} kV</span>${!otro(t) && t.codigo === sugCod ? ' <span class="badge badge-gold">sugerida</span>' : ''}</b><div class="small">${h(t.descripcion)}</div>
          <div class="eh-tags"><span class="badge ${t.funcion === 'S' ? 'badge-green' : 'badge-orange'}">${GRUPOS[t.funcion]} ≤ ${nf(t.ang_max)}°</span><span class="badge">H ${nf(t.H, 1)} m</span><span class="badge">fase baja ${nf(t.fase_baja, 1)} m</span>${t.circuitos > 1 ? `<span class="badge badge-gold">${t.circuitos} circuitos</span>` : ''}${t.patas ? '' : '<span class="badge">sin patas</span>'}</div>
          <div class="eh-acc"><button class="btn btn-small btn-primary" data-usar>Usar</button><button class="btn btn-small" data-ver>Ver grande</button></div></div></div>`).join('') || '<p class="muted">Sin resultados.</p>';
    $$('.at-card-t', m.root).forEach((c) => {
      const nv = c.dataset.n, t = { ...torreAT(S, c.dataset.c, nv), nivel: nv };
      $('[data-usar]', c).onclick = (ev) => { ev.stopPropagation(); usar(t.codigo, nv); };
      $('[data-ver]', c).onclick = (ev) => { ev.stopPropagation(); vista(t); };
      c.onclick = () => { st.sel = `${nv}|${t.codigo}`; $$('.at-card-t', m.root).forEach((x) => x.classList.toggle('sel', x === c)); pataSel(); vista(t); };
      c.ondblclick = () => usar(t.codigo, nv);
      c.onkeydown = (ev) => { if (ev.key === 'Enter') usar(t.codigo, nv); };
    });
  }
  const qi = $('#at-q', m.root);
  qi.oninput = () => { st.q = qi.value; pintar(); };
  pataSel(); pintar();
  const actual = torreAT(S, ap.torre); if (actual) vista({ ...actual, nivel: nivP });
  setTimeout(() => qi.focus(), 30);
}

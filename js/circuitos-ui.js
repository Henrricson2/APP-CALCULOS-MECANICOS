// Varios circuitos (y varios niveles de tensión) en los mismos postes: dibujo del poste con sus
// crucetas y asistente para agregar o editar un circuito paso a paso, con vista previa.
import { COLORES_CIRCUITOS } from './perfil.js?v=18';

const COL_PPAL = '#1f6fb2';
export const TENSIONES = [13.2, 13.8, 34.5, 44];
const fmt = (v, d = 2) => (+v).toLocaleString('es-CO', { maximumFractionDigits: d });

/** Poste de referencia: la altura más usada en las estructuras (o 12 m). */
export function posteReferencia(S) {
  const cuenta = {};
  (S.apoyos || []).forEach((a) => { const L = +a.poste_altura; if (L > 0) cuenta[L] = (cuenta[L] || 0) + 1; });
  const L = +(Object.entries(cuenta).sort((a, b) => b[1] - a[1])[0]?.[0] || 12);
  return L;
}

/** Niveles de circuitos en el poste: el principal y los adicionales activos, de arriba hacia abajo. */
export function niveles(S, extra = null, editando = null) {
  const p = S.proyecto, cr = p.criterios;
  const lista = [{ i: -1, nombre: cr.nombre_circuito_principal || 'Circuito 1', kv: +cr.tension_kv, cond: p.conductor?.nombre || '',
    fases: +cr.n_fases || 3, bajo: +(cr.amarre_bajo_cima_m ?? 0.7), color: COL_PPAL, tramo: 'Toda la línea' }];
  (p.circuitos || []).forEach((c, k) => {
    if (c.activo === false && k !== editando) return;
    const src = k === editando && extra ? extra : c;
    lista.push({ i: k, nombre: src.nombre, kv: +src.tension_kv, cond: src.conductor?.nombre || '', fases: +src.n_fases || 3,
      bajo: +src.bajo_cima_m, color: COLORES_CIRCUITOS[k % COLORES_CIRCUITOS.length], tramo: tramoTxt(src) });
  });
  if (extra && editando == null) {
    const k = (p.circuitos || []).length;
    lista.push({ i: k, nombre: extra.nombre, kv: +extra.tension_kv, cond: extra.conductor?.nombre || '', fases: +extra.n_fases || 3,
      bajo: +extra.bajo_cima_m, color: COLORES_CIRCUITOS[k % COLORES_CIRCUITOS.length], tramo: tramoTxt(extra), nuevo: true });
  }
  return lista.sort((a, b) => a.bajo - b.bajo);
}
const tramoTxt = (c) => (!c.desde && !c.hasta ? 'Toda la línea' : `${c.desde || 'inicio'} → ${c.hasta || 'fin'}`);

/** Dibujo del poste con la cruceta de cada circuito, sus distancias y la verificación de separación. */
export function dibujoPoste(S, { extra = null, editando = null, ancho = 330 } = {}) {
  const cr = S.proyecto.criterios;
  const L = posteReferencia(S);
  const emp = (cr.empotramiento_coef ?? 0.1) * L + (cr.empotramiento_base_m ?? 0.6);
  const libre = L - emp;
  const sep = +(cr.separacion_min_circuitos_m ?? 1.2);
  const nv = niveles(S, extra, editando);
  const H = 300, top = S.proyecto.guarda?.activo ? 34 : 18, suelo = H - 28, escala = (suelo - top) / libre;
  const y = (bajoCima) => top + bajoCima * escala;
  const cx = 95, out = [];
  out.push(`<svg class="poste-svg" viewBox="0 0 ${ancho} ${H}" width="100%" role="img" aria-label="Circuitos en el poste de ${L} m">`);
  out.push(`<rect x="0" y="${suelo}" width="${ancho}" height="${H - suelo}" fill="#efe4d3"/><line x1="0" x2="${ancho}" y1="${suelo}" y2="${suelo}" stroke="#a07c4a" stroke-width="1.5"/>`);
  out.push(`<path d="M${cx - 4},${top} L${cx + 4},${top} L${cx + 6},${suelo} L${cx - 6},${suelo} Z" fill="#9aa5b1" stroke="#5b6b7a"/>`);
  out.push(`<text x="${cx}" y="${H - 10}" text-anchor="middle" class="ps-t">Poste ${fmt(L, 1)} m · libre ${fmt(libre, 1)} m</text>`);
  // cable de guarda (si está activo): bayoneta sobre la cima
  const g = S.proyecto.guarda;
  if (g?.activo) {
    const sc = +(g.sobre_cima_m ?? 1.15), yg = top - Math.min(sc, 1.6) * escala * 0.9;
    out.push(`<line x1="${cx}" x2="${cx}" y1="${top}" y2="${yg}" stroke="#2e7d32" stroke-width="2"/><circle cx="${cx}" cy="${yg}" r="4" fill="#2e7d32"/>`);
    out.push(`<text x="${cx + 10}" y="${yg + 4}" class="ps-t" fill="#2e7d32">Cable de guarda · ${esc(g.conductor?.nombre || '')}</text>`);
  }
  let prev = null;
  nv.forEach((n) => {
    const yy = y(n.bajo), brazo = n.fases >= 3 ? 46 : n.fases === 2 ? 34 : 22;
    const resal = n.nuevo || n.i === editando;
    out.push(`<g opacity="${resal || editando == null ? 1 : 0.55}"><line x1="${cx - brazo}" x2="${cx + brazo}" y1="${yy}" y2="${yy}" stroke="${n.color}" stroke-width="${resal ? 5 : 4}" stroke-linecap="round"/>`);
    const xs = n.fases >= 3 ? [cx - brazo + 4, cx, cx + brazo - 4] : n.fases === 2 ? [cx - brazo + 4, cx + brazo - 4] : [cx + brazo - 4];
    xs.forEach((x) => out.push(`<circle cx="${x}" cy="${yy - 5}" r="3.3" fill="#fff" stroke="${n.color}" stroke-width="2"/>`));
    out.push(`<text x="${cx + 56}" y="${yy - 2}" class="ps-n" fill="${n.color}">${esc(n.nombre)}${resal && n.nuevo ? ' (nuevo)' : ''}</text>`);
    out.push(`<text x="${cx + 56}" y="${yy + 11}" class="ps-t">${fmt(n.kv)} kV · ${n.fases}φ · ${esc(n.cond)}</text>`);
    out.push(`<text x="${cx - brazo - 6}" y="${yy + 4}" text-anchor="end" class="ps-t">${fmt(libre - n.bajo)} m</text></g>`);
    if (prev) {
      const d = n.bajo - prev.bajo, ok = d >= sep - 1e-9;
      const y1 = y(prev.bajo), y2 = yy, xm = cx + 44;
      out.push(`<g class="${ok ? 'ps-ok' : 'ps-mal'}"><line x1="${xm}" x2="${xm}" y1="${y1 + 2}" y2="${y2 - 2}" stroke-width="1.2" stroke-dasharray="3 2"/>
        <text x="${xm - 4}" y="${(y1 + y2) / 2 + 4}" text-anchor="end" class="ps-sep">${fmt(d)} m ${ok ? '✓' : '✗'}</text></g>`);
    }
    prev = n;
  });
  out.push('</svg>');
  const malas = nv.slice(1).filter((n, k) => n.bajo - nv[k].bajo < sep - 1e-9).length;
  const bajo = nv[nv.length - 1];
  const hBajo = libre - bajo.bajo, dmin = +(cr.distancia_minima_terreno_m ?? 5.8);
  const avisos = [];
  if (malas) avisos.push(`<span class="ps-mal">✗ ${malas} separación(es) menores a ${fmt(sep)} m entre circuitos en el poste</span>`);
  if (hBajo < dmin) avisos.push(`<span class="ps-mal">✗ El circuito más bajo queda a ${fmt(hBajo)} m del suelo en el poste (mínimo ${fmt(dmin)} m sin contar la flecha)</span>`);
  return { svg: out.join(''), avisos, L, libre };
}
function esc(s) { return String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }

/** Reubica los circuitos de arriba hacia abajo por tensión (la mayor arriba), separados la mínima. */
export function ordenarPorTension(pp) {
  const cr = pp.criterios, sep = +(cr.separacion_min_circuitos_m ?? 1.2);
  const items = [{ kv: +cr.tension_kv, bajo: +(cr.amarre_bajo_cima_m ?? 0.7), set: (v) => { cr.amarre_bajo_cima_m = v; } },
    ...(pp.circuitos || []).filter((c) => c.activo !== false).map((c) => ({ kv: +c.tension_kv, bajo: +c.bajo_cima_m, set: (v) => { c.bajo_cima_m = v; } }))];
  const tope = Math.min(...items.map((x) => x.bajo));
  items.sort((a, b) => b.kv - a.kv || a.bajo - b.bajo).forEach((x, k) => x.set(+(tope + k * sep).toFixed(2)));
}

/** Tarjeta compacta para Estructuras y mapa (media tensión). */
export function tarjetaCircuitosPoste(S, h) {
  const cs = S.proyecto.circuitos || [];
  const d = dibujoPoste(S, { ancho: 300 });
  const chips = niveles(S).map((n) => `<div class="circ-chip" style="border-left-color:${n.color}"><b>${h(n.nombre)}</b><span>${fmt(n.kv)} kV · ${n.fases}φ · ${h(n.cond)}</span><span class="muted">${h(n.tramo)}</span>
    <span class="circ-acc"><button class="btn btn-small" data-circ-edit="${n.i}" title="Editar">✎</button>${n.i >= 0 ? `<button class="btn btn-small" data-circ-del="${n.i}" title="Quitar">✕</button>` : ''}</span></div>`).join('');
  return `<div class="card circ-card"><div class="section-head"><h3>Circuitos en los postes <span class="badge">${1 + cs.filter((c) => c.activo !== false).length}</span></h3>
      <span class="actions"><label class="small switch-linea" title="Cable de guarda: su altura sale de la estructura EH de cada poste"><input type="checkbox" data-guarda-mt ${S.proyecto.guarda?.activo ? 'checked' : ''}> Cable de guarda</label>
      <button class="btn btn-small btn-primary" data-circ-add title="Otro circuito en los mismos postes: puede ser de otra tensión (p. ej. 34,5 kV arriba y 13,2 kV abajo)">＋ Agregar circuito</button></span></div>
    <div class="circ-cuerpo"><div class="circ-dibujo">${d.svg}</div><div class="circ-lista">${chips}
      ${d.avisos.length ? `<div class="small">${d.avisos.join('<br>')}</div>` : ''}
      <p class="small muted" style="margin:4px 0 0">Cada circuito lleva su tensión, conductor y fases, y puede ir en toda la línea o en un tramo. Al calcular se plantilla cada uno, se verifica su distancia al terreno y la separación entre circuitos, y sus cargas se suman en postes y templetes.</p></div></div></div>`;
}

/**
 * Asistente para agregar (i = null) o editar un circuito (i ≥ 0; i = -1 es el principal).
 * C = { S, $, $$, h, modal, toast, clon, num, marcarCambio, alTerminar }
 */
export function abrirAsistenteCircuito(C, i = null) {
  const { S, $, $$, h, modal, toast, clon, num } = C;
  const p = S.proyecto, cr = p.criterios, cs = (p.circuitos ||= []);
  const ppal = i === -1;
  const sep = +(cr.separacion_min_circuitos_m ?? 1.2);
  const masBajo = Math.max(+(cr.amarre_bajo_cima_m ?? 0.7), ...cs.filter((c, k) => k !== i && c.activo !== false).map((c) => +c.bajo_cima_m || 0));
  const base = ppal
    ? { nombre: cr.nombre_circuito_principal || 'Circuito 1', tension_kv: +cr.tension_kv, conductor: clon(p.conductor), n_fases: +cr.n_fases || 3, desde: '', hasta: '', bajo_cima_m: +(cr.amarre_bajo_cima_m ?? 0.7), peso_herrajes_kgf: +(cr.peso_herrajes_kgf ?? 40) }
    : i != null ? clon(cs[i])
      : { nombre: '', tension_kv: +cr.tension_kv === 34.5 ? 13.2 : 34.5, conductor: clon(p.conductor), n_fases: 3, desde: '', hasta: '',
        bajo_cima_m: +(masBajo + sep).toFixed(2), peso_herrajes_kgf: 40, long_cadena_aisladores_m: 0, activo: true };
  const st = { ...base, tramo: base.desde || base.hasta ? 'tramo' : 'toda', nombreAuto: !base.nombre, ordenar: i == null };
  const nombres = (S.apoyos || []).map((a) => String(a.nombre));
  const opAp = (sel, vacio) => `<option value="">${vacio}</option>${nombres.map((n) => `<option ${n === String(sel) ? 'selected' : ''}>${h(n)}</option>`).join('')}`;
  const conds = Object.keys(S.conductores || {});
  const titulo = ppal ? 'Circuito principal' : i != null ? `Editar ${base.nombre}` : 'Agregar un circuito a los postes';
  const m = modal(titulo, `<div class="circ-asis">
    <div class="circ-asis-form">
      <div class="paso"><span class="paso-n">1</span><div><b>Tensión</b><div class="eh-chips" id="ca-kv">${TENSIONES.map((v) => `<button class="chip" data-v="${v}">${fmt(v)} kV</button>`).join('')}<input class="input" id="ca-kv-otra" inputmode="decimal" placeholder="otra (kV)" style="width:100px"></div></div></div>
      <div class="paso"><span class="paso-n">2</span><div><b>Conductor y fases</b><div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
        <select class="select" id="ca-cond" style="flex:1;min-width:180px">${conds.map((k) => `<option ${S.conductores[k].nombre === st.conductor?.nombre ? 'selected' : ''}>${h(k)}</option>`).join('')}${conds.some((k) => S.conductores[k].nombre === st.conductor?.nombre) ? '' : `<option selected value="">${h(st.conductor?.nombre || '')} (propio)</option>`}</select>
        <div class="eh-chips" id="ca-fases">${[3, 2, 1].map((v) => `<button class="chip" data-v="${v}">${v} fase${v > 1 ? 's' : ''}</button>`).join('')}</div></div></div></div>
      ${ppal ? '' : `<div class="paso"><span class="paso-n">3</span><div><b>¿Por dónde va?</b>
        <div class="eh-chips" id="ca-tramo"><button class="chip" data-v="toda">Toda la línea</button><button class="chip" data-v="tramo">Solo un tramo</button></div>
        <div id="ca-tramo-sel" style="display:flex;gap:8px;margin-top:6px;flex-wrap:wrap"><label class="small">Desde <select class="select" id="ca-desde">${opAp(st.desde, 'Inicio de la línea')}</select></label><label class="small">Hasta <select class="select" id="ca-hasta">${opAp(st.hasta, 'Fin de la línea')}</select></label></div></div></div>`}
      <div class="paso"><span class="paso-n">${ppal ? 3 : 4}</span><div><b>Altura en el poste</b>
        <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap"><label class="small">Amarre a <input class="input" id="ca-bajo" inputmode="decimal" style="width:80px"> m bajo la cima</label>
        ${ppal ? '' : `<button class="btn btn-small" id="ca-debajo" title="Lo ubica la separación mínima por debajo del circuito más bajo">↓ Debajo del más bajo (+${fmt(sep)} m)</button>`}</div>
        <div class="small muted" id="ca-altura"></div></div></div>
      <label class="small" style="display:flex;gap:6px;align-items:center;margin-left:36px"><input type="checkbox" id="ca-orden"> Mayor tensión arriba: reubica todos los circuitos de arriba hacia abajo según su tensión, separados ${fmt(sep)} m</label>
      <div class="paso"><span class="paso-n">${ppal ? 4 : 5}</span><div><b>Nombre</b><input class="input" id="ca-nombre" style="margin-top:4px"></div></div>
    </div>
    <div class="circ-asis-prev"><div id="ca-prev"></div><div class="small" id="ca-avisos"></div></div></div>`,
  `<button class="btn" data-x>Cancelar</button><button class="btn btn-primary" data-ok>${i != null ? 'Guardar' : 'Agregar circuito'}</button>`);
  $('.modal', m.root).style.width = 'min(900px, 100%)';
  const nombreSug = () => {
    const mismos = cs.filter((c, k) => k !== i && +c.tension_kv === +st.tension_kv).length + (+cr.tension_kv === +st.tension_kv && !ppal ? 1 : 0);
    return `Circuito ${fmt(st.tension_kv)} kV${mismos ? ` ${mismos + 1}` : ''}`;
  };
  // proyecto como quedaría con lo elegido (para la vista previa y para guardar)
  const propuesto = () => {
    const pp = clon(p); pp.circuitos ||= [];
    const nombre = (st.nombre || '').trim() || nombreSug();
    let idx;
    if (ppal) {
      Object.assign(pp.criterios, { tension_kv: st.tension_kv, n_fases: st.n_fases, amarre_bajo_cima_m: st.bajo_cima_m, nombre_circuito_principal: nombre });
      pp.conductor = clon(st.conductor); idx = -1;
    } else {
      const c = { ...(i != null ? pp.circuitos[i] : {}), nombre, tension_kv: st.tension_kv, conductor: clon(st.conductor), n_fases: st.n_fases,
        desde: st.tramo === 'toda' ? '' : st.desde || '', hasta: st.tramo === 'toda' ? '' : st.hasta || '', bajo_cima_m: st.bajo_cima_m,
        peso_herrajes_kgf: st.peso_herrajes_kgf ?? 40, long_cadena_aisladores_m: st.long_cadena_aisladores_m ?? 0, activo: true };
      if (i != null) pp.circuitos[i] = c; else pp.circuitos.push(c);
      idx = i != null ? i : pp.circuitos.length - 1;
    }
    if (st.ordenar) ordenarPorTension(pp);
    return { pp, idx, nombre };
  };
  const pintar = () => {
    $$('#ca-kv .chip', m.root).forEach((b) => b.classList.toggle('on', +b.dataset.v === +st.tension_kv));
    $$('#ca-fases .chip', m.root).forEach((b) => b.classList.toggle('on', +b.dataset.v === +st.n_fases));
    $$('#ca-tramo .chip', m.root).forEach((b) => b.classList.toggle('on', b.dataset.v === st.tramo));
    const ts = $('#ca-tramo-sel', m.root); if (ts) ts.style.display = st.tramo === 'tramo' ? 'flex' : 'none';
    if (st.nombreAuto) { st.nombre = nombreSug(); $('#ca-nombre', m.root).value = st.nombre; }
    const { pp, idx } = propuesto();
    const d = dibujoPoste({ ...S, proyecto: pp }, { editando: idx });
    const bajoFinal = idx === -1 ? +pp.criterios.amarre_bajo_cima_m : +pp.circuitos[idx].bajo_cima_m;
    $('#ca-bajo', m.root).disabled = st.ordenar;
    if (st.ordenar) $('#ca-bajo', m.root).value = bajoFinal;
    $('#ca-prev', m.root).innerHTML = d.svg;
    $('#ca-avisos', m.root).innerHTML = d.avisos.join('<br>') || '<span class="ps-ok">✓ Separaciones en el poste correctas</span>';
    $('#ca-altura', m.root).textContent = `En un poste de ${fmt(d.L, 1)} m el amarre queda a ${fmt(d.libre - bajoFinal)} m del suelo.`;
  };
  $$('#ca-kv .chip', m.root).forEach((b) => b.onclick = () => { st.tension_kv = +b.dataset.v; $('#ca-kv-otra', m.root).value = ''; pintar(); });
  $('#ca-kv-otra', m.root).onchange = (e) => { const v = num(e.target.value); if (v > 0) { st.tension_kv = v; pintar(); } };
  if (!TENSIONES.includes(+st.tension_kv)) $('#ca-kv-otra', m.root).value = st.tension_kv;
  $('#ca-cond', m.root).onchange = (e) => { const c = S.conductores[e.target.value]; if (c) { st.conductor = clon(c); pintar(); } };
  $$('#ca-fases .chip', m.root).forEach((b) => b.onclick = () => { st.n_fases = +b.dataset.v; pintar(); });
  $$('#ca-tramo .chip', m.root).forEach((b) => b.onclick = () => { st.tramo = b.dataset.v; pintar(); });
  if ($('#ca-desde', m.root)) { $('#ca-desde', m.root).onchange = (e) => { st.desde = e.target.value; pintar(); }; $('#ca-hasta', m.root).onchange = (e) => { st.hasta = e.target.value; pintar(); }; }
  const bajo = $('#ca-bajo', m.root); bajo.value = st.bajo_cima_m;
  bajo.oninput = () => { const v = num(bajo.value); if (v != null && !Number.isNaN(v) && v >= 0) { st.bajo_cima_m = v; pintar(); } };
  const deb = $('#ca-debajo', m.root); if (deb) deb.onclick = () => { st.bajo_cima_m = +(masBajo + sep).toFixed(2); bajo.value = st.bajo_cima_m; pintar(); };
  const ord = $('#ca-orden', m.root); ord.checked = st.ordenar; ord.onchange = () => { st.ordenar = ord.checked; pintar(); };
  const nom = $('#ca-nombre', m.root); nom.value = st.nombre || '';
  nom.oninput = () => { st.nombre = nom.value; st.nombreAuto = !nom.value.trim(); };
  $('[data-x]', m.root).onclick = m.cerrar;
  $('[data-ok]', m.root).onclick = () => {
    const nombre = (st.nombre || '').trim() || nombreSug();
    if (!(st.tension_kv > 0)) return toast('Elija la tensión del circuito.', 'warn');
    if (st.tramo === 'tramo' && !ppal) {
      if (!st.desde && !st.hasta) return toast('Elija desde y hasta qué estructura va el circuito.', 'warn');
      const a = nombres.indexOf(st.desde), b = nombres.indexOf(st.hasta);
      if (st.desde && st.hasta && Math.abs((b < 0 ? nombres.length - 1 : b) - (a < 0 ? 0 : a)) < 1) return toast('El tramo debe tener al menos un vano.', 'warn');
    }
    const { pp } = propuesto();
    p.conductor = pp.conductor; p.criterios = pp.criterios; p.circuitos = pp.circuitos;
    m.cerrar(); C.marcarCambio(); C.alTerminar?.();
    toast(i != null ? `${nombre} actualizado.` : `${nombre} agregado a los postes. Pulse Calcular para verificarlo.`, 'success');
  };
  pintar();
}

/** Enlaza los botones de la tarjeta (agregar, editar, quitar). */
export function enlazarCircuitosPoste(vc, C) {
  const { $$, $ } = C;
  $$('[data-circ-add]', vc).forEach((b) => b.onclick = () => abrirAsistenteCircuito(C, null));
  $$('[data-guarda-mt]', vc).forEach((ch) => ch.onchange = async () => {
    C.S.proyecto.guarda = { ...(C.S.defaults?.guarda || {}), ...(C.S.proyecto.guarda || {}), activo: ch.checked };
    await C.completarGeometriaEH?.(); C.marcarCambio(); C.alTerminar?.();
    C.toast(ch.checked ? 'Cable de guarda activado: elija estructuras EH «con cable de guarda» (el buscador ya las filtra). Su altura sale de la lámina.' : 'Cable de guarda desactivado.', 'success');
  });
  $$('[data-circ-edit]', vc).forEach((b) => b.onclick = () => abrirAsistenteCircuito(C, +b.dataset.circEdit));
  $$('[data-circ-del]', vc).forEach((b) => b.onclick = () => {
    const k = +b.dataset.circDel, c = C.S.proyecto.circuitos[k]; if (!c) return;
    const m = C.modal(`¿Quitar ${c.nombre}?`, `<p>Se quita <b>${C.h(c.nombre)}</b> (${fmt(c.tension_kv)} kV) de los postes. Las estructuras no cambian.</p>`, '<button class="btn" data-x>Cancelar</button><button class="btn btn-primary" data-ok>Quitar</button>');
    $('[data-x]', m.root).onclick = m.cerrar;
    $('[data-ok]', m.root).onclick = () => { C.S.proyecto.circuitos.splice(k, 1); m.cerrar(); C.marcarCambio(); C.alTerminar?.(); C.toast(`${c.nombre} quitado.`, 'success'); };
  });
}

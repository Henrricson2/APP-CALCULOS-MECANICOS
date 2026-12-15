// Red de varios tramos: líneas independientes ("Red 2" en otro sitio) y derivaciones que arrancan
// de una estructura de otro tramo (como las ramas de una raíz). Se edita un tramo a la vez: el
// tramo abierto vive en S.apoyos / S.terreno / S.resultado (así todo lo demás de la app sigue igual)
// y los otros quedan guardados en S.tramos. El poste donde arranca una derivación es el MISMO poste
// del tramo padre: se copia de allá (posición, cota, poste, templetes o torre) y no se edita en el hijo.

// el tramo abierto se dibuja siempre en naranja (como la línea de siempre); los demás, con su color
export const COLORES_TRAMOS = ['#2563eb', '#16a34a', '#9333ea', '#0891b2', '#ca8a04', '#db2777', '#0f766e', '#64748b'];
// lo que se copia del poste del tramo padre al primer poste de la derivación
const COMPARTIDOS = ['nombre', 'lat', 'lon', 'E', 'N', 'z', 'z_fuente', 'y', 'poste_altura', 'poste_rotura', 'poste_peso', 'templetes', 'torre', 'pata'];
const copia = (v) => (v == null || typeof v !== 'object' ? v : JSON.parse(JSON.stringify(v)));
// CIRCUITOS POR TRAMO: cada tramo lleva sus propios circuitos (no todos se derivan). El circuito
// principal del tramo (tensión, fases, altura, nombre y conductor) y sus circuitos adicionales
// viven en S.proyecto mientras el tramo está abierto y se guardan en t.circ al cambiar de tramo.
export const CRIT_CIRCUITO = ['tension_kv', 'n_fases', 'amarre_bajo_cima_m', 'nombre_circuito_principal'];
export function circDe(proyecto) {
  const cr = proyecto.criterios || {};
  return { conductor: copia(proyecto.conductor), criterios: Object.fromEntries(CRIT_CIRCUITO.map((k) => [k, cr[k]])),
    circuitos: copia(proyecto.circuitos || []) };
}
export function ponerCirc(S, c) {
  if (!c || !S.proyecto) return;
  if (c.conductor) S.proyecto.conductor = copia(c.conductor);
  Object.assign(S.proyecto.criterios, Object.fromEntries(Object.entries(c.criterios || {}).filter(([, v]) => v !== undefined)));
  S.proyecto.circuitos = copia(c.circuitos || []);
}
/** Circuitos de un tramo (el abierto, desde S.proyecto). */
export function circTramo(S, t) {
  if (t.id === S.tramoId) return circDe(S.proyecto);
  if (t.circ) return t.circ;
  // tramo de una versión anterior: el principal del proyecto con su conductor propio, sin circuitos adicionales
  const c = circDe(S.proyecto); c.circuitos = []; if (t.conductor) c.conductor = copia(t.conductor);
  return c;
}

export function iniciarTramos(S) {
  if (!Array.isArray(S.tramos) || !S.tramos.length) {
    S.tramos = [{ id: 'T1', nombre: 'Principal', prefijo: 'AP-', conductor: null, deriva: null }];
    S.tramoId = 'T1';
  }
  if (!S.tramos.some((t) => t.id === S.tramoId)) S.tramoId = S.tramos[0].id;
}
export const tramoActivo = (S) => S.tramos?.find((t) => t.id === S.tramoId) || null;
export const tramoPorId = (S, id) => S.tramos?.find((t) => t.id === id) || null;
export const hayRed = (S) => (S.tramos?.length || 0) > 1;
export const colorTramo = (S, t) => (t?.id === S.tramoId ? '#e9783f' : COLORES_TRAMOS[Math.max(0, S.tramos.indexOf(t)) % COLORES_TRAMOS.length]);
export const nuevoIdTramo = (S) => { let k = S.tramos.length + 1; while (S.tramos.some((t) => t.id === `T${k}`)) k++; return `T${k}`; };

/** Guarda el estado del tramo abierto dentro de su objeto en S.tramos. */
export function volcar(S) {
  const t = tramoActivo(S); if (!t) return;
  Object.assign(t, { apoyos: S.apoyos, terreno: S.terreno, terrenoMeta: S.meta?.terreno ?? null, resultado: S.resultado,
    desactualizado: !!S.desactualizado, calculado: S.calculado || null, hist: S.hist, pagina: S.pagina || 0 });
  if (S.proyecto) t.circ = circDe(S.proyecto);
}
/** Abre otro tramo (el actual queda guardado). */
export function activar(S, id) {
  const t = tramoPorId(S, id); if (!t) return false;
  volcar(S);
  const c = circTramo(S, t);
  S.tramoId = id;
  ponerCirc(S, c);
  S.apoyos = t.apoyos || []; S.terreno = t.terreno || [];
  if (S.meta) S.meta.terreno = t.terrenoMeta ?? null;
  S.resultado = t.resultado || null; S.desactualizado = !!t.desactualizado; S.calculado = t.calculado || null;
  S.hist = t.hist || { pila: [], futuro: [] }; S.sel = -1; S.pagina = t.pagina || 0;
  sincronizar(S);
  return true;
}

/** Copia el poste del tramo padre al arranque de cada derivación (si el padre lo movió o cambió). */
export function sincronizar(S) {
  if (!hayRed(S)) return;
  volcar(S);
  for (const t of S.tramos) {
    if (!t.deriva) continue;
    const padre = tramoPorId(S, t.deriva.tramo);
    const src = padre?.apoyos?.find((a) => a.id && a.id === t.deriva.apoyo);
    const a0 = t.apoyos?.[0];
    if (!src || !a0) { t.deriva.huerfana = true; if (a0?.compartida) { delete a0.compartida; a0.bloqueado = false; } continue; }
    t.deriva.huerfana = false;
    for (const k of COMPARTIDOS) {
      if (src[k] === undefined) { if (k !== 'nombre') delete a0[k]; continue; }
      a0[k] = copia(src[k]);
    }
    a0.bloqueado = true; a0.compartida = { tramo: padre.id, nombre: padre.nombre };
  }
}
/** Derivaciones que salen de la estructura `id` del tramo `tramoId`. */
export function derivacionesDe(S, tramoId, id) {
  return (S.tramos || []).filter((t) => t.deriva && t.deriva.tramo === tramoId && t.deriva.apoyo === id);
}

/** Lo que se guarda (el tramo abierto va en apoyos/terreno/resultado de arriba, como siempre). */
export function serializarTramos(S) {
  volcar(S);
  return S.tramos.map((t) => {
    const base = { id: t.id, nombre: t.nombre, prefijo: t.prefijo || '', circ: circTramo(S, t), deriva: t.deriva ? { tramo: t.deriva.tramo, apoyo: t.deriva.apoyo } : null };
    if (t.id === S.tramoId) return { ...base, activo: true };
    return { ...base, apoyos: t.apoyos || [], terreno: t.terreno || [], terrenoMeta: t.terrenoMeta ?? null,
      resultado: t.resultado || null, desactualizado: !!t.desactualizado, calculado: t.calculado || null };
  });
}
export function cargarTramos(S, d) {
  S.tramos = Array.isArray(d.tramos) ? d.tramos.map((t) => { const x = { ...t }; delete x.activo; return x; }) : null;
  S.tramoId = d.tramo_activo || d.tramos?.find((t) => t.activo)?.id || null;
  iniciarTramos(S);
  const t = tramoActivo(S); delete t.hist;
  if (!t.circ && t.conductor && S.proyecto) S.proyecto.conductor = copia(t.conductor);   // versión anterior
  for (const x of S.tramos) delete x.conductor;
  if (S.proyecto && hayRed(S)) S.tramos.forEach((x) => { if (!x.circ && x.id !== S.tramoId) { const c = circDe(S.proyecto); c.circuitos = []; x.circ = c; } });
}
/** Cuenta de estructuras de la red (el poste compartido cuenta una vez). */
export function totalEstructuras(S) {
  volcar(S);
  return S.tramos.reduce((n, t) => n + (t.apoyos?.length || 0) - (t.deriva && !t.deriva.huerfana && t.apoyos?.length ? 1 : 0), 0);
}

/** Datos para calcular o exportar la red completa (el motor suma las cargas en los postes compartidos). */
export function payloadRed(S, origen, solo = null) {
  sincronizar(S);
  const lista = solo ? S.tramos.filter((t) => t.id === solo) : S.tramos;
  return { proyecto: S.proyecto, origen, tramos: lista.map((t) => ({ id: t.id, nombre: t.nombre, apoyos: t.apoyos || [], terreno: t.terreno || [],
    circ: circTramo(S, t), deriva: t.deriva && !t.deriva.huerfana ? { tramo: t.deriva.tramo, apoyo: t.deriva.apoyo } : null })) };
}

/** Resumen de la red para la lista de proyectos (suma de los tramos calculados). */
export function resumenRed(S) {
  volcar(S);
  const s = { vanos: 0, longitud_m: 0, no_cumplen: 0, arrancamiento: 0, advertencias: 0 }; let alguno = false, fecha = null, desact = false;
  for (const t of S.tramos) {
    const r = t.resultado; if (!r?.resumen) continue;
    alguno = true; const z = r.resumen;
    s.vanos += +z['Número de vanos'] || 0; s.longitud_m += +z['Longitud horizontal (m)'] || 0;
    s.no_cumplen += +z['Vanos que no cumplen distancia'] || 0; s.arrancamiento += +z['Apoyos con arrancamiento'] || 0;
    s.advertencias += (r.advertencias || []).length;
    if (t.calculado && (!fecha || t.calculado > fecha)) fecha = t.calculado;
    desact ||= !!t.desactualizado;
  }
  return alguno ? { fecha, desactualizado: desact, ...s, longitud_m: +s.longitud_m.toFixed(2) } : null;
}

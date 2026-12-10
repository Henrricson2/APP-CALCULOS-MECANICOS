// Capas KMZ / KML de INFRAESTRUCTURA EXISTENTE (redes, postes, transformadores, predios…).
// Solo se dibujan en el mapa para tenerlas de referencia, como en Google Earth: no son estructuras del
// diseño, no entran al cálculo ni sacan perfil. Se leen en el navegador (PC, celular y tableta, sin Python).
//
// Capa = { id, nombre, archivo, n, bbox:[s,o,n,e], estilos:[…], iconos:{href:dataURL}, arbol, elementos:[…] }
//   arbol: { i, n, h:[ nodos ] }   nodo carpeta { i, n, h:[…] } · nodo elemento { i, n, e:índice }
//   elemento: { i (id del nodo), r:[ids de carpetas padre], n, s (estilo), d:[[campo, valor]…], g:[geom…] }
//   geom: { k:'p', c:[lat,lon] } | { k:'l', c:[[lat,lon]…] } | { k:'a', c:[[[lat,lon]…] exterior, …huecos] }
import { leerZip } from './curvas.js?v=3';

const r7 = (v) => Math.round(v * 1e7) / 1e7;
const hijos = (el, nombre) => [...el.children].filter((c) => c.localName === nombre);
const hijo = (el, nombre) => [...el.children].find((c) => c.localName === nombre) || null;
const texto = (el, nombre) => (hijo(el, nombre)?.textContent || '').trim();
const desc = (el, nombre) => [...el.getElementsByTagNameNS('*', nombre)];

/** Color KML aabbggrr -> { css: '#rrggbb', a: 0..1 } */
export function colorKml(t, def = '#ffffff') {
  const s = String(t || '').trim().replace(/^#/, '');
  if (!/^[0-9a-f]{8}$/i.test(s)) return { css: def, a: 1 };
  return { css: `#${s.slice(6, 8)}${s.slice(4, 6)}${s.slice(2, 4)}`, a: parseInt(s.slice(0, 2), 16) / 255 };
}

function coordenadas(t) {
  const out = [];
  for (const par of String(t || '').trim().split(/\s+/)) {
    const [lon, lat] = par.split(',').map(Number);
    if (Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180) out.push([r7(lat), r7(lon)]);
  }
  return out;
}

function geometrias(el, out = []) {
  for (const g of el.children) {
    switch (g.localName) {
      case 'Point': { const c = coordenadas(texto(g, 'coordinates')); if (c.length) out.push({ k: 'p', c: c[0] }); break; }
      case 'LineString': case 'LinearRing': { const c = coordenadas(texto(g, 'coordinates')); if (c.length > 1) out.push({ k: 'l', c }); break; }
      case 'Polygon': {
        const anillo = (b) => coordenadas(desc(b, 'coordinates')[0]?.textContent);
        const ext = hijos(g, 'outerBoundaryIs').map(anillo).filter((a) => a.length > 2);
        const huecos = hijos(g, 'innerBoundaryIs').map(anillo).filter((a) => a.length > 2);
        if (ext.length) out.push({ k: 'a', c: [ext[0], ...huecos] });
        break;
      }
      case 'MultiGeometry': geometrias(g, out); break;
      case 'Track': { // gx:Track
        const c = hijos(g, 'coord').map((x) => x.textContent.trim().split(/\s+/).map(Number)).filter((v) => v.length >= 2 && v.every(Number.isFinite)).map(([lo, la]) => [r7(la), r7(lo)]);
        if (c.length > 1) out.push({ k: 'l', c });
        break;
      }
      default:
    }
  }
  return out;
}

function datos(pm) {
  const d = [];
  for (const x of desc(pm, 'Data')) { const v = texto(x, 'value'); if (v) d.push([x.getAttribute('name') || x.getAttribute('displayName') || 'Dato', v]); }
  for (const x of desc(pm, 'SimpleData')) { const v = x.textContent.trim(); if (v) d.push([x.getAttribute('name') || 'Dato', v]); }
  const ds = texto(pm, 'description');
  if (ds) {
    let t = ds;
    const html = ds.replace(/<\/(td|th)>/gi, ' ').replace(/<(br|\/tr|\/p|\/div|\/li|\/h\d)[^>]*>/gi, ' · ');
    try { t = new DOMParser().parseFromString(html, 'text/html').body.textContent || ds; } catch { /* texto plano */ }
    t = t.replace(/(\s*·\s*)+/g, ' · ').replace(/^\s*·\s*|\s*·\s*$/g, '');
    t = t.replace(/\s+/g, ' ').trim();
    if (t && !d.some(([, v]) => t.includes(v) && v.length > 3)) d.push(['Descripción', t.length > 400 ? `${t.slice(0, 400)}…` : t]);
  }
  return d.slice(0, 30);
}

// ---------------------------------------------------------------- estilos (Style / StyleMap)
function leerEstilo(st, base = {}) {
  const e = { ...base };
  const ls = hijo(st, 'LineStyle'), ps = hijo(st, 'PolyStyle'), is = hijo(st, 'IconStyle');
  if (ls) { const c = colorKml(texto(ls, 'color'), e.l); e.l = c.css; e.la = c.a; const w = +texto(ls, 'width'); if (w > 0) e.w = Math.min(w, 12); }
  if (ps) {
    const c = colorKml(texto(ps, 'color'), e.f); e.f = c.css; e.fa = c.a;
    if (texto(ps, 'fill') === '0') e.fa = 0;
    if (texto(ps, 'outline') === '0') e.sinBorde = true;
  }
  if (is) {
    const c = colorKml(texto(is, 'color'), e.p); e.p = c.css; e.pa = c.a;
    const sc = +texto(is, 'scale'); if (sc > 0) e.esc = Math.min(sc, 4);
    const href = texto(hijo(is, 'Icon') || is, 'href'); if (href) e.icono = href;
  }
  return e;
}

/** Lee el texto de un KML. `archivos`: otros archivos del KMZ (para los íconos). */
export function leerKml(xml, nombre, archivos = {}) {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length) throw new Error(`«${nombre}» no es un KML válido (XML dañado).`);
  const raiz = doc.documentElement;
  if (!raiz || raiz.localName !== 'kml') throw new Error(`«${nombre}» no es un archivo KML.`);

  // estilos compartidos
  const porId = {};
  for (const st of desc(raiz, 'Style')) { const id = st.getAttribute('id'); if (id) porId[id] = leerEstilo(st); }
  for (const sm of desc(raiz, 'StyleMap')) {
    const id = sm.getAttribute('id'); if (!id) continue;
    const par = hijos(sm, 'Pair').find((p) => texto(p, 'key') === 'normal') || hijos(sm, 'Pair')[0];
    if (!par) continue;
    const url = texto(par, 'styleUrl').split('#').pop();
    const inl = hijo(par, 'Style');
    porId[id] = inl ? leerEstilo(inl, porId[url] || {}) : { ...(porId[url] || {}) };
  }
  const estilos = [], claveEst = new Map();
  const indiceEstilo = (e) => { const k = JSON.stringify(e); if (!claveEst.has(k)) { claveEst.set(k, estilos.length); estilos.push(e); } return claveEst.get(k); };

  // íconos: los que vienen dentro del KMZ se guardan como dataURL; los de internet se usan con su URL
  const iconos = {};
  const mime = (n) => (/\.png$/i.test(n) ? 'image/png' : /\.gif$/i.test(n) ? 'image/gif' : /\.svg$/i.test(n) ? 'image/svg+xml' : 'image/jpeg');
  const icono = (href) => {
    if (!href) return null;
    if (/^https?:\/\//i.test(href)) return href;
    const k = Object.keys(archivos).find((n) => n === href || n.endsWith('/' + href) || href.endsWith(n));
    if (!k) return null;
    if (!iconos[href]) { let b = ''; const u8 = archivos[k]; for (let i = 0; i < u8.length; i += 0x8000) b += String.fromCharCode(...u8.subarray(i, i + 0x8000)); iconos[href] = `data:${mime(k)};base64,${btoa(b)}`; }
    return href;
  };

  let sig = 1, avisos = new Set();
  const elementos = [];
  const bbox = [90, 180, -90, -180];
  const ampliar = ([la, lo]) => { bbox[0] = Math.min(bbox[0], la); bbox[1] = Math.min(bbox[1], lo); bbox[2] = Math.max(bbox[2], la); bbox[3] = Math.max(bbox[3], lo); };
  const ocultos = [];

  function recorrer(el, ruta) {
    const out = [];
    for (const c of el.children) {
      const tipo = c.localName;
      if (tipo === 'Folder' || tipo === 'Document') {
        const nodo = { i: sig++, n: texto(c, 'name') || (tipo === 'Folder' ? 'Carpeta' : nombre) };
        if (texto(c, 'visibility') === '0') ocultos.push(nodo.i);
        nodo.h = recorrer(c, [...ruta, nodo.i]);
        if (nodo.h.length) out.push(nodo);
      } else if (tipo === 'Placemark') {
        const g = geometrias(c);
        if (!g.length) continue;
        const url = texto(c, 'styleUrl').split('#').pop();
        const inl = hijo(c, 'Style');
        const est = inl ? leerEstilo(inl, porId[url] || {}) : (porId[url] || {});
        if (est.icono) est.icono = icono(est.icono) || undefined;
        if (!est.icono) delete est.icono;
        const nodo = { i: sig++, n: texto(c, 'name') || (g[0].k === 'p' ? 'Punto' : g[0].k === 'l' ? 'Línea' : 'Polígono'), e: elementos.length };
        if (texto(c, 'visibility') === '0') ocultos.push(nodo.i);
        elementos.push({ i: nodo.i, r: ruta, n: nodo.n, s: indiceEstilo(est), d: datos(c), g });
        g.forEach((x) => (x.k === 'p' ? ampliar(x.c) : (x.k === 'l' ? x.c : x.c[0]).forEach(ampliar)));
        out.push(nodo);
      } else if (tipo === 'NetworkLink') avisos.add('Tiene enlaces de red (NetworkLink) que no se descargan: solo se muestra lo que viene dentro del archivo.');
      else if (tipo === 'GroundOverlay' || tipo === 'ScreenOverlay' || tipo === 'PhotoOverlay') avisos.add('Las imágenes superpuestas (GroundOverlay) no se muestran.');
    }
    return out;
  }
  const arbol = { i: 0, n: nombre, h: recorrer(raiz, []) };
  // un solo Document raíz: se sube un nivel para que el árbol no repita el nombre del archivo
  if (arbol.h.length === 1 && arbol.h[0].h && raiz.children.length === 1 && raiz.children[0].localName === 'Document') {
    const d = arbol.h[0]; arbol.h = d.h; elementos.forEach((e) => { e.r = e.r.filter((x) => x !== d.i); });
    if (d.n && d.n !== nombre) arbol.titulo = d.n;
  }
  return { arbol, elementos, estilos, iconos, ocultos, bbox, avisos: [...avisos] };
}

/** Lee un archivo .kml o .kmz y devuelve una capa lista para guardar y dibujar. */
export async function leerCapa(file) {
  const nombre = file.name.replace(/\.(kmz|kml)$/i, '');
  const buf = await file.arrayBuffer();
  const u8 = new Uint8Array(buf);
  const decodificar = (b) => {
    const cab = new TextDecoder('ascii').decode(b.subarray(0, 200));
    const enc = /encoding=["']([\w-]+)["']/i.exec(cab)?.[1];
    try { return new TextDecoder(enc || 'utf-8').decode(b); } catch { return new TextDecoder('utf-8').decode(b); }
  };
  let partes;
  if (u8[0] === 0x50 && u8[1] === 0x4b) { // ZIP -> KMZ
    const archivos = await leerZip(buf, /\.(kml|png|jpe?g|gif|svg)$/i);
    const kmls = Object.keys(archivos).filter((n) => /\.kml$/i.test(n)).sort((a, b) => (/(^|\/)doc\.kml$/i.test(b) - /(^|\/)doc\.kml$/i.test(a)) || a.length - b.length);
    if (!kmls.length) throw new Error(`«${file.name}» no contiene ningún .kml.`);
    partes = kmls.map((n) => leerKml(decodificar(archivos[n]), kmls.length > 1 ? n.replace(/\.kml$/i, '') : nombre, archivos));
  } else {
    partes = [leerKml(decodificar(u8), nombre)];
  }
  // unir varios KML de un mismo KMZ (cada uno como carpeta)
  let capa = partes[0];
  if (partes.length > 1) {
    const elementos = [], estilos = [], iconos = {}, ocultos = [], h = [], avisos = new Set(), bbox = [90, 180, -90, -180];
    let base = 0;
    for (const p of partes) {
      const desp = base, de = elementos.length, ds = estilos.length;
      const renum = (n) => ({ ...n, i: n.i + desp, ...(n.h ? { h: n.h.map(renum) } : {}), ...(n.e != null ? { e: n.e + de } : {}) });
      const carpeta = { i: desp + 199999, n: p.arbol.titulo || p.arbol.n, h: p.arbol.h.map(renum) };
      h.push(carpeta);
      p.elementos.forEach((e) => elementos.push({ ...e, i: e.i + desp, r: [carpeta.i, ...e.r.map((x) => x + desp)], s: e.s + ds }));
      estilos.push(...p.estilos); Object.assign(iconos, p.iconos); ocultos.push(...p.ocultos.map((x) => x + desp)); p.avisos.forEach((a) => avisos.add(a));
      bbox[0] = Math.min(bbox[0], p.bbox[0]); bbox[1] = Math.min(bbox[1], p.bbox[1]); bbox[2] = Math.max(bbox[2], p.bbox[2]); bbox[3] = Math.max(bbox[3], p.bbox[3]);
      base += 200000;
    }
    capa = { arbol: { i: 0, n: nombre, h }, elementos, estilos, iconos, ocultos, bbox, avisos: [...avisos] };
  }
  if (!capa.elementos.length) throw new Error(`«${file.name}» no tiene puntos, líneas ni polígonos para mostrar.`);
  const cuenta = { p: 0, l: 0, a: 0 };
  capa.elementos.forEach((e) => e.g.forEach((g) => cuenta[g.k]++));
  return { nombre, archivo: file.name, n: capa.elementos.length, cuenta, ...capa };
}

// ---------------------------------------------------------------- visibilidad (por usuario, como Google Earth)
const CLAVE_VIS = 'cm-capas-vis:';
export function leerVisibilidad(capa) {
  try { const v = JSON.parse(localStorage.getItem(CLAVE_VIS + capa.id) || 'null'); if (v) return { on: v.on !== false, ocultos: new Set(v.ocultos || []), abiertos: new Set(v.abiertos || []) }; } catch { /* */ }
  return { on: true, ocultos: new Set(capa.ocultos || []), abiertos: new Set() };
}
export function guardarVisibilidad(capa) {
  try { localStorage.setItem(CLAVE_VIS + capa.id, JSON.stringify({ on: capa.vis.on, ocultos: [...capa.vis.ocultos], abiertos: [...capa.vis.abiertos] })); } catch { /* */ }
}
export function borrarVisibilidad(id) { try { localStorage.removeItem(CLAVE_VIS + id); } catch { /* */ } }

/** ¿Se dibuja el elemento? (capa encendida, el elemento y todas sus carpetas encendidos) */
export const elementoVisible = (capa, e) => capa.vis.on && !capa.vis.ocultos.has(e.i) && !e.r.some((x) => capa.vis.ocultos.has(x));

/** Estilo efectivo del elemento con valores por defecto (como Google Earth: líneas blancas, chinche amarilla). */
export function estiloDe(capa, e) {
  const s = capa.estilos[e.s] || {};
  return {
    linea: s.l || '#ffffff', lineaA: s.la ?? 1, ancho: s.w || 2,
    relleno: s.f || s.l || '#ffffff', rellenoA: s.fa ?? 0.25, sinBorde: !!s.sinBorde,
    punto: s.p || '#ffd400', puntoA: s.pa ?? 1, escala: s.esc || 1,
    icono: s.icono ? (capa.iconos?.[s.icono] || (/^https?:/i.test(s.icono) ? s.icono : null)) : null,
  };
}
/** Ruta de carpetas del elemento, en texto. */
export function rutaDe(capa, e) {
  const nombres = new Map();
  const rec = (n) => { nombres.set(n.i, n.n); (n.h || []).forEach(rec); };
  if (!capa._nombres) { rec(capa.arbol); capa._nombres = nombres; }
  return [capa.nombre, ...e.r.map((x) => capa._nombres.get(x)).filter(Boolean)].join(' › ');
}

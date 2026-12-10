// Perfil del terreno desde la TOPOGRAFÍA en shapefile (.shp + .dbf [+ .prj], o un .zip), dos tipos:
//   - Curvas de nivel (líneas): se cruza el eje de la línea con cada curva; cada cruce es un punto del perfil.
//   - Modelo de puntos (DEM / MDT, p. ej. malla 1×1 m): la cota de cada punto del recorrido se interpola
//     con los puntos vecinos de la malla (inverso de la distancia).
// Lo que la topografía no cubra queda en null para completarlo con el mapa (Google / SRTM).
// Funciona igual en PC, celular y tableta (todo en JavaScript, sin Python).
import { SISTEMAS, proyectar } from './geo-ligero.js?v=2';

// ------------------------------------------------------------------ lectura de archivos
async function descomprimir(bytes) { // deflate «raw» (ZIP)
  if (typeof DecompressionStream === 'undefined') throw new Error('Este navegador no abre archivos comprimidos (.zip/.kmz): actualícelo o use el .shp/.kml sin comprimir.');
  const ds = new DecompressionStream('deflate-raw');
  const out = new Response(new Blob([bytes]).stream().pipeThrough(ds));
  return new Uint8Array(await out.arrayBuffer());
}
export async function leerZip(buf, filtro = /\.(shp|dbf|prj)$/i) {
  const dv = new DataView(buf), u8 = new Uint8Array(buf), archivos = {};
  let eocd = -1;
  for (let i = buf.byteLength - 22; i >= Math.max(0, buf.byteLength - 66000); i--) if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('El .zip está dañado o no es un ZIP.');
  let p = dv.getUint32(eocd + 16, true);
  const n = dv.getUint16(eocd + 10, true);
  for (let k = 0; k < n; k++) {
    const metodo = dv.getUint16(p + 10, true), tam = dv.getUint32(p + 20, true);
    const ln = dv.getUint16(p + 28, true), le = dv.getUint16(p + 30, true), lc = dv.getUint16(p + 32, true), off = dv.getUint32(p + 42, true);
    const nombre = new TextDecoder().decode(u8.subarray(p + 46, p + 46 + ln));
    p += 46 + ln + le + lc;
    if (!filtro.test(nombre) || /__MACOSX/.test(nombre)) continue;
    const ini = off + 30 + dv.getUint16(off + 26, true) + dv.getUint16(off + 28, true);
    const datos = u8.subarray(ini, ini + tam);
    archivos[nombre] = metodo === 0 ? datos.slice() : metodo === 8 ? await descomprimir(datos) : null;
  }
  return archivos;
}

/** files: FileList/array. Devuelve [{nombre, shp, dbf, prj}] (una capa por cada .shp). */
export async function leerArchivos(files) {
  const todos = {};
  for (const f of files) {
    const buf = await f.arrayBuffer();
    if (/\.zip$/i.test(f.name)) Object.assign(todos, await leerZip(buf));
    else todos[f.name] = new Uint8Array(buf);
  }
  const base = (n) => n.replace(/\.[^.]+$/, '').toLowerCase();
  const capas = Object.keys(todos).filter((n) => /\.shp$/i.test(n)).map((n) => {
    const b = base(n), par = (ext) => todos[Object.keys(todos).find((m) => base(m) === b && m.toLowerCase().endsWith(ext))];
    return { nombre: n.split('/').pop(), shp: todos[n], dbf: par('.dbf'), prj: par('.prj') };
  });
  if (!capas.length) throw new Error('No se encontró ningún archivo .shp (seleccione el .shp junto con su .dbf y .prj, o un .zip que los contenga).');
  return capas;
}

function leerDbf(u8) { // perezoso: los valores se leen solo cuando se piden (archivos de cientos de miles de filas)
  if (!u8) return { campos: [], n: 0, texto: () => '', num: () => NaN };
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const n = dv.getUint32(4, true), lh = dv.getUint16(8, true), lr = dv.getUint16(10, true);
  const dec = new TextDecoder('latin1'), campos = [];
  for (let p = 32, off = 1; p < lh - 1 && u8[p] !== 0x0d; p += 32) {
    const nombre = dec.decode(u8.subarray(p, p + 11)).replace(/\0.*$/, '').trim();
    const tipo = String.fromCharCode(u8[p + 11]), largo = u8[p + 16];
    campos.push({ nombre, tipo, off, largo }); off += largo;
  }
  const por = Object.fromEntries(campos.map((c) => [c.nombre, c]));
  const texto = (i, nombre) => { const c = por[nombre]; if (!c || i >= n) return ''; const r = lh + i * lr + c.off; return dec.decode(u8.subarray(r, r + c.largo)).trim(); };
  const num = (i, nombre) => { // lectura rápida de números (sin crear textos)
    const c = por[nombre]; if (!c || i >= n) return NaN;
    const r = lh + i * lr + c.off; let t = '';
    for (let k = r; k < r + c.largo; k++) { const ch = u8[k]; if (ch !== 32) t += String.fromCharCode(ch === 44 ? 46 : ch); }
    return t === '' ? NaN : +t;
  };
  return { campos, n, texto, num };
}

function leerShp(u8) {
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  if (dv.getInt32(0, false) !== 9994) throw new Error('El archivo .shp no es un shapefile válido.');
  const tipoArchivo = dv.getInt32(32, true), fin = Math.min(dv.getInt32(24, false) * 2, u8.byteLength);
  if ([1, 11, 21].includes(tipoArchivo)) { // puntos (DEM / MDT)
    const cap = Math.floor((fin - 100) / 28), x = new Float64Array(cap), y = new Float64Array(cap), z = tipoArchivo === 11 ? new Float64Array(cap) : null, fila = new Int32Array(cap);
    let n = 0, i = 0;
    for (let p = 100; p + 8 <= fin; i++) {
      const largo = dv.getInt32(p + 4, false) * 2, c = p + 8;
      p = c + largo;
      if (dv.getInt32(c, true) === 0) continue;
      x[n] = dv.getFloat64(c + 4, true); y[n] = dv.getFloat64(c + 12, true);
      if (z) z[n] = dv.getFloat64(c + 20, true);
      fila[n++] = i;
    }
    return { tipo: tipoArchivo, puntos: { n, x: x.subarray(0, n), y: y.subarray(0, n), z: z && z.subarray(0, n), fila: fila.subarray(0, n) } };
  }
  if (![3, 13, 23, 5, 15, 25].includes(tipoArchivo)) throw new Error(`El shapefile no tiene curvas de nivel ni puntos de elevación (tipo ${tipoArchivo}).`);
  const feats = [];
  let i = 0;
  for (let p = 100; p + 8 <= fin;) {
    const largo = dv.getInt32(p + 4, false) * 2, c = p + 8, tipo = dv.getInt32(c, true);
    p = c + largo;
    if (tipo === 0) { i++; continue; }
    const np = dv.getInt32(c + 36, true), npt = dv.getInt32(c + 40, true);
    const partes = Array.from({ length: np }, (_, k) => dv.getInt32(c + 44 + 4 * k, true));
    const pp = c + 44 + 4 * np, xy = new Float64Array(npt * 2);
    for (let k = 0; k < npt * 2; k++) xy[k] = dv.getFloat64(pp + 8 * k, true);
    let z = null;
    if (tipo === 13 || tipo === 15) { const pz = pp + 16 * npt + 16; z = new Float64Array(npt); for (let k = 0; k < npt; k++) z[k] = dv.getFloat64(pz + 8 * k, true); }
    const bbox = [dv.getFloat64(c + 4, true), dv.getFloat64(c + 12, true), dv.getFloat64(c + 20, true), dv.getFloat64(c + 28, true)];
    feats.push({ partes, xy, z, bbox, fila: i++ });
  }
  return { tipo: tipoArchivo, feats };
}

// ------------------------------------------------------------------ sistema y campo de cota
export function sistemaDesdePrj(prj, ejemplo) {
  const wkt = prj ? new TextDecoder().decode(prj) : '';
  const nom = ((wkt.match(/^\s*PROJ(?:CS|CRS)\s*\[\s*"([^"]*)"/i) || [])[1] || '').toLowerCase().replace(/[\s-]+/g, '_');
  if (wkt) {
    if (/origen_nacional|ctm12|ctm_12/.test(nom) || /9377/.test(wkt)) return 'ORIGEN_NACIONAL';
    if (/utm_zone_18n|utm_18n|zone_18n/.test(nom)) return 'UTM18N';
    if (/utm_zone_17n|zone_17n/.test(nom)) return 'UTM17N';
    if (/utm_zone_19n|zone_19n/.test(nom)) return 'UTM19N';
    if (/far_west|oeste_oeste/.test(nom)) return 'GK_OESTE_OESTE';
    if (/east_central|este_central/.test(nom)) return 'GK_ESTE_CENTRAL';
    if (/west|oeste/.test(nom)) return 'GK_OESTE';
    if (/east|_este/.test(nom)) return 'GK_ESTE';
    if (/bogota/.test(nom)) return 'GK_BOGOTA';
    if (!nom && /GEOG(CS|CRS)/i.test(wkt)) return /magna/i.test(wkt) ? 'MAGNA_GEO' : 'WGS84';
  }
  if (ejemplo) { // sin .prj: por el rango de las coordenadas (Huila y vecinos)
    const [x, y] = ejemplo;
    if (Math.abs(x) <= 180 && Math.abs(y) <= 90) return 'WGS84';
    if (x > 4.4e6 && x < 5.6e6 && y > 1.0e6 && y < 2.9e6) return 'ORIGEN_NACIONAL';
    if (x > 1e5 && x < 9e5 && y < 6e5) return 'UTM18N';
    if (x > 4e5 && x < 1.6e6 && y > 4e5 && y < 1.6e6) return 'GK_BOGOTA';
  }
  return 'ORIGEN_NACIONAL';
}
const NOMBRES_COTA = /^(cota|elev|elevation|elevacion|elevación|contour|z|altura|altitud|altitude|level|nivel|cota_m|elev_m|h|valor|value|curva|dem|mde|mdt|dtm|dsm|grid_code|rastervalu|z_value)$/i;
const PARECE_COTA = /cota|elev|contour|altit|nivel|level|dem|mdt|mde|dtm|^z$|^h$/i;
const NO_COTA = /^(objectid|fid|id|gid|oid|norte|este|north|east|x|y|lat|lon|latitud|longitud|latitude|longitude|shape_.*|area|length|perimeter)$/i;

/** Lee las capas y devuelve la información para que el usuario confirme sistema y campo. */
export async function analizar(files) {
  const capas = await leerArchivos(files);
  return capas.map((c) => {
    const shp = leerShp(c.shp), dbf = leerDbf(c.dbf);
    const pts = shp.puntos, feats = shp.feats || [];
    const filas = pts ? Array.from(pts.fila.subarray(0, 50)) : feats.slice(0, 50).map((f) => f.fila);
    const numericos = dbf.campos.filter((k) => /[NFD]/.test(k.tipo) || filas.every((i) => { const t = dbf.texto(i, k.nombre); return t === '' || Number.isFinite(+t.replace(',', '.')); }))
      .map((k) => k.nombre);
    const conZ = pts ? !!pts.z && pts.z.subarray(0, 50).some((v) => v !== 0) : feats.some((f) => f.z && f.z.some((v) => v !== 0));
    const campo = numericos.find((k) => NOMBRES_COTA.test(k)) || numericos.find((k) => PARECE_COTA.test(k) && !NO_COTA.test(k)) || (conZ ? '__z' : numericos.find((k) => !NO_COTA.test(k)) || numericos[0] || null);
    const ej = pts ? (pts.n ? [pts.x[0], pts.y[0]] : null) : feats[0] ? [feats[0].xy[0], feats[0].xy[1]] : null;
    let bbox;
    if (pts) { bbox = [Infinity, Infinity, -Infinity, -Infinity]; for (let k = 0; k < pts.n; k++) { const x = pts.x[k], y = pts.y[k]; if (x < bbox[0]) bbox[0] = x; if (y < bbox[1]) bbox[1] = y; if (x > bbox[2]) bbox[2] = x; if (y > bbox[3]) bbox[3] = y; } }
    else bbox = feats.reduce((b, f) => [Math.min(b[0], f.bbox[0]), Math.min(b[1], f.bbox[1]), Math.max(b[2], f.bbox[2]), Math.max(b[3], f.bbox[3])], [Infinity, Infinity, -Infinity, -Infinity]);
    const wkt = c.prj ? new TextDecoder().decode(c.prj) : '';
    const datumViejo = /bogota_?1975|D_Bogota\b/i.test(wkt) && !/magna/i.test(wkt);
    // una capa de líneas sin cotas distintas (p. ej. el eje de la línea) no sirve como curvas de nivel
    let sinCotas = false;
    if (!pts) {
      const vals = new Set(feats.slice(0, 300).map((f) => (campo === '__z' ? f.z?.[0] : campo ? dbf.num(f.fila, campo) : NaN)).filter(Number.isFinite));
      sinCotas = vals.size < 2;
    }
    return { nombre: c.nombre, tipo: pts ? 'puntos' : 'curvas', sinCotas, n: pts ? pts.n : feats.length, feats, pts, dbf, campos: numericos, conZ, campo,
      sistema: sistemaDesdePrj(c.prj, ej), tienePrj: !!c.prj, datumViejo, bbox };
  });
}

function cotaDe(capa, f, campo, k) {
  if (campo === '__z') return f.z ? f.z[k] : NaN;
  return capa.dbf.num(f.fila, campo);
}

// ------------------------------------------------------------------ modelo de puntos (DEM)
// Índice por celdas para buscar vecinos rápido; la separación de la malla se mide con los primeros puntos.
function indicePuntos(capa, campo) {
  const llave = campo;
  if (capa._idx?.campo === llave) return capa._idx;
  const { n, x, y, fila } = capa.pts;
  const z = new Float32Array(n);
  for (let k = 0; k < n; k++) z[k] = campo === '__z' ? capa.pts.z[k] : capa.dbf.num(fila[k], campo);
  const d = [];
  for (let k = 1; k < Math.min(n, 2000); k++) { const v = Math.hypot(x[k] - x[k - 1], y[k] - y[k - 1]); if (v > 1e-6) d.push(v); }
  d.sort((a, b) => a - b);
  const sep = d.length ? d[Math.floor(d.length * 0.1)] : 1;
  const tam = sep * 3, x0 = capa.bbox[0], y0 = capa.bbox[1];
  const nx = Math.floor((capa.bbox[2] - x0) / tam) + 1;
  const celda = new Int32Array(n);
  const cuenta = new Map();
  for (let k = 0; k < n; k++) { const c = Math.floor((y[k] - y0) / tam) * nx + Math.floor((x[k] - x0) / tam); celda[k] = c; cuenta.set(c, (cuenta.get(c) || 0) + 1); }
  const ini = new Map(); let acc = 0;
  for (const [c, m] of cuenta) { ini.set(c, acc); acc += m; }
  const orden = new Int32Array(n), pos = new Map(ini);
  for (let k = 0; k < n; k++) { const c = celda[k], p = pos.get(c); orden[p] = k; pos.set(c, p + 1); }
  capa._idx = { campo: llave, z, sep, tam, x0, y0, nx, ini, cuenta, orden };
  return capa._idx;
}
function cotaPuntos(capa, idx, px, py) {
  const { tam, x0, y0, nx, ini, cuenta, orden, z, sep } = idx, { x, y } = capa.pts;
  const cx = Math.floor((px - x0) / tam), cy = Math.floor((py - y0) / tam), R = sep * 2.1;
  let sw = 0, sz = 0;
  for (let j = cy - 1; j <= cy + 1; j++) for (let i = cx - 1; i <= cx + 1; i++) {
    if (i < 0 || i >= nx || j < 0) continue;
    const c = j * nx + i, a = ini.get(c);
    if (a === undefined) continue;
    for (let q = a, b = a + cuenta.get(c); q < b; q++) {
      const k = orden[q], d = Math.hypot(x[k] - px, y[k] - py);
      if (d > R || !Number.isFinite(z[k]) || z[k] < -1000) continue;
      if (d < 1e-6) return z[k];
      const w = 1 / (d * d); sw += w; sz += w * z[k];
    }
  }
  return sw ? sz / sw : null;
}

/**
 * Cota de la topografía en cada muestra del recorrido.
 * muestras: [{lat, lon, x, apoyo}] (en orden); devuelve { z: (cota|null)[], extra: [{x, cota}] (cruces con curvas), detalle }.
 */
export function evaluar(capa, { sistema, campo }, muestras) {
  if (capa.tipo === 'puntos') {
    const idx = indicePuntos(capa, campo);
    const z = muestras.map((m) => { const [px, py] = proyectar(sistema, +m.lat, +m.lon); return cotaPuntos(capa, idx, px, py); });
    const n = z.filter((v) => v != null).length;
    return { z, extra: [], detalle: `${n} de ${muestras.length} puntos del recorrido dentro del modelo (malla de ${idx.sep.toFixed(idx.sep < 10 ? 1 : 0)} m)`, cubiertos: n };
  }
  const ap = muestras.filter((m) => m.apoyo != null);
  const r = perfilDesdeCurvas(capa, { sistema, campo }, ap, ap.map((m) => m.x));
  const x0 = r.puntos.length ? r.puntos[0].x : Infinity, x1 = r.puntos.length ? r.puntos.at(-1).x : -Infinity;
  const z = muestras.map((m) => (m.apoyo != null ? r.zApoyos[ap.indexOf(m)] : (m.x >= x0 && m.x <= x1 ? undefined : null)));
  // undefined = cubierto por las curvas (el perfil lo dan los cruces); null = falta (se completa con el mapa)
  return { z, extra: r.puntos, detalle: `${r.cruces} cruces de la línea con las curvas`, cubiertos: r.cruces };
}

// ------------------------------------------------------------------ cruce del eje con las curvas
/**
 * apoyos: [{lat, lon}] en orden; xs: abscisas de cada estructura (m) a lo largo de la línea.
 * Devuelve { puntos: [{x, cota}], zApoyos: [cota|null], cruces, dentro } en el sistema de la capa.
 */
export function perfilDesdeCurvas(capa, { sistema, campo }, apoyos, xs) {
  const P = apoyos.map((a) => proyectar(sistema, +a.lat, +a.lon));
  const puntos = [];
  // segmentos de las curvas con su cota (si la cota es por vértice —PolylineZ—, se toma la del vértice)
  for (let i = 0; i < P.length - 1; i++) {
    const [ax, ay] = P[i], [bx, by] = P[i + 1], dx = bx - ax, dy = by - ay;
    const bx0 = Math.min(ax, bx), bx1 = Math.max(ax, bx), by0 = Math.min(ay, by), by1 = Math.max(ay, by);
    for (const f of capa.feats) {
      if (f.bbox[2] < bx0 || f.bbox[0] > bx1 || f.bbox[3] < by0 || f.bbox[1] > by1) continue;
      const npt = f.xy.length / 2;
      for (let pa = 0; pa < f.partes.length; pa++) {
        const ini = f.partes[pa], fin = pa + 1 < f.partes.length ? f.partes[pa + 1] : npt;
        for (let k = ini; k < fin - 1; k++) {
          const cx = f.xy[2 * k], cy = f.xy[2 * k + 1], ex = f.xy[2 * k + 2] - cx, ey = f.xy[2 * k + 3] - cy;
          const den = dx * ey - dy * ex;
          if (Math.abs(den) < 1e-12) continue;
          const t = ((cx - ax) * ey - (cy - ay) * ex) / den, u = ((cx - ax) * dy - (cy - ay) * dx) / den;
          if (t < 0 || t > 1 || u < 0 || u > 1) continue;
          const z = campo === '__z' ? f.z[k] + u * (f.z[k + 1] - f.z[k]) : cotaDe(capa, f, campo, k);
          if (Number.isFinite(z)) puntos.push({ x: xs[i] + t * (xs[i + 1] - xs[i]), cota: z });
        }
      }
    }
  }
  puntos.sort((a, b) => a.x - b.x);
  const limpio = puntos.filter((p, k) => !k || p.x - puntos[k - 1].x > 0.01 || p.cota !== puntos[k - 1].cota);
  const geografico = SISTEMAS[sistema]?.tipo === 'geografico';
  const zApoyos = xs.map((x, i) => {
    if (limpio.length && x >= limpio[0].x - 0.01 && x <= limpio.at(-1).x + 0.01) {
      const j = limpio.findIndex((p) => p.x >= x);
      if (j <= 0) return limpio[Math.max(j, 0)].cota;
      const a = limpio[j - 1], b = limpio[j];
      return b.x - a.x < 1e-9 ? b.cota : a.cota + (b.cota - a.cota) * (x - a.x) / (b.x - a.x);
    }
    return cotaPorCercania(capa, campo, P[i], geografico); // antes del primer cruce o después del último
  });
  return { puntos: limpio, zApoyos, cruces: limpio.length };
}

// Cota de un punto con las dos curvas más cercanas de distinta cota (en cualquier dirección), hasta 200 m.
function cotaPorCercania(capa, campo, [px, py], geografico) {
  const R = 200, kx = geografico ? 111320 * Math.cos(py * Math.PI / 180) : 1, ky = geografico ? 110574 : 1;
  const cand = [];
  for (const f of capa.feats) {
    if ((f.bbox[0] - px) * kx > R || (px - f.bbox[2]) * kx > R || (f.bbox[1] - py) * ky > R || (py - f.bbox[3]) * ky > R) continue;
    const npt = f.xy.length / 2;
    let mejor = Infinity, zm = NaN;
    for (let pa = 0; pa < f.partes.length; pa++) {
      const ini = f.partes[pa], fin = pa + 1 < f.partes.length ? f.partes[pa + 1] : npt;
      for (let k = ini; k < fin - 1; k++) {
        const ax = (f.xy[2 * k] - px) * kx, ay = (f.xy[2 * k + 1] - py) * ky, bx = (f.xy[2 * k + 2] - px) * kx, by = (f.xy[2 * k + 3] - py) * ky;
        const dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy;
        const t = L2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / L2)) : 0;
        const d = Math.hypot(ax + t * dx, ay + t * dy);
        if (d < mejor) { mejor = d; zm = campo === '__z' ? f.z[k] + t * (f.z[k + 1] - f.z[k]) : cotaDe(capa, f, campo, k); }
      }
    }
    if (mejor <= R && Number.isFinite(zm)) cand.push({ d: mejor, z: zm });
  }
  cand.sort((a, b) => a.d - b.d);
  if (!cand.length) return null;
  const c1 = cand[0], c2 = cand.find((c) => Math.abs(c.z - c1.z) > 1e-6);
  if (!c2) return c1.d < 1 ? c1.z : null;
  return c1.z + (c2.z - c1.z) * c1.d / (c1.d + c2.d);
}

export const nombreSistema = (c) => SISTEMAS[c]?.nombre || c;
export const sistemasCurvas = () => Object.values(SISTEMAS).filter((s) => s.tipo !== 'local');

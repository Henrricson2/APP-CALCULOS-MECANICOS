// Perfil del terreno desde las CURVAS DE NIVEL de la topografía (shapefile .shp + .dbf [+ .prj], o un .zip).
// Funciona igual en PC, celular y tableta (todo en JavaScript, sin Python ni internet).
// Método: se cruza el eje de la línea (estructura a estructura) con cada curva; cada cruce da un punto
// (abscisa, cota) del perfil. La cota de cada estructura se interpola entre los cruces vecinos.
import { SISTEMAS, proyectar } from './geo-ligero.js?v=2';

// ------------------------------------------------------------------ lectura de archivos
async function descomprimir(bytes) { // deflate «raw» (ZIP)
  if (typeof DecompressionStream === 'undefined') throw new Error('Este navegador no abre .zip: seleccione juntos los archivos .shp, .dbf y .prj.');
  const ds = new DecompressionStream('deflate-raw');
  const out = new Response(new Blob([bytes]).stream().pipeThrough(ds));
  return new Uint8Array(await out.arrayBuffer());
}
async function leerZip(buf) {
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
    if (!/\.(shp|dbf|prj)$/i.test(nombre) || /__MACOSX/.test(nombre)) continue;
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

function leerDbf(u8) {
  if (!u8) return { campos: [], filas: [] };
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const n = dv.getUint32(4, true), lh = dv.getUint16(8, true), lr = dv.getUint16(10, true);
  const dec = new TextDecoder('latin1'), campos = [];
  for (let p = 32, off = 1; p < lh - 1 && u8[p] !== 0x0d; p += 32) {
    const nombre = dec.decode(u8.subarray(p, p + 11)).replace(/\0.*$/, '').trim();
    const tipo = String.fromCharCode(u8[p + 11]), largo = u8[p + 16];
    campos.push({ nombre, tipo, off, largo }); off += largo;
  }
  const filas = [];
  for (let i = 0; i < n; i++) {
    const r = lh + i * lr, fila = {};
    for (const c of campos) fila[c.nombre] = dec.decode(u8.subarray(r + c.off, r + c.off + c.largo)).trim();
    filas.push(fila);
  }
  return { campos, filas };
}

function leerShp(u8) {
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  if (dv.getInt32(0, false) !== 9994) throw new Error('El archivo .shp no es un shapefile válido.');
  const tipoArchivo = dv.getInt32(32, true);
  if (![3, 13, 23, 5, 15, 25].includes(tipoArchivo)) throw new Error('El shapefile no tiene líneas (curvas de nivel): tiene ' + ({ 1: 'puntos', 11: 'puntos', 8: 'multipuntos' }[tipoArchivo] || `tipo ${tipoArchivo}`) + '.');
  const feats = [], fin = dv.getInt32(24, false) * 2;
  for (let p = 100; p + 8 <= fin;) {
    const largo = dv.getInt32(p + 4, false) * 2, c = p + 8, tipo = dv.getInt32(c, true);
    p = c + largo;
    if (tipo === 0) { feats.push(null); continue; }
    const np = dv.getInt32(c + 36, true), npt = dv.getInt32(c + 40, true);
    const partes = Array.from({ length: np }, (_, k) => dv.getInt32(c + 44 + 4 * k, true));
    const pp = c + 44 + 4 * np, xy = new Float64Array(npt * 2);
    for (let k = 0; k < npt * 2; k++) xy[k] = dv.getFloat64(pp + 8 * k, true);
    let z = null;
    if (tipo === 13 || tipo === 15) { const pz = pp + 16 * npt + 16; z = new Float64Array(npt); for (let k = 0; k < npt; k++) z[k] = dv.getFloat64(pz + 8 * k, true); }
    const bbox = [dv.getFloat64(c + 4, true), dv.getFloat64(c + 12, true), dv.getFloat64(c + 20, true), dv.getFloat64(c + 28, true)];
    feats.push({ partes, xy, z, bbox });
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
const NOMBRES_COTA = /^(cota|elev|elevation|elevacion|elevación|contour|z|altura|altitud|altitude|level|nivel|cota_m|elev_m|h|valor|value|curva)$/i;
const PARECE_COTA = /cota|elev|contour|altit|nivel|level|^z$|^h$/i;

/** Lee las capas y devuelve la información para que el usuario confirme sistema y campo. */
export async function analizar(files) {
  const capas = await leerArchivos(files);
  return capas.map((c) => {
    const shp = leerShp(c.shp), dbf = leerDbf(c.dbf);
    const feats = shp.feats.map((f, i) => f && { ...f, fila: dbf.filas[i] || {} }).filter(Boolean);
    const numericos = dbf.campos.filter((k) => /[NFD]/.test(k.tipo) || feats.slice(0, 50).every((f) => f.fila[k.nombre] === '' || Number.isFinite(+String(f.fila[k.nombre]).replace(',', '.'))));
    const conZ = feats.some((f) => f.z && f.z.some((v) => v !== 0));
    const campo = numericos.find((k) => NOMBRES_COTA.test(k.nombre))?.nombre || numericos.find((k) => PARECE_COTA.test(k.nombre))?.nombre || (conZ ? '__z' : numericos[0]?.nombre || null);
    const ej = feats[0] ? [feats[0].xy[0], feats[0].xy[1]] : null;
    const bbox = feats.reduce((b, f) => [Math.min(b[0], f.bbox[0]), Math.min(b[1], f.bbox[1]), Math.max(b[2], f.bbox[2]), Math.max(b[3], f.bbox[3])], [Infinity, Infinity, -Infinity, -Infinity]);
    const wkt = c.prj ? new TextDecoder().decode(c.prj) : '';
    const datumViejo = /bogota_?1975|D_Bogota\b/i.test(wkt) && !/magna/i.test(wkt);
    return { nombre: c.nombre, feats, campos: numericos.map((k) => k.nombre), conZ, campo, sistema: sistemaDesdePrj(c.prj, ej), tienePrj: !!c.prj, datumViejo, bbox };
  });
}

function cotaDe(f, campo, k) {
  if (campo === '__z') return f.z ? f.z[k] : NaN;
  return +String(f.fila[campo] ?? '').replace(',', '.');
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
          const z = campo === '__z' ? f.z[k] + u * (f.z[k + 1] - f.z[k]) : cotaDe(f, campo, k);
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
        if (d < mejor) { mejor = d; zm = campo === '__z' ? f.z[k] + t * (f.z[k + 1] - f.z[k]) : cotaDe(f, campo, k); }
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

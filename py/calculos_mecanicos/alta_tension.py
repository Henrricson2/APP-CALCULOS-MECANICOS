"""
Alta tensión (115 / 230 kV): plantillado con torres de las familias del catálogo.

Funciona aparte de media tensión: un proyecto «AT» usa este módulo y uno «MT» sigue igual.

Por cada estructura se usa una torre del catálogo (familias_at.json, tomado de los DXF de
familias 115 kV y 230 kV) con su pata de extensión:

  * Altura que gobierna la distancia al terreno = FASE MÁS BAJA de la torre + pata
    (grapa: al final de la cadena en I en suspensión, en la cruceta en retención).
  * Retenciones (familias B, C, D, 2B…, PA, PT, E, CR) cortan las secciones de tendido.
  * Torre automática (si no se elige): por el ángulo de deflexión y la serie del proyecto
    (sencillo A-D, doble 2A-2D, postes PS/PA/PT); los extremos son terminales.
  * Cable de guarda: se tiende para que su flecha a EDS sea `guarda_factor_flecha` × la del
    conductor (vano regulador ponderado) y se verifica su separación con la fase superior.
  * Distancia al terreno RETIE Tabla 3.10.2.a según el tipo de terreno, corregida +3 % por cada
    300 m sobre 1000 m s. n. m. (tensiones > 57,5 kV).
  * Torres: eolovano, gravivano (frío, caliente y con viento), ángulo, oscilación de la cadena de
    suspensión, árbol de cargas (normal con viento máximo y rotura) y verificación contra los
    límites de cada familia (SUPUESTOS editables: no venían en los planos).
"""
from __future__ import annotations

import copy
import math

import numpy as np
import pandas as pd

from .cambio_estado import ErrorCalculo
from .catenaria import catenaria_por_parametro
from .config import BIBLIOTECA_CONDUCTORES, BIBLIOTECA_GUARDAS, Proyecto
from .datos import DatosLinea, construir_datos

from .familias_at_datos import DATOS as _CAT   # catálogo (de los DXF de familias 115 kV y 230 kV)

# RETIE (Res. 40117/2024 compilada) Tabla 3.10.2.a: distancia vertical mínima al suelo (m)
DIST_RETIE = {
    "vias": ("Cruces con carreteras, calles y áreas con tráfico vehicular", {"115": 6.1, "230": 8.5}),
    "bosque_control": ("Bosques, cultivos y pastos con control de altura de copas", {"115": 6.1, "230": 6.8}),
    "bosque_sin_control": ("Bosques sin control del crecimiento, maquinaria alta o ferrocarril sin electrificar",
                           {"115": 8.6, "230": 9.3}),
    "rio_no_navegable": ("Ríos o canales no aptos para embarcaciones de más de 2 m", {"115": 5.6, "230": 6.3}),
    "rio_navegable": ("Ríos o canales navegables (embarcaciones de 2 a 7 m)", {"115": 10.6, "230": 11.3}),
}

# Valores por defecto al elegir el nivel de tensión
DEFECTOS_NIVEL = {
    "115": {"conductor": "477 ACSR HAWK 26/7", "peso_cadena_susp_kgf": 55.0, "peso_cadena_ret_kgf": 110.0,
            "variante_defecto": 3},
    "230": {"conductor": "795 ACSR DRAKE 26/7", "peso_cadena_susp_kgf": 95.0, "peso_cadena_ret_kgf": 190.0,
            "variante_defecto": 3},
}

# Límites de diseño por familia: SUPUESTOS de anteproyecto (no venían en los planos). Se editan
# en Parámetros. ang_max (°), eolo_max = vano viento máximo (m), grav_max / grav_min = vano peso (m).
_L = lambda a, e, gmax, gmin: {"ang_max": a, "eolo_max": e, "grav_max": gmax, "grav_min": gmin}  # noqa: E731
LIMITES_SUPUESTOS = {
    "115": {"A": _L(2, 400, 600, 50), "B": _L(30, 450, 800, -200), "C": _L(45, 450, 900, -300),
            "D": _L(90, 450, 1000, -400), "2A": _L(2, 400, 600, 50), "2B": _L(30, 450, 800, -200),
            "2C": _L(45, 450, 900, -300), "2D": _L(90, 450, 1000, -400), "PS": _L(2, 250, 350, 50),
            "PA": _L(30, 250, 400, -100), "PT": _L(90, 250, 450, -200), "E": _L(45, 350, 600, -200),
            "AA": _L(8, 600, 900, 50), "CR": _L(45, 900, 1300, -300), "4C": _L(2, 350, 500, 50),
            "MC": _L(2, 200, 300, 50)},
    "230": {"A": _L(5, 450, 700, 80), "B": _L(30, 500, 900, -200), "C": _L(45, 500, 1000, -300),
            "D": _L(60, 500, 1100, -400), "2A": _L(5, 450, 700, 80), "2B": _L(30, 500, 900, -200),
            "2C": _L(45, 500, 1000, -300), "2D": _L(60, 500, 1100, -400), "PS": _L(2, 300, 400, 50),
            "PA": _L(30, 300, 450, -100), "PT": _L(90, 300, 500, -200), "E": _L(45, 400, 700, -200),
            "A0": _L(0.5, 350, 500, 80), "AA": _L(8, 650, 1000, 50), "AT": _L(5, 450, 700, 80),
            "CR": _L(45, 1000, 1500, -300), "MC": _L(2, 250, 350, 50)},
}

SERIES = {"sencillo": ["A", "B", "C", "D"], "doble": ["2A", "2B", "2C", "2D"], "postes": ["PS", "PA", "PT"]}
FUNCION = {"S": "Suspensión", "R": "Retención", "T": "Terminal"}
PATAS = [round(1.5 * k, 1) for k in range(7)]          # 0 … 9 m cada 1,5 m


def _f(v):
    try:
        x = float(str(v).replace(",", ".")) if v not in (None, "") else None
        return x if x is not None and math.isfinite(x) else None
    except (TypeError, ValueError):
        return None


def catalogo(nivel: str) -> dict:
    if str(nivel) not in _CAT["torres"]:
        raise ErrorCalculo(f"No hay catálogo de torres para {nivel} kV (use 115 o 230).")
    return _CAT["torres"][str(nivel)]


def limites(cfg, familia: str) -> dict:
    base = dict(LIMITES_SUPUESTOS.get(cfg.nivel, {}).get(familia) or _L(90, 9999, 9999, -9999))
    base.update({k: v for k, v in ((cfg.limites or {}).get(familia) or {}).items() if _f(v) is not None})
    return {k: float(v) for k, v in base.items()}


def fase_baja(t: dict) -> float:
    return min(h for _, h in t["fases"])


def fase_alta(t: dict) -> float:
    return max(h for _, h in t["fases"])


def altura_guarda(t: dict) -> float:
    return max((h for _, h in t["guardas"]), default=t["H"])


def niveles_fases(t: dict) -> list[float]:
    """Alturas distintas de las fases de la torre (m sobre el terreno, sin pata), de abajo hacia arriba."""
    return sorted({round(h, 2) for _, h in t["fases"]})


def alturas_nivel(torres: list[dict], j: int, m: int) -> list[float]:
    """Altura de amarre del nivel de fases j (0 = el más bajo, m-1 = el más alto) en cada torre.
    Cada torre aporta SUS alturas (dependen del tipo de estructura y de la pata); si una torre tiene
    menos niveles que otras, el nivel j se reparte proporcionalmente entre los suyos."""
    out = []
    for T in torres:
        L = niveles_fases(T["t"])
        k = 0 if m <= 1 else round(j * (len(L) - 1) / (m - 1))
        out.append(L[k] + T["pata"])
    return out


def separacion_fases(t: dict) -> float:
    """Menor distancia entre dos fases de la torre (m)."""
    f = t["fases"]
    return min((math.dist(p, q) for i, p in enumerate(f) for q in f[i + 1:]), default=float("inf"))


def torre_auto(nivel: str, serie: str, angulo: float, extremo: bool, retencion: bool, variante: int) -> str:
    """Torre por ángulo de deflexión: la familia más liviana que lo admite (extremos: terminal)."""
    cat = catalogo(nivel)
    fams = SERIES.get(serie) or SERIES["sencillo"]
    if extremo:
        fam = fams[-1]
    else:
        fam = next((f for f in fams if (LIMITES_SUPUESTOS[nivel].get(f) or {}).get("ang_max", 0) >= angulo - 1e-9),
                   fams[-1])
        if retencion and fam == fams[0]:
            fam = fams[1]               # retención marcada (anticascada) en tangente
    if fam in cat:
        return fam                      # postes / especiales sin variantes
    vs = sorted((t["variante"], k) for k, t in cat.items() if t["familia"] == fam and t["variante"])
    if not vs:
        raise ErrorCalculo(f"La familia {fam} no está en el catálogo {nivel} kV.")
    return min(vs, key=lambda v: (abs(v[0] - variante), -v[0]))[1]


def distancia_retie(cfg, altitud: float | None) -> tuple[float, str]:
    desc, vals = DIST_RETIE.get(cfg.terreno, DIST_RETIE["vias"])
    d = vals[str(cfg.nivel)]
    fac = 1.0 + 0.03 * max(0.0, (altitud or 0) - 1000.0) / 300.0
    total = d * fac + float(cfg.margen_m or 0)
    det = f"RETIE Tabla 3.10.2.a ({desc}): {d:.1f} m"
    if fac > 1:
        det += f" × {fac:.3f} por altitud {altitud:.0f} m s. n. m."
    if cfg.margen_m:
        det += f" + margen {cfg.margen_m:.2f} m"
    return round(total, 3), det


def _datos_con_alturas(datos: DatosLinea, alturas) -> DatosLinea:
    ap = datos.apoyos.copy()
    ap["altura"] = np.asarray(alturas, dtype=float)
    d = DatosLinea(datos.archivo, ap, None, None, None, datos.terreno, datos.y_es_terreno)
    d.deflexiones = getattr(datos, "deflexiones", None)
    return d


def _catenarias(res, clave):
    out = []
    for k, c in enumerate(res.catenarias):
        s = next((s for s in res.secciones if s.i_ini <= k < s.i_fin), None)
        out.append(catenaria_por_parametro(c.x1, c.y1, c.x2, c.y2, s.estado.parametro(clave))
                   if s is not None and s.estado is not None and clave in s.estado.tensiones else c)
    return out


def _H(res, k, clave):
    """Tensión horizontal del vano k en la hipótesis `clave`."""
    s = next((s for s in res.secciones if s.i_ini <= k < s.i_fin), None)
    if s is not None and s.estado is not None and clave in s.estado.tensiones:
        return float(s.estado.tensiones[clave])
    return float(res.catenarias[k].C * res.proyecto.hipotesis[res.proyecto.hipotesis_plantillado].peso_aparente(res.proyecto.conductor))


def _gravivanos(cats, x):
    n = len(cats)
    return [((cats[i].b if i < n else x[i]) - (cats[i - 1].b if i > 0 else x[i])) for i in range(n + 1)]


# =================================================================== cálculo
def resolver(payload: dict, proyecto: Proyecto):
    """Plantillado AT. Devuelve (datos, res) con res.at = tablas y geometría de torres."""
    from .motor import _terreno_por_estructuras, preparar_apoyos
    from .plantillado import calcular_plantillado

    at = proyecto.at
    nivel = str(at.nivel)
    cat = catalogo(nivel)
    apoyos, errores, defl = preparar_apoyos(payload.get("apoyos") or [])
    n = len(apoyos)
    if n < 2:
        raise ErrorCalculo("Se necesitan al menos dos estructuras.")
    torres = []
    for i, a in enumerate(apoyos):
        cod = str(a.get("torre") or "").strip().upper()
        ang = abs(defl[i]) if defl[i] is not None else 0.0
        auto = not cod or cod == "AUTO"
        if not auto and cod not in cat:
            errores.append(f"Estructura {a.get('nombre')}: la torre «{cod}» no existe en el catálogo {nivel} kV.")
            auto = True
        if auto:
            cod = torre_auto(nivel, at.serie, ang, i in (0, n - 1), str(a.get("tipo") or "").upper() == "R",
                             int(at.variante_defecto or 3))
        t = cat[cod]
        pata = _f(a.get("pata")) or 0.0
        pata = min(max(pata, 0.0), 9.0) if t["patas"] else 0.0
        a["altura"] = round(fase_baja(t) + pata, 3)
        a["tipo"] = "R" if t["funcion"] in ("R", "T") or i in (0, n - 1) else "S"
        torres.append({"codigo": cod, "auto": auto, "pata": pata, "t": t, "angulo": ang})

    terreno = _terreno_por_estructuras(payload.get("terreno"), apoyos)
    p = copy.deepcopy(proyecto)
    p.circuitos = []
    p.modo_flecha = "cambio_estado"
    crit = p.criterios
    crit.tension_kv = float(nivel)
    crit.long_cadena_aisladores_m = float(_CAT["niveles"][nivel]["cadena_suspension_m"])
    crit.n_fases = max(len(t["t"]["fases"]) for t in torres)
    crit.vano_max_alerta_m = max(float(crit.vano_max_alerta_m or 0), 900.0)   # en AT los vanos de 300-500 m son normales
    crit.vano_min_alerta_m = max(float(crit.vano_min_alerta_m or 0), 50.0)
    ys = [_f(a.get("y")) for a in apoyos if _f(a.get("y")) is not None]
    altitud = _f(at.altitud_m) if _f(at.altitud_m) is not None else (float(np.mean(ys)) if ys else None)
    crit.distancia_minima_terreno_m, det_dist = distancia_retie(at, altitud)

    datos = construir_datos(apoyos, terreno, None, crit, payload.get("origen", "web"))
    datos.errores = errores + datos.errores
    datos.deflexiones = defl
    datos.estructuras = None
    datos.geo = [(a.get("lat"), a.get("lon")) for a in apoyos] if any(a.get("lat") is not None for a in apoyos) else None
    res = calcular_plantillado(datos, p)
    x = datos.apoyos["x"].to_numpy()
    nombres = list(datos.apoyos["nombre"])
    hip = p.hipotesis
    kp, kf = p.hipotesis_plantillado, p.hipotesis_arrancamiento
    kv = p.criterios.hipotesis_estructuras if p.criterios.hipotesis_estructuras in hip else "TMAX"
    if kv not in hip:
        kv = next((k for k, h in hip.items() if h.viento_kmh), kp)

    # ------------------------------------------------ todos los niveles de fases y cable de guarda
    # cada nivel de fases (inferior, medio(s), superior) se plantilla con las alturas que da cada torre
    m = max(len(niveles_fases(T["t"])) for T in torres)
    res_fases = [res]
    for j in range(1, m):
        res_fases.append(calcular_plantillado(_datos_con_alturas(datos, alturas_nivel(torres, j, m)), p))
    res_sup = res_fases[-1]
    alt_g = [altura_guarda(T["t"]) + T["pata"] for T in torres]
    pg = copy.deepcopy(p)
    pg.conductor = copy.deepcopy(at.guarda)
    pg.criterios.n_fases = max(len(T["t"]["guardas"]) for T in torres) or 1
    pg.criterios.long_cadena_aisladores_m = 0.0
    if "EDS" in hip and all(s.estado is not None for s in res.secciones):
        largo = [sum(s.vanos) for s in res.secciones]
        c_eds = sum(s.estado.parametro("EDS") * L for s, L in zip(res.secciones, largo)) / max(sum(largo), 1e-9)
        h_g = c_eds / max(float(at.guarda_factor_flecha or 0.9), 0.3) * pg.conductor.peso_kgf_m
        pg.hipotesis["EDS"].limite_fraccion_rotura = round(min(max(h_g / pg.conductor.carga_rotura_kgf, 0.03), 0.25), 4)
    dg = _datos_con_alturas(datos, alt_g)
    res_g = calcular_plantillado(dg, pg)

    # separación guarda – fase superior en el vano (ambos a EDS, sin viento)
    clave_sep = "EDS" if "EDS" in hip else kp
    cs, cg = _catenarias(res_sup, clave_sep), _catenarias(res_g, clave_sep)
    sep_filas = []
    adv = res.advertencias
    for k, (a_, b_) in enumerate(zip(cs, cg)):
        xs = np.linspace(a_.x1, a_.x2, 120)
        dd = b_.y(xs) - a_.y(xs)
        j = int(np.argmin(dd))
        s_ap = min(b_.y1 - a_.y1, b_.y2 - a_.y2)
        ok = dd[j] >= 0.75 * s_ap - 1e-6
        sep_filas.append({"Vano": k + 1, "Apoyo inicial": nombres[k], "Apoyo final": nombres[k + 1],
                          "Flecha guarda FMAX (m)": round(res_g.catenarias[k].flecha, 3),
                          "Flecha conductor FMAX (m)": round(res.catenarias[k].flecha, 3),
                          "Separación guarda–fase en apoyos (m)": round(float(s_ap), 3),
                          "Separación mínima en el vano (m)": round(float(dd[j]), 3),
                          "Cumple": "Sí" if ok else "NO"})
        if not ok:
            adv.append(f"Vano {k + 1} ({nombres[k]}→{nombres[k + 1]}): el cable de guarda se acerca a la fase superior "
                       f"({dd[j]:.2f} m en el vano frente a {s_ap:.2f} m en las torres). Aumente la tensión del guarda "
                       "(baje el factor de flecha) o revise la geometría.")
    tabla_guarda = res_g.vanos[["Vano", "Apoyo inicial", "Apoyo final", "Sección", "Vano a (m)", "Parámetro C (m)",
                                "Flecha máx. (m)"] + [c for c in ("T máx. apoyos TMAX (kgf)", "% rotura TMAX", "Gobierna")
                                                      if c in res_g.vanos.columns]].copy()
    sep_df = pd.DataFrame(sep_filas)
    tabla_guarda = tabla_guarda.merge(sep_df.drop(columns=["Apoyo inicial", "Apoyo final"]), on="Vano")

    # ------------------------------------------------------------- torres
    q = hip[kv].presion_viento_kgf_m2() if kv in hip else 0.0
    cond, gd = p.conductor, pg.conductor
    c_viento = _catenarias(res, kv)
    g_fmin = _gravivanos(res.catenarias_frias, x)
    g_fmax = _gravivanos(res.catenarias, x)
    g_vto = _gravivanos(c_viento, x)
    gg_vto = _gravivanos(_catenarias(res_g, kv), x)
    a = np.diff(x)
    filas_t, filas_c, propias = [], [], []
    n_mal = 0
    for i, T in enumerate(torres):
        t = T["t"]
        fam = t["familia"]
        lim = limites(at, fam)
        eolo = ((a[i - 1] if i > 0 else 0) + (a[i] if i < n - 1 else 0)) / 2
        gmin, gmax = min(g_fmin[i], g_fmax[i], g_vto[i]), max(g_fmin[i], g_fmax[i], g_vto[i])
        alfa = math.radians(T["angulo"])
        H1 = _H(res, i - 1, kv) if i > 0 else 0.0
        H2 = _H(res, i, kv) if i < n - 1 else 0.0
        Hg1 = _H(res_g, i - 1, kv) if i > 0 else 0.0
        Hg2 = _H(res_g, i, kv) if i < n - 1 else 0.0
        susp = t["funcion"] == "S" and 0 < i < n - 1
        cad = at.peso_cadena_susp_kgf if susp else 2 * at.peso_cadena_ret_kgf
        # cargas por fase y por guarda (hipótesis normal con viento máximo)
        Tf = q * cond.diametro_m * eolo + (H1 + H2) * math.sin(alfa / 2)
        Vf = cond.peso_kgf_m * g_vto[i] + cad
        Lf = abs(H1 - H2) * math.cos(alfa / 2)
        Tg = q * gd.diametro_m * eolo + (Hg1 + Hg2) * math.sin(alfa / 2)
        Vg = gd.peso_kgf_m * gg_vto[i] + 10.0
        Lg = abs(Hg1 - Hg2) * math.cos(alfa / 2)
        fr = at.factor_rotura_susp if susp else at.factor_rotura_ret
        Lf_rot, Lg_rot = fr * max(H1, H2), fr * max(Hg1, Hg2)
        osc = math.degrees(math.atan2(Tf, max(cond.peso_kgf_m * g_vto[i] + at.peso_cadena_susp_kgf / 2, 1e-6))) if susp else None
        motivos = []
        if T["angulo"] > lim["ang_max"] + 1e-6:
            sig = next((f for f in (SERIES.get(at.serie) or []) if limites(at, f)["ang_max"] >= T["angulo"]), None)
            motivos.append(f"ángulo {T['angulo']:.1f}° > {lim['ang_max']:g}°" + (f" (use familia {sig})" if sig and sig != fam else ""))
        if eolo > lim["eolo_max"]:
            motivos.append(f"vano viento {eolo:.0f} m > {lim['eolo_max']:.0f} m")
        if gmax > lim["grav_max"]:
            motivos.append(f"vano peso {gmax:.0f} m > {lim['grav_max']:.0f} m")
        if gmin < lim["grav_min"]:
            motivos.append(f"vano peso {gmin:.0f} m < {lim['grav_min']:.0f} m" + (" (arrancamiento)" if gmin < 0 and susp else ""))
        if osc is not None and osc > at.oscilacion_max_grados:
            motivos.append(f"oscilación de la cadena {osc:.0f}° > {at.oscilacion_max_grados:.0f}°")
        if motivos:
            n_mal += 1
            adv.append(f"Torre {nombres[i]} ({T['codigo']}): " + "; ".join(motivos) + ".")
        filas_t.append({
            "Estructura": nombres[i], "Torre": T["codigo"], "Familia": fam, "Asignación": "automática" if T["auto"] else "manual",
            "Función": "Terminal" if i in (0, n - 1) else FUNCION[t["funcion"]], "Circuitos": t["circuitos"],
            "Pata (m)": T["pata"], "Altura total (m)": round(t["H"] + T["pata"], 2),
            "Fase baja (m)": round(fase_baja(t) + T["pata"], 2),
            "Alturas de fases (m)": " · ".join(f"{h + T['pata']:.2f}" for h in niveles_fases(t)),
            "Fase alta (m)": round(fase_alta(t) + T["pata"], 2), "Guarda (m)": round(altura_guarda(t) + T["pata"], 2),
            "Guarda sobre fase alta (m)": round(altura_guarda(t) - fase_alta(t), 2),
            "Deflexión (°)": round(T["angulo"], 2), "Ángulo máx. (°)": lim["ang_max"],
            "Vano viento (m)": round(eolo, 1), "Vano viento máx. (m)": lim["eolo_max"],
            "Vano peso mín. (m)": round(gmin, 1), "Vano peso máx. (m)": round(gmax, 1),
            "Límites vano peso (m)": f"{lim['grav_min']:.0f} a {lim['grav_max']:.0f}",
            "Oscilación cadena (°)": round(osc, 1) if osc is not None else None,
            "Estado": "Cumple" if not motivos else "NO cumple", "Observaciones": "; ".join(motivos),
        })
        nfa, nga = len(t["fases"]), len(t["guardas"])
        propias.append({"T": round(Tf * nfa + Tg * nga, 1), "V": round(Vf * nfa + Vg * nga, 1),
                        "L": round(Lf * nfa + Lg * nga, 1), "torre": T["codigo"], "funcion": t["funcion"]})
        ext = apoyos[i].get("cargas_externas") or []
        eT = sum(float(e.get("T") or 0) for e in ext)
        eV = sum(float(e.get("V") or 0) for e in ext)
        eL = sum(float(e.get("L") or 0) for e in ext)
        if ext:
            nom_ext = ", ".join(str(e.get("nombre") or "otro tramo") for e in ext)
            if i not in (0, n - 1) and t["funcion"] == "S":
                adv.append(f"Torre {nombres[i]} ({T['codigo']}): de ella sale otro tramo de la red ({nom_ext}); una torre "
                           "de suspensión no admite ese tiro. Use una torre de retención o terminal.")
            filas_t[-1]["Observaciones"] = "; ".join(x for x in (filas_t[-1]["Observaciones"], f"comparte la torre con {nom_ext}") if x)
        filas_c.append({
            "Estructura": nombres[i], "Torre": T["codigo"],
            f"Fase T {kv} (kgf)": round(Tf, 1), "Fase V (kgf)": round(Vf, 1), "Fase L normal (kgf)": round(Lf, 1),
            "Fase L rotura (kgf)": round(Lf_rot, 1),
            f"Guarda T {kv} (kgf)": round(Tg, 1), "Guarda V (kgf)": round(Vg, 1), "Guarda L normal (kgf)": round(Lg, 1),
            "Guarda L rotura (kgf)": round(Lg_rot, 1),
            "Fases": len(t["fases"]), "Guardas": len(t["guardas"]),
            **({"Otros tramos": nom_ext, f"Otros tramos T {kv} (kgf)": round(eT, 1), "Otros tramos V (kgf)": round(eV, 1),
                "Otros tramos L (kgf)": round(eL, 1)} if ext else {}),
            f"Total transversal {kv} (kgf)": round(Tf * nfa + Tg * nga + eT, 1),
            "Total vertical (kgf)": round(Vf * nfa + Vg * nga + eV, 1),
            "Total longitudinal normal (kgf)": round(Lf * nfa + Lg * nga + eL, 1),
        })
    df_t, df_c = pd.DataFrame(filas_t), pd.DataFrame(filas_c)

    long_g = float(sum(c.longitud for c in res_g.catenarias))
    ng = pg.criterios.n_fases
    res.resumen = {
        "Tipo de línea": f"Alta tensión {nivel} kV",
        **res.resumen,
        "Cable de guarda": gd.nombre,
        f"Cable de guarda total ({ng}) + {100 * crit.desperdicio_conductor:.0f}% (m)": round(long_g * ng * (1 + crit.desperdicio_conductor), 1),
        "Distancia mínima al terreno aplicada (m)": crit.distancia_minima_terreno_m,
        "Torres que no cumplen": n_mal,
        "Vanos con guarda cerca de la fase": int((sep_df["Cumple"] == "NO").sum()) if len(sep_df) else 0,
    }
    adv.insert(0, f"Distancia al terreno: {det_dist} = {crit.distancia_minima_terreno_m:.2f} m.")
    res.at = {"nivel": nivel, "torres": torres, "tabla_torres": df_t, "cargas": df_c, "guarda": tabla_guarda,
              "res_guarda": res_g, "res_sup": res_sup, "res_fases": res_fases, "hip_cargas": kv,
              "propias": propias}
    res.proyecto = p
    return datos, res


def geometria_perfil(res, n: int = 48) -> dict:
    """Datos para dibujar torres y cable de guarda en el perfil."""
    at = res.at
    ap = res.apoyos
    torres = []
    for (_, r), T in zip(ap.iterrows(), at["torres"]):
        t = T["t"]
        base = float(r["Cota Y (m)"]) if res.datos.y_es_terreno else float(r["Cota amarre (m)"]) - fase_baja(t) - T["pata"]
        torres.append({"x": float(r["X (m)"]), "base": round(base, 3), "codigo": T["codigo"], "funcion": t["funcion"],
                       "H": round(t["H"] + T["pata"], 2), "pata": T["pata"],
                       "fases": sorted({round(h + T["pata"], 2) for _, h in t["fases"]}),
                       "guarda": round(altura_guarda(t) + T["pata"], 2)})
    guarda = []
    for c in at["res_guarda"].catenarias:
        xs, ys = c.muestrear(n)
        guarda.append({"x": [round(float(v), 3) for v in xs], "y": [round(float(v), 3) for v in ys]})
    # niveles de fases por encima del inferior (el inferior es el conductor principal del perfil)
    fases = [[{"x": [round(float(v), 3) for v in xs], "y": [round(float(v), 3) for v in ys]}
              for xs, ys in (c.muestrear(n) for c in r.catenarias)]
             for r in at.get("res_fases", [res])[1:]]
    return {"nivel": at["nivel"], "torres": torres, "guarda": guarda, "fases": fases}


def optimizar_alturas(payload: dict, max_iter: int = 80) -> dict:
    """Sube torres (pata y luego cuerpo) donde no se cumple la distancia al terreno.

    Codicioso: en cada vuelta, por cada vano que no cumple sube un paso la torre más cercana al punto
    de menor distancia que todavía pueda crecer. Devuelve las torres y patas resultantes.
    """
    proyecto = Proyecto.desde_dict(payload.get("proyecto"))
    nivel = str(proyecto.at.nivel)
    cat = catalogo(nivel)
    apoyos = [dict(a) for a in payload.get("apoyos") or []]
    # opciones de altura por familia (de menor a mayor altura de fase baja)
    def opciones(cod):
        t = cat[cod]
        mismas = [k for k, v in cat.items() if v["familia"] == t["familia"]]
        ops = sorted({(round(fase_baja(cat[k]) + p, 3), k, p) for k in mismas for p in (PATAS if cat[k]["patas"] else [0.0])})
        return ops
    cambios = 0
    for it in range(max_iter):
        datos, res = resolver({**payload, "apoyos": apoyos}, proyecto)
        malos = res.vanos[res.vanos.get("Cumple distancia", pd.Series(dtype=object)) == "NO"]
        if malos.empty:
            break
        x = datos.apoyos["x"].to_numpy()
        movido = set()
        for _, f in malos.iterrows():
            i = int(f["Vano"]) - 1
            xm = float(f["X dist. mín."])
            orden = sorted((i, i + 1), key=lambda k: abs(x[k] - xm))
            for k in orden:
                if k in movido:
                    break
                T = res.at["torres"][k]
                ops = opciones(T["codigo"])
                actual = round(fase_baja(T["t"]) + T["pata"], 3)
                sig = next((o for o in ops if o[0] > actual + 1e-6), None)
                if sig is None:
                    continue
                apoyos[k]["torre"], apoyos[k]["pata"] = sig[1], sig[2]
                movido.add(k)
                cambios += 1
                break
        if not movido:
            break
    datos, res = resolver({**payload, "apoyos": apoyos}, proyecto)
    pend = int((res.vanos.get("Cumple distancia", pd.Series(dtype=object)) == "NO").sum())
    return {"ok": True, "apoyos": [{"torre": T["codigo"], "pata": T["pata"]} for T in res.at["torres"]],
            "cambios": cambios, "pendientes": pend}


def info() -> dict:
    """Catálogo y valores por defecto para la interfaz."""
    out = {}
    for nivel, cat in _CAT["torres"].items():
        out[nivel] = {
            **_CAT["niveles"][nivel],
            "torres": [{"codigo": k, "familia": t["familia"], "variante": t["variante"], "funcion": t["funcion"],
                        "descripcion": t["descripcion"], "circuitos": t["circuitos"], "ang_max": t["ang_max"],
                        "H": t["H"], "fase_baja": fase_baja(t), "fase_alta": fase_alta(t), "guarda": altura_guarda(t),
                        "n_fases": len(t["fases"]), "n_guardas": len(t["guardas"]), "patas": t["patas"],
                        "estado": t["estado"], "fases": t["fases"], "guardas": t["guardas"]}
                       for k, t in sorted(cat.items(), key=lambda kv: (kv[1]["familia"], kv[1]["variante"] or 0))],
            "limites": LIMITES_SUPUESTOS[nivel],
            "defectos": DEFECTOS_NIVEL[nivel],
        }
    return {"niveles": out, "series": SERIES, "patas": PATAS,
            "distancias": {k: {"descripcion": d, "valores": v} for k, (d, v) in DIST_RETIE.items()},
            "guardas": {k: c.__dict__ for k, c in BIBLIOTECA_GUARDAS.items()},
            "conductores_at": [k for k in BIBLIOTECA_CONDUCTORES if any(s in k for s in ("IBIS", "HAWK", "GROSBEAK", "DRAKE", "RAIL", "BLUEJAY", "PARTRIDGE", "LINNET"))]}

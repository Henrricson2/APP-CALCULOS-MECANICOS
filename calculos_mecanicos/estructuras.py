"""
Verificación mecánica de las estructuras: poste (altura, carga de rotura, peso) y templetes.

Para cada estructura, con la hipótesis de cargas de diseño (por defecto TMAX: 0 °C + viento máximo):

  Cargas horizontales a la altura de amarre (n fases):
    - Tiro por cambio de dirección o desequilibrio: resultante vectorial de las tensiones
      horizontales H a cada lado,  R = n·√(H1² + H2² − 2·H1·H2·cos α)   (α = deflexión).
      En un terminal R = n·H. En alineación con igual H, R = 0.
    - Viento sobre conductores:  Fv = n·q·d·eolovano      (q = 0.0042·V², EH-RAA-004).
      Se suma a R (caso conservador: viento en la dirección de la resultante); en terminal
      se combina en cuadratura (viento ⟂ a la línea).
    - Viento sobre el poste: Fp = q·D_medio·h_libre, aplicado a h_libre/2.

  Poste:  empotramiento e = a·L + b (por defecto 0.10·L + 0.60 m),  h_libre = L − e.
    Carga equivalente en el punto de prueba (a 0.20 m de la cima, como la carga de rotura
    nominal):  F_eq = (F·h_amarre + Fp·h_libre/2) / (h_libre − 0.20).
    Carga de trabajo = carga de rotura / FS_poste.  Utilización = F_eq / carga de trabajo.

  Templetes (opcionales, solo donde se registren): se suponen orientados contra la
    resultante.  Con altura de amarre ht y distancia al anclaje d:  sen θ = d/√(d²+ht²).
    Fuerza horizontal que toman: Ht = (F·h_amarre + Fp·h_libre/2)/ht.
    Tensión por templete: T = Ht/(k·sen θ) (k templetes);  compresión adicional al poste
    V = Ht/tan θ.  Verificación: T ≤ rotura del cable / FS_templete.

  Carga vertical (cimentación): peso del poste + n·w·gravivano(+) + herrajes + V templetes.

  Varios circuitos en la misma estructura: cada circuito aporta su tiro R y su viento Fv,
    calculados con SU conductor, SU tensión H y SU número de fases, aplicados a SU altura de
    amarre; el momento en la base es la suma  M = Σ F_c·h_c + Fp·h_libre/2  (F_eq = M/(h_libre−0.20)).
    En el extremo del tramo de un circuito la estructura es terminal para ese circuito.
    La carga vertical suma el peso de conductores y los herrajes de cada circuito.

Los factores de seguridad, el empotramiento y los catálogos son parámetros editables:
verifíquelos contra RETIE y la norma del operador de red (EH-RAA-004) antes de emitir planos.
"""
from __future__ import annotations

import math

import pandas as pd

# Catálogo referencial de postes de concreto (longitud m, carga de rotura kgf, peso aprox. kg).
# Los pesos varían por fabricante: confírmelos con la ficha técnica.
CATALOGO_POSTES = [
    {"nombre": "8 m · 510 kgf", "altura": 8, "rotura": 510, "peso": 500},
    {"nombre": "9 m · 510 kgf", "altura": 9, "rotura": 510, "peso": 580},
    {"nombre": "10 m · 510 kgf", "altura": 10, "rotura": 510, "peso": 680},
    {"nombre": "10 m · 750 kgf", "altura": 10, "rotura": 750, "peso": 800},
    {"nombre": "11 m · 510 kgf", "altura": 11, "rotura": 510, "peso": 780},
    {"nombre": "12 m · 510 kgf", "altura": 12, "rotura": 510, "peso": 900},
    {"nombre": "12 m · 750 kgf", "altura": 12, "rotura": 750, "peso": 1050},
    {"nombre": "12 m · 1050 kgf", "altura": 12, "rotura": 1050, "peso": 1250},
    {"nombre": "12 m · 1350 kgf", "altura": 12, "rotura": 1350, "peso": 1450},
    {"nombre": "14 m · 750 kgf", "altura": 14, "rotura": 750, "peso": 1350},
    {"nombre": "14 m · 1050 kgf", "altura": 14, "rotura": 1050, "peso": 1550},
    {"nombre": "14 m · 1350 kgf", "altura": 14, "rotura": 1350, "peso": 1750},
    {"nombre": "16 m · 1050 kgf", "altura": 16, "rotura": 1050, "peso": 1900},
]

# Cable de acero galvanizado para templetes (ASTM A475), carga de rotura mínima en kgf.
CABLES_TEMPLETE = [
    {"nombre": '1/4" Siemens-Martin', "rotura": 1429},
    {"nombre": '1/4" alta resistencia (HS)', "rotura": 2155},
    {"nombre": '1/4" extra alta resistencia (EHS)', "rotura": 3016},
    {"nombre": '5/16" Siemens-Martin', "rotura": 2427},
    {"nombre": '5/16" alta resistencia (HS)', "rotura": 3629},
    {"nombre": '5/16" extra alta resistencia (EHS)', "rotura": 5080},
    {"nombre": '3/8" Siemens-Martin', "rotura": 3152},
    {"nombre": '3/8" alta resistencia (HS)', "rotura": 4899},
    {"nombre": '3/8" extra alta resistencia (EHS)', "rotura": 6985},
    {"nombre": '1/2" alta resistencia (HS)', "rotura": 8528},
    {"nombre": '1/2" extra alta resistencia (EHS)', "rotura": 12202},
]


def _f(v):
    if v in (None, ""):
        return None
    try:
        x = float(str(v).replace(",", "."))
    except ValueError:
        return None
    return None if math.isnan(x) else x


def peso_catalogo(altura, rotura):
    """Peso referencial de catálogo para (altura, rotura) o None."""
    for p in CATALOGO_POSTES:
        if altura is not None and rotura is not None and abs(p["altura"] - altura) < 0.01 \
                and abs(p["rotura"] - rotura) < 0.5:
            return p["peso"]
    return None


def empotramiento(L: float, crit) -> float:
    return crit.empotramiento_coef * L + crit.empotramiento_base_m


def altura_amarre_desde_poste(L: float, crit, bajo_cima: float | None = None) -> float:
    """Altura del conductor más bajo sobre el terreno a partir de la longitud del poste.

    `bajo_cima`: distancia de la cima al conductor según la estructura EH asignada al poste;
    si no hay, se usa `crit.amarre_bajo_cima_m`."""
    return L - empotramiento(L, crit) - (crit.amarre_bajo_cima_m if bajo_cima is None else bajo_cima)


def cotas_tope_postes(res) -> list[float | None]:
    """Cota del extremo superior de cada poste para DIBUJARLO en el perfil.

    Es la mayor entre la cima del poste (terreno + altura libre, si se conoce la altura del poste),
    el amarre del circuito principal, el de cada circuito adicional y el del cable de guarda. Así el
    poste llega hasta su cima y ningún conductor queda «flotando» por encima de él.
    None si la cota Y no es terreno (Y = amarre: no hay poste que dibujar)."""
    datos, crit = res.datos, res.proyecto.criterios
    ap = datos.apoyos
    if not datos.y_es_terreno:
        return [None] * len(ap)
    ests = getattr(datos, "estructuras", None) or []
    tops = []
    for i in range(len(ap)):
        e = (ests[i] if i < len(ests) else None) or {}
        L = _f(e.get("poste_altura"))
        cand = [float(ap["y"][i]) + float(ap["altura"][i])]
        if L:
            cand.append(float(ap["y"][i]) + L - empotramiento(L, crit))
        tops.append(max(cand))
    for c in getattr(res, "circuitos", None) or []:
        ya = list(c.res.apoyos["Cota amarre (m)"])
        for k, v in enumerate(ya):
            if 0 <= c.i0 + k < len(tops):
                tops[c.i0 + k] = max(tops[c.i0 + k], float(v))
    gd = getattr(res, "guarda", None)
    if gd and gd.get("alturas"):
        for i, hg in enumerate(gd["alturas"]):
            if i < len(tops) and hg is not None:
                tops[i] = max(tops[i], float(ap["y"][i]) + float(hg))
    return tops


def _contexto(res, estructuras):
    """Hipótesis de cargas, presión de viento y «aportes» (un aporte por circuito) de la línea."""
    p, crit, cond = res.proyecto, res.proyecto.criterios, res.proyecto.conductor
    ap = res.datos.apoyos
    n_ap = len(ap)
    if not estructuras or len(estructuras) != n_ap:
        estructuras = [{} for _ in range(n_ap)]
    hk = crit.hipotesis_estructuras if crit.hipotesis_estructuras in p.hipotesis else \
        next((k for k, h in p.hipotesis.items() if h.viento_kmh), p.hipotesis_plantillado)
    hip = p.hipotesis[hk]
    q = hip.presion_viento_kgf_m2()

    # Un «aporte» por circuito: el principal recorre toda la línea; los adicionales, su tramo.
    def aporte(nombre, r, cond, nf, i0, alturas, herrajes):
        seccion = {}
        for s_ in r.secciones:
            for k in range(s_.i_ini, s_.i_fin):
                seccion[k] = s_
        n_loc = len(r.catenarias)

        def H(k):  # tensión horizontal del vano local k en la hipótesis de cargas
            s_ = seccion.get(k)
            if s_ is not None and s_.estado is not None and hk in s_.estado.tensiones:
                return float(s_.estado.tensiones[hk])
            return float(r.catenarias[k].C * p.hipotesis[p.hipotesis_plantillado].peso_aparente(cond))
        return {"nombre": nombre, "r": r, "cond": cond, "nf": nf, "i0": i0, "i1": i0 + n_loc,
                "alturas": alturas, "herrajes": herrajes, "H": H, "n": n_loc}

    alt_ppal = []
    for i in range(n_ap):  # sin altura de amarre (Y = amarre) se toma la del poste
        h0, L0 = float(ap["altura"][i]), _f((estructuras[i] or {}).get("poste_altura"))
        alt_ppal.append(h0 if h0 > 0 or not L0 else altura_amarre_desde_poste(L0, crit))
    aportes = [aporte(crit.nombre_circuito_principal or "Circuito 1", res, cond, crit.n_fases, 0, alt_ppal,
                      crit.peso_herrajes_kgf)]
    aportes[0]["dh"] = [desnivel_doble_terminal(e) for e in estructuras]   # retención con dos terminales
    for c in getattr(res, "circuitos", None) or []:
        aportes.append(aporte(c.nombre, c.res, c.circuito.conductor, int(c.circuito.n_fases), c.i0,
                              c.alturas, float(c.circuito.peso_herrajes_kgf or 0)))
    gd = getattr(res, "guarda", None)
    if gd:   # cable de guarda (media tensión): se suma como un aporte más, a su altura
        alt_g = [hg - float(ap["altura"][i]) + alt_ppal[i] for i, hg in enumerate(gd["alturas"])]
        aportes.append(aporte("Cable de guarda", gd["res"], gd["res"].proyecto.conductor, int(gd["n"]), 0, alt_g, gd["herrajes"]))
    dobles = [bool((e or {}).get("estructura2")) for e in estructuras]
    return {"hk": hk, "q": q, "aportes": aportes, "n_ap": n_ap, "dobles": dobles}


def n_postes(e: dict | None) -> int:
    """Postes de la estructura: 1 (sencilla), 2 (en H) o 3 (triple), según la lámina EH."""
    try:
        return max(int(float((e or {}).get("n_postes") or 1)), 1)
    except (TypeError, ValueError):
        return 1


def desnivel_doble_terminal(e: dict | None) -> float:
    """Retención armada con DOS estructuras terminales (una por cada lado): diferencia de altura entre el
    amarre del lado de salida y el de llegada (bajo_cima de la 1.ª − bajo_cima de la 2.ª), en m."""
    e = e or {}
    if not e.get("estructura2"):
        return 0.0
    b1, b2 = _f(e.get("bajo_cima_m")), _f(e.get("bajo_cima2_m"))
    return 0.0 if b1 is None or b2 is None else b1 - b2


def _cargas_en(ctx, i, alfa, nombre_apoyo):
    """Cargas que ponen los conductores propios de la línea en la estructura i (todos sus circuitos)."""
    hk, q = ctx["hk"], ctx["q"]
    R_tot = Fv_tot = MF = V_cond = herr = 0.0
    presentes, cargas = [], []
    for A in ctx["aportes"]:
        if not (A["i0"] <= i <= A["i1"]):
            continue
        k = i - A["i0"]
        H1 = A["H"](k - 1) if k > 0 else 0.0
        H2 = A["H"](k) if k < A["n"] else 0.0
        terminal = k == 0 or k == A["n"]
        nf_c = A["nf"]
        R = nf_c * math.sqrt(max(H1 ** 2 + H2 ** 2 - 2 * H1 * H2 * math.cos(math.radians(alfa)), 0.0))
        xl = A["r"].datos.apoyos["x"].to_numpy()
        eolo = ((xl[k] - xl[k - 1] if k > 0 else 0) + (xl[k + 1] - xl[k] if k < A["n"] else 0)) / 2
        Fv = nf_c * q * A["cond"].diametro_m * eolo
        F = math.hypot(R, Fv) if terminal else R + Fv
        h_c = float(A["alturas"][k])
        izq = A["r"].catenarias[k - 1] if k > 0 else None
        der = A["r"].catenarias[k] if k < A["n"] else None
        g = (der.b if der else xl[k]) - (izq.b if izq else xl[k])
        Vc = nf_c * A["cond"].peso_kgf_m * max(g, 0)
        M_c = F * h_c
        dh = A["dh"][i] if i < len(A.get("dh") or []) else 0.0
        if dh and 0 < k < A["n"]:
            # dos terminales: cada lado amarrado a su altura → momento de los tiros con su propio brazo
            h1, h2 = h_c, h_c + dh
            MR = nf_c * math.sqrt(max((H1 * h1) ** 2 + (H2 * h2) ** 2 - 2 * H1 * h1 * H2 * h2 * math.cos(math.radians(alfa)), 0.0))
            M_c = MR + Fv * (h1 + h2) / 2
        R_tot += R; Fv_tot += Fv; MF += M_c; V_cond += Vc
        herr += A["herrajes"] * (2 if A is ctx["aportes"][0] and ctx["dobles"][i] else 1)   # dos terminales: dos juegos
        presentes.append(A["nombre"])
        cargas.append({"Apoyo": nombre_apoyo, "Circuito": A["nombre"], "Conductor": A["cond"].nombre,
                       "Fases": nf_c, "Función": "Terminal" if terminal else ("Retención" if A["r"].datos.apoyos["retencion"][k] else "Suspensión"),
                       "Altura amarre (m)": round(h_c, 2), f"H izq. {hk} (kgf)": round(H1, 1),
                       f"H der. {hk} (kgf)": round(H2, 1), "Tiro (kgf)": round(R, 1),
                       "Viento conductores (kgf)": round(Fv, 1), "Fuerza horizontal (kgf)": round(F, 1),
                       "Momento en la base (kgf·m)": round(M_c, 1), "Peso conductores (kgf)": round(Vc, 1)})
    return {"R": R_tot, "Fv": Fv_tot, "M": MF, "V": V_cond, "herr": herr, "circuitos": presentes}, cargas


def cargas_propias(res, estructuras=None, deflexiones=None) -> list[dict]:
    """Por estructura: tiro, viento, momento y peso que ponen SUS conductores (para sumarlos en el
    poste compartido con otro tramo de la red, p. ej. el arranque de una derivación)."""
    n_ap = len(res.datos.apoyos)
    if not estructuras or len(estructuras) != n_ap:
        estructuras = [{} for _ in range(n_ap)]
    ctx = _contexto(res, estructuras)
    out = []
    for i in range(n_ap):
        alfa = abs(float(deflexiones[i])) if deflexiones and deflexiones[i] is not None else 0.0
        tot, _ = _cargas_en(ctx, i, alfa, res.datos.apoyos["nombre"][i])
        tot["conductor"] = res.proyecto.conductor.nombre
        tot["fases"] = int(res.proyecto.criterios.n_fases)
        out.append({k: (round(v, 2) if isinstance(v, float) else v) for k, v in tot.items()})
    return out


def verificar_estructuras(res, estructuras: list[dict], deflexiones=None):
    """Devuelve (DataFrame, advertencias, resumen) de la verificación de postes y templetes."""
    crit = res.proyecto.criterios
    ap = res.datos.apoyos
    n_ap = len(ap)
    if not estructuras or len(estructuras) != n_ap:
        estructuras = [{} for _ in range(n_ap)]
    ctx = _contexto(res, estructuras)
    hk, q = ctx["hk"], ctx["q"]
    multi = len(ctx["aportes"]) > 1 or any((e or {}).get("cargas_externas") for e in estructuras)

    filas, adv, cargas = [], [], []
    sin_poste, req, insuf = [], 0, 0
    for i in range(n_ap):
        e = estructuras[i] or {}
        L, rot, peso = _f(e.get("poste_altura")), _f(e.get("poste_rotura")), _f(e.get("poste_peso"))
        peso_est = False
        if peso is None and L is not None and rot is not None:
            peso = peso_catalogo(L, rot)
            peso_est = peso is not None
        alfa = abs(float(deflexiones[i])) if deflexiones and deflexiones[i] is not None else 0.0
        # cargas de cada circuito presente en la estructura
        tot, filas_c = _cargas_en(ctx, i, alfa, ap["nombre"][i])
        cargas += filas_c
        R_tot, Fv_tot, MF, V_cond, herr = tot["R"], tot["Fv"], tot["M"], tot["V"], tot["herr"]
        presentes = list(tot["circuitos"])
        # otros tramos de la red que comparten este poste (arranque de una derivación)
        for ex in (e.get("cargas_externas") or []):
            R_tot += float(ex.get("R") or 0); Fv_tot += float(ex.get("Fv") or 0); MF += float(ex.get("M") or 0)
            V_cond += float(ex.get("V") or 0); herr += float(ex.get("herr") or 0)
            presentes.append(str(ex.get("nombre") or "Otro tramo"))
            cargas.append({"Apoyo": ap["nombre"][i], "Circuito": str(ex.get("nombre") or "Otro tramo"),
                           "Conductor": ex.get("conductor") or "", "Fases": ex.get("fases"), "Función": "Otro tramo de la red",
                           "Tiro (kgf)": round(float(ex.get("R") or 0), 1), "Viento conductores (kgf)": round(float(ex.get("Fv") or 0), 1),
                           "Momento en la base (kgf·m)": round(float(ex.get("M") or 0), 1),
                           "Peso conductores (kgf)": round(float(ex.get("V") or 0), 1)})
        h_am = float(ap["altura"][i]) if float(ap["altura"][i]) > 0 else None
        npo = n_postes(e)
        nom_e = " + ".join(str(x) for x in (e.get("estructura"), e.get("estructura2")) if x)
        fila = {"Apoyo": ap["nombre"][i], "Tipo": "Retención" if ap["retencion"][i] else "Suspensión",
                "Estructura EH": nom_e, "Postes": npo,
                "Deflexión (°)": round(alfa, 2),
                "Poste L (m)": L, "Carga rotura (kgf)": rot,
                "Peso poste (kg)": None if peso is None else round(peso, 0),
                "Peso estimado": "catálogo" if peso_est else "",
                "Empotramiento (m)": None, "Altura libre (m)": None, "Altura amarre (m)": h_am,
                f"Tiro conductores {hk} (kgf)": round(R_tot, 1), "Viento conductores (kgf)": round(Fv_tot, 1),
                "Viento poste (kgf)": None, "Carga equivalente cima (kgf)": None,
                "Carga de trabajo (kgf)": None, "Utilización poste (%)": None,
                "Templetes": 0, "Cable templete": "", "Tensión por templete (kgf)": None,
                "Utilización templete (%)": None, "Carga vertical (kgf)": None, "Estado": ""}
        momento = None
        if L is not None and L > 0:
            emp = empotramiento(L, crit)
            hl = L - emp
            bc = _f(e.get("bajo_cima_m"))
            h_am = h_am if h_am is not None else hl - (crit.amarre_bajo_cima_m if bc is None else bc)
            Fp = q * crit.poste_diametro_medio_m * hl * npo        # viento sobre cada poste
            h_ref = max(hl - 0.20, 0.1)
            momento = MF + Fp * hl / 2
            Feq = momento / h_ref                                  # carga total de la estructura
            fila.update({"Empotramiento (m)": round(emp, 2), "Altura libre (m)": round(hl, 2),
                         "Altura amarre (m)": round(h_am, 2), "Viento poste (kgf)": round(Fp, 1),
                         "Carga equivalente cima (kgf)": round(Feq, 1)})
            if rot:
                # estructura en H (2 postes) o triple: los postes comparten la carga
                trab = npo * rot / crit.fs_poste
                fila["Carga de trabajo (kgf)"] = round(trab, 1)
                fila["Utilización poste (%)"] = round(100 * Feq / trab, 1)
        # templetes
        tps = [t for t in (e.get("templetes") or []) if (_f(t.get("cantidad")) or 0) > 0]
        V_t = 0.0
        if tps:
            k = sum(int(_f(t.get("cantidad")) or 0) for t in tps)
            t0 = tps[0]
            ht = _f(t0.get("altura_m")) or h_am or (fila["Altura libre (m)"] or 0)
            d = _f(t0.get("distancia_m")) or (0.5 * ht if ht else None)
            rot_c = min(_f(t.get("rotura_kgf")) or 0 for t in tps) or None
            fila["Templetes"] = k
            fila["Cable templete"] = ", ".join(sorted({str(t.get("cable") or "sin especificar") for t in tps}))
            if momento is None and MF:
                momento = MF
            if momento is not None and ht and d:
                sen = d / math.hypot(d, ht)
                Ht = momento / ht
                T = Ht / (k * sen)
                V_t = Ht * ht / d
                fila["Tensión por templete (kgf)"] = round(T, 1)
                if rot_c:
                    fila["Utilización templete (%)"] = round(100 * T / (rot_c / crit.fs_templete), 1)
        # carga vertical
        V = (peso or 0) * npo + V_cond + herr + V_t
        fila["Carga vertical (kgf)"] = round(V, 1) if (peso is not None or V_t) else None
        if npo > 1 and fila["Carga vertical (kgf)"] is not None:
            fila["Carga vertical por poste (kgf)"] = round(V / npo, 1)
        # estado
        up, ut = fila["Utilización poste (%)"], fila["Utilización templete (%)"]
        if tps:
            if ut is None:
                estado = "Templete sin datos completos"
            elif ut > 100:
                estado = "TEMPLETE INSUFICIENTE"; insuf += 1
                adv.append(f"Estructura {fila['Apoyo']}: templete al {ut:.0f} % de su carga de trabajo "
                           f"({fila['Tensión por templete (kgf)']:.0f} kgf por templete). Use cable de mayor "
                           "resistencia, más templetes o mayor distancia al anclaje.")
            else:
                estado = "OK con templete"
        elif up is None:
            estado = "Sin datos de poste"
            sin_poste.append(str(fila["Apoyo"]))
        elif up > 100:
            estado = "REQUIERE TEMPLETE"; req += 1
            adv.append(f"Estructura {fila['Apoyo']}: {'los ' + str(npo) + ' postes trabajan' if npo > 1 else 'el poste trabaja'} al {up:.0f} % "
                       f"({fila['Carga equivalente cima (kgf)']:.0f} kgf vs {fila['Carga de trabajo (kgf)']:.0f} kgf "
                       f"de trabajo). Agregue templete o use un poste de mayor carga de rotura.")
        else:
            estado = "OK"
        fila["Estado"] = estado
        if multi:
            fila["Circuitos"] = ", ".join(presentes)
            fila["Momento conductores (kgf·m)"] = round(MF, 1)
        filas.append(fila)
    if sin_poste and len(sin_poste) < n_ap:
        adv.append(f"{len(sin_poste)} estructura(s) sin poste o sin carga de rotura: no se verificó su "
                   f"flexión ({', '.join(sin_poste[:8])}{'…' if len(sin_poste) > 8 else ''}).")
    resumen = {"Postes que requieren templete": req, "Templetes insuficientes": insuf,
               "Postes (unidades)": int(sum(n_postes(e) for e in estructuras if _f((e or {}).get("poste_altura"))))}
    df = pd.DataFrame(filas)
    if "Estructura EH" in df.columns and not df["Estructura EH"].astype(bool).any():
        df = df.drop(columns=["Estructura EH"])
    if "Postes" in df.columns and (df["Postes"] == 1).all():
        df = df.drop(columns=["Postes"])
    primero = ["Apoyo", "Tipo"] + (["Estructura EH"] if "Estructura EH" in df.columns else []) + ["Estado"] + (["Circuitos"] if multi else []) + (["Postes"] if "Postes" in df.columns else []) + ["Poste L (m)", "Carga rotura (kgf)", "Utilización poste (%)", "Templetes",
               "Cable templete", "Tensión por templete (kgf)", "Utilización templete (%)", "Carga vertical (kgf)",
               "Peso poste (kg)", "Peso estimado", "Altura amarre (m)"]
    df = df[primero + [c for c in df.columns if c not in primero]]
    res.cargas_circuitos = pd.DataFrame(cargas) if multi else None
    return df, adv, resumen

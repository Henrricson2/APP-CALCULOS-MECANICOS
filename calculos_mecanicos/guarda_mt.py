"""
Cable de guarda en media tensión (opcional, Parámetros → Cable de guarda).

  * Altura en cada poste: la da la ESTRUCTURA EH elegida (bayoneta o punta de poste de la lámina):
        h_guarda = amarre del conductor + (bajo_cima de la estructura) + (guarda sobre la cima)
    En estructuras sin cable de guarda en la norma (o sin estructura) se supone una bayoneta de
    `sobre_cima_m` sobre la cima y se avisa.
  * Tendido: su flecha a EDS ≈ factor × flecha del conductor (el límite EDS del guarda se ajusta).
  * Separación: en cada vano, la distancia vertical mínima guarda–fase más alta (ambos a EDS, sin
    viento) debe ser al menos el 75 % de la que tienen en los postes.
  * Sus cargas (tiro, viento, peso) se suman en la verificación de postes y templetes.
"""
from __future__ import annotations

import copy

import numpy as np
import pandas as pd

from .estructuras import _f


def alturas(datos, proyecto) -> tuple[list[float], list[float], list[str]]:
    """(altura del guarda, altura de la fase más alta, estructuras sin guarda en la norma) por poste."""
    g = proyecto.guarda
    crit = proyecto.criterios
    ests = datos.estructuras or [None] * len(datos.apoyos)
    hg, hs, sin = [], [], []
    for i, nombre in enumerate(datos.apoyos["nombre"]):
        e = ests[i] or {}
        am = float(datos.apoyos["altura"][i])
        bajo = _f(e.get("bajo_cima_m"))
        bajo = float(crit.amarre_bajo_cima_m) if bajo is None else bajo
        gc = _f(e.get("guarda_cima_m"))          # + sobre la cima (bayoneta) / − bajo la cima
        if gc is None:
            gc = float(g.sobre_cima_m)
            sin.append(str(nombre))
        alta = _f(e.get("fase_alta_cima_m"))     # fase más alta bajo la cima (de la lámina)
        alta = bajo if alta is None else alta
        hg.append(am + bajo + gc)
        hs.append(am + bajo - alta)
    return hg, hs, sin


def calcular(datos, res, proyecto) -> dict | None:
    from .alta_tension import _catenarias, _datos_con_alturas
    from .plantillado import calcular_plantillado
    g = proyecto.guarda
    hg, hs, sin = alturas(datos, proyecto)
    adv = res.advertencias
    malos = [str(datos.apoyos["nombre"][i]) for i in range(len(hg)) if hg[i] <= hs[i] + 0.3]
    if malos:
        adv.append(f"Cable de guarda: en {', '.join(malos[:6])} queda a menos de 0,30 m sobre la fase más alta. "
                   "Revise la estructura o la altura de la bayoneta.")
    if sin and len(sin) < len(hg):
        adv.append(f"Cable de guarda: {len(sin)} estructura(s) sin cable de guarda en su lámina EH "
                   f"({', '.join(sin[:6])}{'…' if len(sin) > 6 else ''}); se supuso una bayoneta de "
                   f"{g.sobre_cima_m:.2f} m sobre la cima. Elija estructuras «con cable de guarda».")
    elif sin:
        adv.append(f"Cable de guarda: ninguna estructura tiene cable de guarda en su lámina EH; se supuso una "
                   f"bayoneta de {g.sobre_cima_m:.2f} m sobre la cima en todos los postes.")

    base = copy.deepcopy(proyecto)
    base.circuitos = []
    base.guarda.activo = False
    # fase más alta del circuito principal (misma tensión que el conductor, otra altura)
    res_sup = res if np.allclose(hs, datos.apoyos["altura"].to_numpy(dtype=float)) else \
        calcular_plantillado(_datos_con_alturas(datos, hs), base)
    pg = copy.deepcopy(base)
    pg.conductor = copy.deepcopy(g.conductor)
    pg.criterios.n_fases = max(int(g.n_guardas or 1), 1)
    pg.criterios.long_cadena_aisladores_m = 0.0
    hip = pg.hipotesis
    if "EDS" in hip and all(s.estado is not None for s in res.secciones):
        largo = [sum(s.vanos) for s in res.secciones]
        c_eds = sum(s.estado.parametro("EDS") * L for s, L in zip(res.secciones, largo)) / max(sum(largo), 1e-9)
        h_g = c_eds / max(float(g.factor_flecha or 0.9), 0.3) * pg.conductor.peso_kgf_m
        hip["EDS"].limite_fraccion_rotura = round(min(max(h_g / pg.conductor.carga_rotura_kgf, 0.02), 0.25), 4)
    dg = _datos_con_alturas(datos, hg)
    res_g = calcular_plantillado(dg, pg)

    clave = "EDS" if "EDS" in hip else proyecto.hipotesis_plantillado
    cs, cg = _catenarias(res_sup, clave), _catenarias(res_g, clave)
    nombres = list(datos.apoyos["nombre"])
    filas = []
    for k, (a_, b_) in enumerate(zip(cs, cg)):
        xs = np.linspace(a_.x1, a_.x2, 120)
        dd = b_.y(xs) - a_.y(xs)
        j = int(np.argmin(dd))
        s_ap = min(b_.y1 - a_.y1, b_.y2 - a_.y2)
        ok = dd[j] >= 0.75 * s_ap - 1e-6
        filas.append({"Vano": k + 1, "Apoyo inicial": nombres[k], "Apoyo final": nombres[k + 1],
                      "Vano a (m)": round(res_g.catenarias[k].vano, 2),
                      "Parámetro C (m)": round(res_g.catenarias[k].C, 3),
                      "Flecha guarda FMAX (m)": round(res_g.catenarias[k].flecha, 3),
                      "Flecha conductor FMAX (m)": round(res.catenarias[k].flecha, 3),
                      "Separación guarda–fase en apoyos (m)": round(float(s_ap), 3),
                      "Separación mínima en el vano (m)": round(float(dd[j]), 3),
                      "Cumple": "Sí" if ok else "NO"})
        if not ok:
            adv.append(f"Vano {k + 1} ({nombres[k]}→{nombres[k + 1]}): el cable de guarda se acerca a la fase más alta "
                       f"({dd[j]:.2f} m en el vano frente a {s_ap:.2f} m en los postes). Baje el factor de flecha del guarda.")
    tabla = pd.DataFrame(filas)
    tmax = res_g.vanos.get("T máx. apoyos TMAX (kgf)")
    if tmax is not None:
        tabla["T máx. apoyos TMAX (kgf)"] = tmax.values
        tabla["% rotura TMAX"] = res_g.vanos["% rotura TMAX"].values
    long_g = float(sum(c.longitud for c in res_g.catenarias)) * pg.criterios.n_fases
    res.resumen["Cable de guarda"] = g.conductor.nombre
    res.resumen[f"Cable de guarda total + {100 * proyecto.criterios.desperdicio_conductor:.0f}% (m)"] = \
        round(long_g * (1 + proyecto.criterios.desperdicio_conductor), 1)
    res.resumen["Vanos con guarda cerca de la fase"] = int((tabla["Cumple"] == "NO").sum()) if len(tabla) else 0
    return {"res": res_g, "tabla": tabla, "alturas": hg, "fase_alta": hs, "n": pg.criterios.n_fases,
            "herrajes": float(g.peso_herrajes_kgf or 0), "sin_lamina": sin}

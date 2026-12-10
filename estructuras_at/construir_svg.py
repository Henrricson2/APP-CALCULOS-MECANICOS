"""
Dibujos SVG de las torres de alta tensión (115 / 230 kV) a partir de los DXF de familias.

Uso:  python estructuras_at/construir_svg.py  CARPETA_DXF_115  CARPETA_DXF_230
Escribe web/torres_at/<nivel>/<código>.svg (una torre por archivo, con sus cotas) que la app muestra al
elegir la torre de cada estructura, igual que las láminas de media tensión.
"""
from __future__ import annotations

import collections
import html
import re
import sys
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[1]
SALIDA = RAIZ / "web" / "torres_at"

ESTILO = {  # capa: (color, grosor)
    "ESTRUCTURA": ("#17324d", 0.16), "CELOSIA": ("#8a9aa8", 0.06), "AISLADORES": ("#1a8f84", 0.14),
    "CIMENTACION": ("#9a8a76", 0.10), "TERRENO": ("#8a6d4b", 0.10), "COTAS": ("#5b6b7a", 0.05),
}
CAPAS = set(ESTILO) | {"CONDUCTOR", "GUARDA", "TEXTO"}


def entidades(f: Path):
    L = [x.strip() for x in f.read_text(encoding="utf-8", errors="replace").splitlines()]
    i = L.index("ENTITIES") + 1 if "ENTITIES" in L else 0
    out = []
    while i < len(L) - 1:
        if L[i] == "0":
            t, d, j = L[i + 1], collections.defaultdict(list), i + 2
            while j < len(L) - 1 and L[j] != "0":
                d[L[j]].append(L[j + 1])
                j += 2
            if t == "ENDSEC":
                break
            out.append((t, d))
            i = j
        else:
            i += 1
    return out


def _num(t):
    return float(t.replace(",", "."))


def nombre_torre(s: str) -> str:
    n = s.split(" ")[0].strip()
    return "AA" if n.startswith("AA") else n


def construir(carpeta: Path, nivel: str) -> int:
    n_out = 0
    (SALIDA / nivel).mkdir(parents=True, exist_ok=True)
    for f in sorted(carpeta.glob("*.dxf")):
        if re.search(r"-01_", f.name):
            continue
        E = [(t, d) for t, d in entidades(f) if (d.get("8") or [""])[0] in CAPAS]
        torres = [(nombre_torre(d["1"][0]), float(d["10"][0]), float(d["20"][0])) for t, d in E
                  if t == "TEXT" and d["8"][0] == "TEXTO"]
        if not torres:
            continue
        suelo = max(float(v) for t, d in E if t == "LINE" and d["8"][0] == "TERRENO" for v in (d["20"][0], d["21"][0]))

        def cx(t, d):
            if t == "LINE":
                return (float(d["10"][0]) + float(d["11"][0])) / 2
            if t == "LWPOLYLINE":
                xs = [float(v) for v in d["10"]]
                return (min(xs) + max(xs)) / 2
            return float(d["10"][0])

        grupos = collections.defaultdict(list)
        for t, d in E:
            if t not in ("LINE", "LWPOLYLINE", "CIRCLE", "TEXT"):
                continue
            x = cx(t, d)
            k = min(torres, key=lambda tt: abs(tt[1] - x))
            if abs(k[1] - x) > 12:
                continue
            grupos[k[0]].append((t, d))
        for nom, x0, _ in torres:
            piezas, xs, ys = [], [], []

            def P(x, y):
                xs.append(x - x0); ys.append(y - suelo)
                return f"{x - x0:.3f},{-(y - suelo):.3f}"
            for t, d in grupos[nom]:
                capa = d["8"][0]
                col, w = ESTILO.get(capa, ("#17324d", 0.1))
                if t == "LINE":
                    if capa == "TERRENO" and abs(float(d["10"][0]) - float(d["11"][0])) > 12:
                        continue          # línea de terreno de toda la lámina: se dibuja una corta abajo
                    if capa == "TERRENO" and abs(float(d["20"][0]) - float(d["21"][0])) > 0.01:
                        col, w = "#b9a78f", 0.05
                    a, b = P(float(d["10"][0]), float(d["20"][0])), P(float(d["11"][0]), float(d["21"][0]))
                    piezas.append(f'<line x1="{a.split(",")[0]}" y1="{a.split(",")[1]}" x2="{b.split(",")[0]}" y2="{b.split(",")[1]}" stroke="{col}" stroke-width="{w}"/>')
                elif t == "LWPOLYLINE":
                    pts = " ".join(P(float(x), float(y)) for x, y in zip(d["10"], d["20"]))
                    cerr = int((d.get("70") or ["0"])[0]) & 1
                    tag = "polygon" if cerr else "polyline"
                    fill = "#efe9e1" if capa == "CIMENTACION" else "none"
                    piezas.append(f'<{tag} points="{pts}" fill="{fill}" stroke="{col}" stroke-width="{w}"/>')
                elif t == "CIRCLE":
                    c = P(float(d["10"][0]), float(d["20"][0]))
                    r = max(float(d["40"][0]), 0.25)
                    fill = "#d63b2f" if capa == "CONDUCTOR" else "#2e7d32"
                    piezas.append(f'<circle cx="{c.split(",")[0]}" cy="{c.split(",")[1]}" r="{r:.2f}" fill="{fill}"/>')
                elif t == "TEXT":
                    if capa == "TEXTO":
                        continue
                    al = int((d.get("72") or ["0"])[0])
                    kx, ky = ("11", "21") if al and "11" in d else ("10", "20")
                    c = P(float(d[kx][0]), float(d[ky][0]))
                    hgt = float((d.get("40") or ["0.6"])[0])
                    rot = float((d.get("50") or ["0"])[0])
                    anc = {1: "middle", 2: "end"}.get(al, "start")
                    tr = f' transform="rotate({-rot:.1f} {c.split(",")[0]} {c.split(",")[1]})"' if rot else ""
                    piezas.append(f'<text x="{c.split(",")[0]}" y="{c.split(",")[1]}" font-size="{hgt:.2f}" text-anchor="{anc}" fill="{col}"{tr}>{html.escape(d["1"][0])}</text>')
            if not xs:
                continue
            x_min, x_max = min(xs) - 1.5, max(xs) + 1.5
            piezas.insert(0, f'<line x1="{x_min + 0.5:.2f}" y1="0" x2="{x_max - 0.5:.2f}" y2="0" stroke="#8a6d4b" stroke-width="0.12"/>')
            y_min, y_max = min(ys) - 1.0, max(ys) + 2.0
            vb = f"{x_min:.2f} {-y_max:.2f} {x_max - x_min:.2f} {y_max - y_min:.2f}"
            svg = (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{vb}" font-family="Arial, sans-serif" '
                   f'stroke-linecap="round"><title>{html.escape(nom)} · {nivel} kV</title>'
                   f'<rect x="{x_min:.2f}" y="{-y_max:.2f}" width="{x_max - x_min:.2f}" height="{y_max - y_min:.2f}" fill="#fff"/>'
                   + "".join(piezas) + "</svg>")
            (SALIDA / nivel / f"{re.sub(r'[^A-Za-z0-9]+', '_', nom)}.svg").write_text(svg, encoding="utf-8")
            n_out += 1
    return n_out


if __name__ == "__main__":
    if len(sys.argv) < 3:
        sys.exit(__doc__)
    print("115 kV:", construir(Path(sys.argv[1]), "115"), "torres")
    print("230 kV:", construir(Path(sys.argv[2]), "230"), "torres")

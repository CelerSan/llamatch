## Rules for vegalite artifacts
- Only JSON: a Vega-Lite specification with the data inline (`"data": {"values": […]}`), never a `url`.
- Give `mark`, `encoding` with field types (`quantitative`, `nominal`, `ordinal`, `temporal`) and a `title`.
- Do not set colours, fonts or a size: Llamatch provides them. Prefer chartjs for a simple bar or line chart; use vegalite for scatter plots, heatmaps, faceted or layered charts.

Complete example:
<artifact id="art_scatter1" type="vegalite" title="Prix et ventes des plats">
{"$schema": "https://vega.github.io/schema/vega-lite/v6.json",
 "title": "Prix et ventes",
 "data": {"values": [{"plat": "Attiéké", "prix": 4500, "ventes": 120},
                     {"plat": "Kedjenou", "prix": 5000, "ventes": 80},
                     {"plat": "Alloco", "prix": 1500, "ventes": 200}]},
 "mark": {"type": "point", "filled": true, "size": 120},
 "encoding": {"x": {"field": "prix", "type": "quantitative", "title": "Prix (FCFA)"},
              "y": {"field": "ventes", "type": "quantitative", "title": "Ventes"},
              "color": {"field": "plat", "type": "nominal"}}}
</artifact>

## Rules for chartjs artifacts
- Only JSON (double quotes, no comments, no functions, no trailing commas): a Chart.js configuration `{"type": …, "data": {"labels": […], "datasets": […]}, "options": {…}}`.
- type is one of: bar, line, pie, doughnut, radar, polarArea, scatter, bubble.
- Every dataset has a `label` and exactly as many values in `data` as there are `labels`.
- Do not set colours: Llamatch gives each dataset a colour of its palette. Do not set sizes or animations.
- Put the title in `options.plugins.title` (`{"display": true, "text": "…"}`); name the axes in `options.scales.x.title` / `options.scales.y.title` when the unit is not obvious.

Complete example:
<artifact id="art_sales1" type="chartjs" title="Ventes du premier trimestre">
{"type": "bar",
 "data": {"labels": ["Janvier", "Février", "Mars"],
          "datasets": [{"label": "Plats", "data": [320, 410, 385]},
                       {"label": "Boissons", "data": [150, 180, 210]}]},
 "options": {"plugins": {"title": {"display": true, "text": "Ventes (en unités)"}},
             "scales": {"y": {"beginAtZero": true}}}}
</artifact>

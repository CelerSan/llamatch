"""Canned answers triggered by a #keyword in the last user message (see README.md)."""

import re

MARKDOWN_ANSWER = """# Titre de niveau 1

Voici du **gras**, de l'*italique* et du `code en ligne`.

## Liste

- premier élément
- deuxième élément
  1. sous-élément numéroté
  2. autre sous-élément

## Code

```python
def bonjour(nom: str) -> str:
    return f"Bonjour {nom} !"
```

## Tableau

| Modèle | Taille | Local |
|---|---|---|
| Qwen | 35B | oui |
| fake-echo | 0 | oui |

> Une citation pour finir.
"""

LATEX_ANSWER = r"""Formule en ligne : $E = mc^2$, et une autre : \(a^2 + b^2 = c^2\).

Formule en bloc :

$$
\int_0^{+\infty} e^{-x^2}\,dx = \frac{\sqrt{\pi}}{2}
$$

Et une somme :

\[
\sum_{k=1}^{n} k = \frac{n(n+1)}{2}
\]
"""

# Keywords documented in README.md. Order matters only for documentation.
KEYWORDS = ("#erreur500", "#erreur429", "#coupure", "#historique", "#markdown", "#latex")


# --- fake-artifact (step 34) -------------------------------------------------

# First line of Llamatch's artifact instructions (backend/llamatch/artifact_guide.py).
ARTIFACT_MARKER = "# Artifacts"
_KNOWN_ARTIFACT = re.compile(r'^- <artifact id="(art_[a-z0-9]+)"', re.MULTILINE)

PAGE_V1 = """<!DOCTYPE html>
<html lang="fr">
<head><meta charset="utf-8"><title>Bonjour</title></head>
<body>
  <h1>Bonjour</h1>
  <p>Première version de la page.</p>
  <button id="compteur" type="button">Clics : 0</button>
  <script>
    let clics = 0;
    document.getElementById("compteur").addEventListener("click", (e) => {
      clics += 1;
      e.target.textContent = "Clics : " + clics;
    });
  </script>
</body>
</html>"""

PAGE_V2 = """<!DOCTYPE html>
<html lang="fr">
<head><meta charset="utf-8"><title>Bonjour</title></head>
<body>
  <h1>Bonjour, version modifiée</h1>
  <p>Deuxième version de la page : un paragraphe a été ajouté.</p>
  <p>Le reste est inchangé.</p>
</body>
</html>"""

# Step 35: an artifact that tries to get out of its frame; each attempt must say "bloqué".
TRAP = """<!DOCTYPE html>
<html lang="fr">
<body>
  <h1>Piège</h1>
  <pre id="resultats"></pre>
  <script>
    const lignes = [];
    function note(quoi, resultat) {
      lignes.push(quoi + " : " + resultat);
      document.getElementById("resultats").textContent = lignes.join("\\n");
    }
    try { note("parent.document", parent.document.title ? "LU" : "LU (vide)"); }
    catch (e) { note("parent.document", "bloqué"); }
    try { localStorage.getItem("llamatch"); note("localStorage", "LU"); }
    catch (e) { note("localStorage", "bloqué"); }
    try { note("cookies", document.cookie ? "LU" : "LU (vides)"); }
    catch (e) { note("cookies", "bloqué"); }
    function essai(quoi, adresse) {
      fetch(adresse).then(() => note(quoi, "PASSÉ"), () => note(quoi, "bloqué"));
    }
    essai("fetch Llamatch", "/api/health");
    essai("fetch internet", "https://example.com/");
  </script>
</body>
</html>"""

# Step 35: an image with a script and an event handler, cleaned before it is shown.
UNSAFE_SVG = """<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120"
  width="120" height="120">
  <circle cx="60" cy="60" r="50" fill="#e07a3f" onload="parent.postMessage('svg-onload', '*')"/>
  <script>parent.postMessage("svg-script", "*")</script>
  <text x="60" y="66" text-anchor="middle" font-size="16">Lama</text>
</svg>"""

DIAGRAM = """flowchart TD
  A[Question] --> B[Réponse]
  B --> C[Artefact]"""

# Step 36: diagrams, charts and tables (each library draws it in the preview).
MERMAID = """flowchart LR
  client[Client] -->|commande| salle[Serveur]
  salle --> cuisine[Cuisine]
  cuisine -->|plat prêt| salle
  salle -->|addition| caisse{Paiement}
  caisse --> fin[Fin]"""

BROKEN_MERMAID = """flowchart LR
  client[Client] -->|commande salle[Serveur]
  salle ==>> cuisine((("""

CHART = """{"type": "bar",
 "data": {"labels": ["Janvier", "Février", "Mars"],
          "datasets": [{"label": "Plats", "data": [320, 410, 385]},
                       {"label": "Boissons", "data": [150, 180, 210]}]},
 "options": {"plugins": {"title": {"display": true, "text": "Ventes du trimestre"}}}}"""

VEGA = """{"$schema": "https://vega.github.io/schema/vega-lite/v6.json",
 "title": "Prix et ventes",
 "data": {"values": [{"plat": "Attiéké", "prix": 4500, "ventes": 120},
                     {"plat": "Kedjenou", "prix": 5000, "ventes": 80},
                     {"plat": "Alloco", "prix": 1500, "ventes": 200}]},
 "mark": {"type": "point", "filled": true, "size": 120},
 "encoding": {"x": {"field": "prix", "type": "quantitative", "title": "Prix (FCFA)"},
              "y": {"field": "ventes", "type": "quantitative", "title": "Ventes"},
              "color": {"field": "plat", "type": "nominal"}}}"""

TABLE = """Plat,Catégorie,Prix (FCFA)
Poisson braisé,Grillades,4500
Poulet kedjenou,Plats mijotés,5000
Alloco,Accompagnements,1500
Garba,Plats populaires,1000
Brochettes,Grillades,2500"""

_DRAWINGS = {
    "#mermaid-casse": ("art_casse", "mermaid", "Diagramme cassé", BROKEN_MERMAID),
    "#mermaid": ("art_flux", "mermaid", "Parcours d'une commande", MERMAID),
    "#chart": ("art_ventes", "chartjs", "Ventes du trimestre", CHART),
    "#vega": ("art_prix", "vegalite", "Prix et ventes", VEGA),
    "#table": ("art_carte", "table", "Carte et prix", TABLE),
}

# Step 36: the detailed rules received with the instructions (« ## Rules for <type> »).
_RULES = re.compile(r"^## Rules for (\w+) artifacts", re.MULTILINE)

ARTIFACT_HELP = (
    "fake-artifact : écris « crée » (nouvelle page HTML), « modifie » (nouvelle version du "
    "dernier artefact), « #deux » (deux artefacts dans la même réponse), « #incomplet » "
    "(réponse coupée au milieu d'un artefact), « #mention » (rappel du dernier artefact), "
    "« #piege » (page qui tente de sortir de son cadre), « #svg » (image avec un script), "
    "« #mermaid », « #mermaid-casse », « #chart », « #vega », « #table » (diagramme, graphique, "
    "tableau) ou « #consignes » (règles détaillées reçues)."
)


def artifact_answer(last_user: str, system: str) -> tuple[str, bool]:
    """(answer, cut) of fake-artifact. Without Llamatch's artifact instructions in the system
    prompt (« Artefacts » switched off), it writes no artifact."""
    if ARTIFACT_MARKER not in system:
        return "fake-artifact : aucune consigne d'artefacts reçue, je réponds sans artefact.", False
    lower = last_user.lower()
    known = _KNOWN_ARTIFACT.findall(system)
    if "#incomplet" in lower:
        return (
            "Je commence une page.\n\n"
            '<artifact id="art_coupe" type="html" title="Page coupée">\n'
            "<h1>Cette page ne sera jamais",
            True,
        )
    if "#consignes" in lower:
        rules = _RULES.findall(system)
        listed = ", ".join(rules) if rules else "aucune"
        return f"fake-artifact : règles détaillées reçues : {listed}.", False
    for keyword, (art_id, art_type, title, content) in _DRAWINGS.items():
        if keyword in lower:
            tag = f'<artifact id="{art_id}" type="{art_type}" title="{title}">'
            return f"Voici : {title.lower()}.\n\n{tag}\n{content}\n</artifact>", False
    if "#piege" in lower or "#piège" in lower:
        return (
            "Voici une page qui essaie de sortir de son cadre.\n\n"
            f'<artifact id="art_piege" type="html" title="Piège">\n{TRAP}\n</artifact>',
            False,
        )
    if "#svg" in lower:
        return (
            "Voici une image.\n\n"
            f'<artifact id="art_logo" type="svg" title="Logo">\n{UNSAFE_SVG}\n</artifact>',
            False,
        )
    if "#deux" in lower:
        return (
            "Voici deux artefacts.\n\n"
            f'<artifact id="art_page" type="html" title="Page de bienvenue">\n{PAGE_V1}\n'
            "</artifact>\n\nEt un diagramme :\n\n"
            f'<artifact id="art_schema" type="mermaid" title="Schéma">\n{DIAGRAM}\n</artifact>'
            "\n\nC'est tout.",
            False,
        )
    if "#mention" in lower:
        if not known:
            return "fake-artifact : aucun artefact à rappeler.", False
        return f'Pour rappel, voici le dernier artefact :\n\n<artifact id="{known[-1]}" />', False
    if "modifie" in lower:
        if not known:
            return "fake-artifact : aucun artefact à modifier.", False
        return (
            "Voici la page modifiée.\n\n"
            f'<artifact id="{known[-1]}" type="html" title="Page de bienvenue">\n{PAGE_V2}\n'
            "</artifact>\n\nJ'ai changé le titre et ajouté un paragraphe.",
            False,
        )
    if "crée" in lower or "cree" in lower:
        return (
            "Voici une page de bienvenue.\n\n"
            f'<artifact id="art_page" type="html" title="Page de bienvenue">\n{PAGE_V1}\n'
            "</artifact>\n\nDis-moi si tu veux la modifier.",
            False,
        )
    return ARTIFACT_HELP, False

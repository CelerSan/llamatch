"""Canned answers triggered by a #keyword in the last user message (see README.md)."""

import json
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
</svg>"""  # noqa: E501 (markup kept readable)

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

# Step 37: React components and a mini-application of several files.
REACT_COUNTER = """import { useState } from "react";
import { Plus } from "lucide-react";

export default function Compteur() {
  const [count, setCount] = useState(0);
  return (
    <div className="flex flex-col items-center gap-4 p-6">
      <p id="valeur" className="text-5xl font-semibold text-[var(--fg)]">{count}</p>
      <button type="button" onClick={() => setCount(count + 1)}
        className="flex items-center gap-2 rounded-lg bg-[var(--c-teal-soft)] px-4 py-2 text-[var(--c-teal-text)]">
        <Plus size={18} /> Ajouter
      </button>
    </div>
  );
}"""  # noqa: E501 (markup kept readable)
BROKEN_REACT = """export default function Compteur() {
  return <div className="p-6"><p>Compteur</div>;
}"""
CRASHING_REACT = """export default function Carte() {
  const plats = null;
  return <ul>{plats.map((p) => <li key={p}>{p}</li>)}</ul>;
}"""
MINIAPP = json.dumps(
    {
        "files": {
            "index.html": (
                '<!DOCTYPE html>\n<html lang="fr">\n<head><meta charset="utf-8">'
                '<title>Tâches</title><link rel="stylesheet" href="style.css"></head>\n<body>\n'
                '<h1>Tâches du service</h1>\n<form id="ajout"><label for="tache">Nouvelle tâche'
                '</label> <input id="tache"> <button>Ajouter</button></form>\n<ul id="liste">'
                '</ul>\n<script src="app.js"></script>\n</body>\n</html>'
            ),
            "style.css": "body { font-family: var(--font-sans); padding: 16px; }\n"
            "h1 { color: var(--c-teal-text); font-size: 20px; }\n"
            "li { padding: 4px 0; }",
            "app.js": 'const form = document.getElementById("ajout");\n'
            'const input = document.getElementById("tache");\n'
            'form.addEventListener("submit", (event) => {\n'
            "  event.preventDefault();\n"
            "  if (!input.value.trim()) return;\n"
            '  const item = document.createElement("li");\n'
            "  item.textContent = input.value.trim();\n"
            '  document.getElementById("liste").appendChild(item);\n'
            '  input.value = "";\n'
            "});",
        }
    },
    ensure_ascii=False,
    indent=1,
)

# A page with its own white background whose buttons get no text colour (like Qwen's quiz of
# the developer's conversation ZJsAJCtiAwZt): readable in dark mode too.
WHITE_PAGE = """<!DOCTYPE html>
<html lang="fr">
<head><style>
body { background-color: #f4f4f9; }
button.option { background-color: #fff; border: 2px solid #e0e0e0; padding: 12px; }
</style></head>
<body><p>Quelle est la capitale ?</p><button class="option">Yamoussoukro</button></body>
</html>"""

_DRAWINGS = {
    "#page-claire": ("art_claire", "html", "Page claire", WHITE_PAGE),
    "#mermaid-casse": ("art_casse", "mermaid", "Diagramme cassé", BROKEN_MERMAID),
    "#mermaid": ("art_flux", "mermaid", "Parcours d'une commande", MERMAID),
    "#chart": ("art_ventes", "chartjs", "Ventes du trimestre", CHART),
    "#vega": ("art_prix", "vegalite", "Prix et ventes", VEGA),
    "#table": ("art_carte", "table", "Carte et prix", TABLE),
    "#react-erreur": ("art_carte_plats", "react", "Carte qui plante", CRASHING_REACT),
    "#react": ("art_compteur", "react", "Compteur", REACT_COUNTER),
    "#miniapp": ("art_taches", "html", "Tâches du service", MINIAPP),
}

# Step 36: the detailed rules received with the instructions (« ## Rules for <type> »).
_RULES = re.compile(r"^## Rules for (\w+) artifacts", re.MULTILINE)

# Step 36b: artifacts that fail Llamatch's checks, and their correction (asked by a message
# starting with FIX_MARKER, see backend/llamatch/artifact_checks.py).
FIX_MARKER = "Llamatch checked what you just wrote"
_FIX_ID = re.compile(r'^- (art_\w+) \(\w+, "([^"\n]+)"\)', re.MULTILINE)
BROKEN_JSON = '{"type": "bar", "data": {"labels": ["Janvier", "Février"] "datasets": []}}'
BROKEN_FLOW = "flowchart LR\n  A[Commande] --> B[Cuisine\n  B ==>> C"
_BROKEN = {
    "#casse-json-toujours": ("art_toujours", "chartjs", "Graphique toujours cassé", BROKEN_JSON),
    "#casse-json": ("art_ventes_casse", "chartjs", "Ventes à corriger", BROKEN_JSON),
    "#casse-mermaid": ("art_flux_casse", "mermaid", "Flux à corriger", BROKEN_FLOW),
    "#react-casse": ("art_compteur_casse", "react", "Compteur à corriger", BROKEN_REACT),
}


# Step 38: targeted changes. The content Llamatch gives (<artifact_content>) is read to copy
# an exact <old> text: the first <h1> line (else the first line) gets " — modifié".
_CONTENT = re.compile(
    r'<artifact_content id="(art_\w+)"[^>]*>\n(.*?)\n</artifact_content>', re.DOTALL
)
# Since the manual test of step 38, the last version the model wrote goes back in full in its
# past answer instead.
_WRITTEN = re.compile(
    r'<artifact id="(art_\w+)" type="[^"]*" title="[^"]*">\n(.*?)\n</artifact>', re.DOTALL
)
_LATEST = re.compile(r"Its latest version \(v\d+\), unchanged:\n(.*?)\n\nWrite each", re.DOTALL)


def targeted_edit(artifact_id: str, content: str) -> str:
    lines = [line for line in content.split("\n") if line.strip()]
    old = next((line for line in lines if "<h1>" in line), lines[0] if lines else "")
    new = old.replace("</h1>", " — modifié</h1>") if "</h1>" in old else f"{old} — modifié"
    return f'<artifact_edit id="{artifact_id}"><old>{old}</old><new>{new}</new></artifact_edit>'


def fix_answer(last_user: str) -> str:
    """The correction asked by Llamatch: each artifact named (recognised by its title) is
    written again with its id; « Graphique toujours cassé » is wrong again (there is no second
    correction)."""
    fixed = {
        "Ventes à corriger": ("chartjs", CHART),
        "Flux à corriger": ("mermaid", MERMAID),
        "Graphique toujours cassé": ("chartjs", BROKEN_JSON),
        "Compteur à corriger": ("react", REACT_COUNTER),
    }
    latest = _LATEST.search(last_user)
    if latest:  # a change that could not be applied: sent again, copied from the latest
        art_id = _FIX_ID.findall(last_user)[0][0]
        return "Voici la modification corrigée.\n\n" + targeted_edit(art_id, latest.group(1))
    parts = []
    for art_id, title in _FIX_ID.findall(last_user):
        if title in fixed:
            kind, content = fixed[title]
            tag = f'<artifact id="{art_id}" type="{kind}" title="{title}">'
            parts.append(f"{tag}\n{content}\n</artifact>")
    if not parts:
        return "fake-artifact : je ne sais pas corriger cet artefact."
    return "Voici la version corrigée.\n\n" + "\n\n".join(parts)


# Step 36a: visuals, drawn in the answer (first line of Llamatch's visual instructions).
VISUAL_MARKER = "# Visuals"

VISUAL_SVG = """<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 680 200" width="100%" role="img">
<title>Le cycle de l'eau</title>
<defs><marker id="arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M2 1L8 5L2 9" fill="none" stroke="context-stroke" stroke-width="1.5"/></marker></defs>
<g class="c-blue"><rect x="40" y="70" width="160" height="56" rx="8"/><text class="th" x="120" y="98" text-anchor="middle" dominant-baseline="central">Évaporation</text></g>
<line class="arr" x1="200" y1="98" x2="258" y2="98" marker-end="url(#arrow)"/>
<g class="c-gray"><rect x="260" y="70" width="160" height="56" rx="8"/><text class="th" x="340" y="98" text-anchor="middle" dominant-baseline="central">Condensation</text></g>
<line class="arr" x1="420" y1="98" x2="478" y2="98" marker-end="url(#arrow)"/>
<g class="c-teal"><rect x="480" y="70" width="160" height="56" rx="8"/><text class="th" x="560" y="98" text-anchor="middle" dominant-baseline="central">Pluie</text></g>
<text class="ts" x="340" y="170" text-anchor="middle">Le soleil chauffe l'eau, qui monte, refroidit et retombe.</text>
</svg>"""  # noqa: E501 (markup kept readable)

# A widget: two sliders, a result that follows them, and a « en savoir plus » button that
# sends a question with sendPrompt (step 36a).
VISUAL_WIDGET = """<div style="font-family: var(--font-sans); color: var(--fg); padding: 16px;">
  <label for="prix" style="font-size: 14px;">Prix d'un plat : <strong id="prix-valeur">2000</strong> FCFA</label>
  <input id="prix" type="range" min="500" max="10000" step="500" value="2000" style="width: 100%; accent-color: var(--c-teal);">
  <label for="plats" style="font-size: 14px;">Plats par jour : <strong id="plats-valeur">50</strong></label>
  <input id="plats" type="range" min="10" max="300" step="10" value="50" style="width: 100%; accent-color: var(--c-teal);">
  <p style="font-size: 14px; margin: 12px 0;">Recette du jour : <strong id="recette" style="color: var(--c-teal-text);">100000 FCFA</strong></p>
  <button id="plus" type="button" style="font-size: 14px; padding: 6px 12px; border: 1px solid var(--border); border-radius: 8px; background: var(--surface); color: var(--fg);">En savoir plus</button>
</div>
<script>
const prix = document.getElementById("prix"), plats = document.getElementById("plats");
function calcule() {
  document.getElementById("prix-valeur").textContent = prix.value;
  document.getElementById("plats-valeur").textContent = plats.value;
  document.getElementById("recette").textContent = (prix.value * plats.value) + " FCFA";
}
prix.addEventListener("input", calcule);
plats.addEventListener("input", calcule);
document.getElementById("plus").addEventListener("click", () => sendPrompt("Comment augmenter la recette de mon restaurant ?"));
calcule();
</script>"""  # noqa: E501 (markup kept readable)

VISUAL_HELP = (
    "fake-artifact : « #visuel » (schéma dans la réponse), « #widget » (curseurs et bouton "
    "« En savoir plus »), « #visuel-coupe » (visuel jamais fermé)."
)


def visual_answer(lower: str, system: str) -> tuple[str, bool] | None:
    """The visual scenarios (step 36a); None when the message asks for none."""
    if not any(k in lower for k in ("#visuel", "#widget")):
        return None
    if VISUAL_MARKER not in system:
        return "fake-artifact : aucune consigne de visuels reçue, je réponds sans visuel.", False
    if "#visuel-coupe" in lower:
        return 'Voici un schéma.\n\n<visual title="coupe">\n<svg viewBox="0 0 10 10">', True
    if "#widget" in lower:
        return (
            "Voici un petit calculateur.\n\n"
            f'<visual title="recette_du_jour">\n{VISUAL_WIDGET}\n</visual>\n\n'
            "Bouge les curseurs pour voir la recette changer.",
            False,
        )
    return (
        "L'eau circule sans cesse entre la mer, le ciel et la terre.\n\n"
        f'<visual title="cycle_de_l_eau">\n{VISUAL_SVG}\n</visual>\n\n'
        "Le soleil fournit l'énergie de tout le cycle.",
        False,
    )


ARTIFACT_HELP = (
    "fake-artifact : écris « crée » (nouvelle page HTML), « modifie » (nouvelle version du "
    "dernier artefact), « #deux » (deux artefacts dans la même réponse), « #incomplet » "
    "(réponse coupée au milieu d'un artefact), « #mention » (rappel du dernier artefact), "
    "« #piege » (page qui tente de sortir de son cadre), « #svg » (image avec un script), "
    "« #mermaid », « #mermaid-casse », « #chart », « #vega », « #table » (diagramme, graphique, "
    "tableau), « #consignes » (règles détaillées reçues), « #casse-json », « #casse-mermaid » "
    "(artefact invalide, corrigé à la relance), « #casse-json-toujours » (jamais corrigé), "
    "« #react » (compteur React), « #react-casse » (JSX invalide, corrigé à la relance), "
    "« #react-erreur » (erreur à l'exécution), « #miniapp » (application en plusieurs fichiers), "
    "« #cible » (modification ciblée du titre de l'artefact nommé avec @ ou ouvert) ou "
    "« #cible-ratee » (modification refusée, corrigée à la relance) ou « #rappel » (rappelle "
    "seulement l'artefact nommé au lieu de le modifier)."
)


# Step 39a: structured cards. Llamatch's card rules start with « # Cards ».
CARD_MARKER = "# Cards"
QUIZ = {
    "title": "Capitales d'Afrique de l'Ouest",
    "questions": [
        {
            "question": "Quelle est la capitale politique de la Côte d'Ivoire ?",
            "options": ["Abidjan", "Yamoussoukro", "Bouaké"],
            "correct": "Yamoussoukro",
            "explanation": (
                "Yamoussoukro est la capitale depuis 1983 ; Abidjan reste la plus grande ville."
            ),
        },
        {
            "question": "Quelle est la capitale du Sénégal ?",
            "options": ["Dakar", "Saint-Louis", "Thiès"],
            "correct": "Dakar",
        },
        {
            "question": "Quelle est la capitale du Ghana ?",
            "options": ["Kumasi", "Accra", "Tamale"],
            "correct": "Accra",
            "explanation": "Accra est au bord du golfe de Guinée.",
        },
    ],
}
RECIPE = {
    "title": "Alloco",
    "servings": 4,
    "ingredients": [
        {"name": "bananes plantain bien mûres", "quantity": 4},
        {"name": "huile de friture", "quantity": 500, "unit": "ml"},
        {"name": "sel", "quantity": 1, "unit": "pincée"},
        {"name": "piment frais"},
    ],
    "steps": [
        {"text": "Épluche les bananes et coupe-les en rondelles."},
        {"text": "Fais-les frire dans l'huile chaude.", "minutes": 8},
        {"text": "Égoutte, sale et sers avec le piment.", "minutes": 2},
    ],
}
CARD_CHART = {
    "title": "Ventes du semestre",
    "type": "bar",
    "labels": ["Janvier", "Février", "Mars", "Avril", "Mai", "Juin"],
    "series": [{"name": "Ventes (€)", "values": [12000, 11500, 14200, 15800, 18900, 21000]}],
    "y_label": "Euros",
}
BROKEN_QUIZ = {
    "title": "Quiz à corriger",
    "questions": [
        {"question": "Capitale du Togo ?", "options": ["Kara", "Sokodé"], "correct": "Lomé"},
    ],
}
FIXED_QUIZ = {
    "title": "Quiz à corriger",
    "questions": [
        {
            "question": "Capitale du Togo ?",
            "options": ["Kara", "Lomé", "Sokodé"],
            "correct": "Lomé",
        },
    ],
}
COMPARISON = {
    "title": "Trois façons de cuire le poisson",
    "items": [
        {"name": "Vapeur", "attributes": {"Durée": "10 min", "Matière grasse": False}},
        {"name": "Braisé", "attributes": {"Durée": "20 min", "Matière grasse": True}},
        {"name": "En papillote", "attributes": {"Durée": "15 min", "Matière grasse": False}},
    ],
}
EMAIL = {
    "title": "Report de la réunion",
    "variants": [
        {
            "label": "Formel",
            "subject": "Report de la réunion du 12 & 13",
            "body": "Bonjour,\n\nLa réunion est reportée à jeudi 10 h.\n\nCordialement,\nAya",
        },
        {
            "label": "Amical",
            "subject": "On décale la réunion ?",
            "body": "Salut !\n\nOn se voit plutôt jeudi à 10 h ?\n\nAya",
        },
    ],
}
STEPS = {
    "title": "Installer Llamatch",
    "steps": [
        {"title": "Installer Docker", "text": "Docker et Docker Compose."},
        {"title": "Récupérer le projet"},
        {"title": "Lancer make up", "text": "Puis ouvrir le navigateur."},
    ],
}
_CARDS = {
    "#comparatif": ("comparison", COMPARISON),
    "#email": ("email", EMAIL),
    "#etapes": ("steps", STEPS),
    "#étapes": ("steps", STEPS),
    "#quiz-casse": ("quiz", BROKEN_QUIZ),
    "#quiz": ("quiz", QUIZ),
    "#recette": ("recipe", RECIPE),
    "#graphique": ("chart", CARD_CHART),
}


def card_tag(kind: str, data: dict) -> str:
    return f'<card kind="{kind}">\n{json.dumps(data, ensure_ascii=False, indent=1)}\n</card>'


def card_answer(last_user: str, system: str) -> tuple[str, bool] | None:
    """Cards (step 39a), written with the <card> tag; None when the message asks for none."""
    if last_user.startswith(FIX_MARKER) and "- card quiz" in last_user:
        return "Voici le quiz corrigé.\n\n" + card_tag("quiz", FIXED_QUIZ), False
    lower = last_user.lower()
    for keyword, (kind, data) in _CARDS.items():
        if keyword in lower:
            if CARD_MARKER not in system:
                return "fake-artifact : aucune consigne de cartes reçue.", False
            return f"Voici la carte.\n\n{card_tag(kind, data)}\n\nBonne découverte !", False
    return None


def artifact_answer(last_user: str, system: str, past: str = "") -> tuple[str, bool]:
    """(answer, cut) of fake-artifact. Without Llamatch's artifact instructions in the system
    prompt (« Artefacts » switched off), it writes no artifact."""
    visual = visual_answer(last_user.lower(), system)
    if visual is not None:
        return visual
    card = card_answer(last_user, system)
    if card is not None:
        return card
    if ARTIFACT_MARKER not in system:
        return "fake-artifact : aucune consigne d'artefacts reçue, je réponds sans artefact.", False
    if last_user.startswith(FIX_MARKER):
        return fix_answer(last_user), False
    lower = last_user.lower()
    known = _KNOWN_ARTIFACT.findall(system)
    for keyword, (art_id, art_type, title, content) in _BROKEN.items():
        if keyword in lower:
            tag = f'<artifact id="{art_id}" type="{art_type}" title="{title}">'
            return f"Voici : {title.lower()}.\n\n{tag}\n{content}\n</artifact>", False
    if "#incomplet" in lower:
        return (
            "Je commence une page.\n\n"
            '<artifact id="art_coupe" type="html" title="Page coupée">\n'
            "<h1>Cette page ne sera jamais",
            True,
        )
    if "#consignes" in lower:
        rules = _RULES.findall(system) + (["visuals"] if "## Rules for visuals" in system else [])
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
    if "#rappel" in lower:  # only recalls the artifact named (seen with Qwen, step 38)
        given = _CONTENT.findall(system) + _WRITTEN.findall(past)
        if not given:
            return "fake-artifact : aucun artefact nommé.", False
        return f'<artifact id="{given[0][0]}" version="1" />', False
    if "#cible" in lower:
        given = _CONTENT.findall(system) + _WRITTEN.findall(past)[-1:]
        if not given and not known:
            return "fake-artifact : aucun artefact à modifier.", False
        art_id, content = given[0] if given else (known[-1], "<h1>Bonjour</h1>")
        if "#cible-ratee" in lower:
            edit = (
                f'<artifact_edit id="{art_id}"><old><h1>Texte absent</h1></old>'
                "<new><h1>Rien</h1></new></artifact_edit>"
            )
        else:
            edit = targeted_edit(art_id, content)
        return f"Je change seulement le titre.\n\n{edit}\n\nC'est fait.", False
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
    return f"{ARTIFACT_HELP}\n\n{VISUAL_HELP}", False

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

DIAGRAM = """flowchart TD
  A[Question] --> B[Réponse]
  B --> C[Artefact]"""

ARTIFACT_HELP = (
    "fake-artifact : écris « crée » (nouvelle page HTML), « modifie » (nouvelle version du "
    "dernier artefact), « #deux » (deux artefacts dans la même réponse), « #incomplet » "
    "(réponse coupée au milieu d'un artefact) ou « #mention » (rappel du dernier artefact)."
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

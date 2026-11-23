"""Canned answers triggered by a #keyword in the last user message (see README.md)."""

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

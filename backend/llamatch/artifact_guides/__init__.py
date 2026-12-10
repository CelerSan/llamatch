"""Instructions about artifacts given to the model (steps 34 and 36), in English.

The permanent part (base.md) stays short: it says *when* to make an artifact and how to write
the tags. The detailed rules of each type, each with one complete example, are *modules* added
only when they are useful (step 36), because a long system prompt dilutes a local model's
attention and spoils its ordinary answers too:
- when the user's message asks for that kind of document (modules_for: keywords in fr, en, es,
  de), or wants to change an artifact of that type;
- when the model asks for them with the read_artifact_guide tool (guide_tool), if it has tools.

Step 37: react components (react.md); mini-applications are html artifacts (html.md).

Step 36a: visuals (drawn in the answer) have their own short base (visual_base.md) and module
(visual.md), given only when the « Visuels » switch is on.
"""

import re
from functools import cache
from importlib.resources import files
from typing import Any

from llamatch import cards as card_engine
from llamatch.i18n import t
from llamatch.tools import Tool, ToolError

MARKER = "# Artifacts"

MODULES = ("mermaid", "chart", "vegalite", "table", "svg", "html", "react", "visual")
VISUAL_MARKER = "# Visuals"

# Artifact type → its module.
TYPE_MODULE = {
    "mermaid": "mermaid",
    "chartjs": "chart",
    "vegalite": "vegalite",
    "table": "table",
    "svg": "svg",
    "html": "html",
    "react": "react",
}

# Words that ask for a kind of document (whole words, accents optional; fr, en, es, de).
_KEYWORDS = {
    "mermaid": r"mermaid|diagramm?e?s?|sch[ée]mas?|organigrammes?|flowcharts?|flux|diagrams?|"
    r"s[ée]quences?|gantt|mind ?maps?|cartes? mentales?|frises?|timelines?|esquemas?|"
    r"diagramas?|ablaufdiagramm\w*|schemas?",
    "chart": r"graphiques?|graphes?|courbes?|histogrammes?|camemberts?|charts?|graphs?|plots?|"
    r"gr[áa]ficos?|grafik\w*|diagrammes? (?:en|à) (?:barres?|secteurs?|bandes?)|bar chart|pie",
    "vegalite": r"vega(?:-?lite)?|nuages? de points|scatter ?plots?|heat ?maps?|cartes? de chaleur",
    "table": r"tableaux?|tableurs?|tables?|csv|tablas?|tabellen?",
    "svg": r"svg|illustrations?|dessins?|dessine|logos?|ic[ôo]nes?|icons?|drawings?|draw|"
    r"dibujos?|zeichnung\w*",
    "html": r"html|pages? web|pages?|sites?|web ?pages?|websites?|p[áa]ginas?|webseiten?|"
    r"calculatrices?|calculators?|simulateurs?|simulators?|quiz|jeux?|games?|formulaires?|"
    r"forms?|applis?|apps?|applications?",
    "react": r"react|jsx|tsx|composants?|components?|componentes?|komponenten?|"
    r"mini-?app\w*|applications? interactives?|interactive apps?",
    "visual": r"visuels?|visuals?|visuali[sz]\w*|widgets?|interacti\w*|simul\w*|illustr\w*|"
    r"sch[ée]mas?|esquemas?|schemas?|explique\w* avec|explain\w* with|explica\w* con|"
    r"erkl[äa]r\w* mit",
}
_PATTERNS = {
    name: re.compile(rf"\b(?:{words})\b", re.IGNORECASE) for name, words in _KEYWORDS.items()
}

# Words that ask to change something already there (the module of the latest artifact).
_CHANGE = re.compile(
    r"\b(?:modifi\w*|chang\w*|ajout\w*|corrig\w*|am[ée]lior\w*|remplac\w*|enl[èe]v\w*|retir\w*|"
    r"supprim\w*|mets?|refai\w*|refaire|recommenc\w*|update|edit|add|fix|improve|remove|"
    r"replace|redo|remake|modific\w*|cambi\w*|a[ñn]ad\w*|rehac\w*|rehaz\w*|[äa]nder\w*|"
    r"hinzuf[üu]g\w*|überarbeit\w*)\b",
    re.IGNORECASE,
)


def asks_change(message: str) -> bool:
    """The message asks to change something (redo, fix, add…)."""
    return bool(_CHANGE.search(message))


@cache
def _text(name: str) -> str:
    return files(__package__).joinpath(f"{name}.md").read_text(encoding="utf-8").strip()


def base() -> str:
    return _text("base")


def visual_base() -> str:
    return _text("visual_base")


def module(name: str) -> str:
    return _text(name)


def modules_for(message: str, latest_type: str | None = None) -> list[str]:
    """The modules a user's message calls for, in MODULES order. A change asked without
    naming a kind brings the module of the conversation's latest artifact."""
    found = {name for name, pattern in _PATTERNS.items() if pattern.search(message)}
    if latest_type in TYPE_MODULE and _CHANGE.search(message):
        found.add(TYPE_MODULE[latest_type])
    return [name for name in MODULES if name in found]


def instructions(
    modules: list[str],
    known_list: str = "",
    tools: bool = False,
    artifacts: bool = True,
    visuals: bool = False,
    contents: str = "",
    cards: bool = False,
    card_tool: bool = False,
) -> str:
    """The bases (artifacts, visuals: the switches that are on), the modules asked for, then
    the conversation's artifacts, and the content of those the user is talking about (step
    38)."""
    # Cards first (step 39a): when one fits, it wins over an artifact or a visual, and Qwen
    # follows best the first rules it reads (step 39b: 5/12 good choices with the cards last).
    parts = [card_base(card_tool)] if cards else []
    if artifacts:
        parts.append(base())
    if visuals:
        parts.append(visual_base())
    if tools:
        offered = [
            m for m in MODULES if (m == "visual" and visuals) or (m != "visual" and artifacts)
        ]
        parts.append(
            "Before writing an artifact or a visual whose rules are not below, call the "
            f"read_artifact_guide tool with its module ({', '.join(offered)})."
        )
    for name in modules:
        if name == "chart" and cards:
            # Step 39b: the word « graphique » brings these rules; without this line Qwen took
            # them as an order and wrote a chartjs artifact for every simple chart (3/3).
            parts.append(CHART_CARD_FIRST)
        parts.append(module(name))
    if known_list and artifacts:
        parts.append(f"Artifacts of this conversation:\n{known_list}")
    if contents and artifacts:
        parts.append(contents)
    return "\n\n".join(parts)


CHART_CARD_FIRST = (
    "The rules below are for a chartjs artifact. A simple bar, line or scatter chart is a chart "
    "card (see Cards), not an artifact; write a chartjs artifact only for a pie, doughnut, "
    "radar, polar area or bubble chart, or when the user asks for an artifact or a file."
)


def card_base(tool: bool) -> str:
    """The rules of the cards (step 39a): with the show_card tool when it is offered (its
    arguments are then valid JSON by construction), else the <card> tag."""
    kinds = ", ".join(card_engine.KINDS)
    how = (
        "To show one, call the show_card tool with its kind and its data (preferred); without "
        'it, write the JSON between <card kind="quiz"> and </card> in your answer.'
        if tool
        else 'To show one, write its JSON between <card kind="quiz"> and </card> (the kind: '
        f"{kinds}) where it belongs in your answer, never in a code block."
    )
    return f"{_text('card')}\n\n{how}"


GUIDE_TOOL = "read_artifact_guide"


async def _read_guide(arguments: dict[str, Any]) -> str:
    names = arguments.get("modules") or []
    unknown = [name for name in names if name not in MODULES]
    if unknown:
        raise ToolError(
            t("tools.artifact_guide.unknown", names=", ".join(unknown), known=", ".join(MODULES))
        )
    return "\n\n".join(module(name) for name in dict.fromkeys(names))


def guide_tool() -> Tool:
    """read_artifact_guide: the detailed rules of one or more artifact types (step 36). Runs
    without asking by default (it only reads Llamatch's own text); an administrator can
    change that in Administration > Outils."""
    return Tool(
        name=GUIDE_TOOL,
        description=t("tools.artifact_guide.description"),
        parameters={
            "type": "object",
            "properties": {
                "modules": {
                    "type": "array",
                    "items": {"type": "string", "enum": list(MODULES)},
                    "minItems": 1,
                    "maxItems": len(MODULES),
                    "description": t("tools.artifact_guide.modules"),
                }
            },
            "required": ["modules"],
            "additionalProperties": False,
        },
        run=_read_guide,
        category="artifacts",
    )

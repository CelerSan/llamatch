"""Structured cards (step 39a; comparison, e-mail and steps: step 39b): a quiz, a recipe, a
simple chart… the model *fills in* (a
JSON object) instead of drawing; the interface shows a component made for that JSON.

Two ways in, one engine:
- the show_card(kind, data) tool: llama.cpp constrains a tool call's arguments to their JSON
  schema, so the JSON is valid by construction;
- the `<card kind="quiz">{…}</card>` tag, for a model without reliable tools.

Either way the data is checked here (Pydantic, then coherence rules: the right answer is one of
the options, a chart has as many values as labels). A valid card is kept in the answer's text
in a form only Llamatch writes,

    [[card:quiz]]
    {"title": …}                 (one line of JSON, as checked)
    [[/card]]

and an invalid one is sent back once to the model with the exact error (step 36b). Past cards
go back to the model as `<card kind="quiz" title="…" />`, a form the parser drops if copied.
Never HTML from the model: the components draw text only.
"""

import html
import json
import re
from typing import Annotated, Any, Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationError

from llamatch.i18n import t
from llamatch.tools import Tool, ToolError

KINDS = ("quiz", "recipe", "chart", "comparison", "email", "steps")
MAX_CARD_CHARS = 30_000
TOOL_NAME = "show_card"
BLOCK = re.compile(r"\[\[card:(\w+)\]\]\n(.*?)\n\[\[/card\]\]", re.DOTALL)

Text = Annotated[str, Field(min_length=1, max_length=500)]
Title = Annotated[str, Field(min_length=1, max_length=120)]


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class QuizQuestion(_Strict):
    question: Text
    options: Annotated[
        list[Annotated[str, Field(min_length=1, max_length=200)]], Field(min_length=2, max_length=6)
    ]
    correct: Annotated[
        str, Field(min_length=1, max_length=200, description="One of the options, copied exactly.")
    ]
    explanation: Annotated[str, Field(max_length=1000)] | None = None


class Quiz(_Strict):
    title: Title
    questions: Annotated[list[QuizQuestion], Field(min_length=1, max_length=20)]


class Ingredient(_Strict):
    name: Annotated[str, Field(min_length=1, max_length=120)]
    quantity: Annotated[float, Field(gt=0, le=100_000)] | None = None
    unit: Annotated[str, Field(max_length=30)] | None = None


class RecipeStep(_Strict):
    text: Annotated[str, Field(min_length=1, max_length=1000)]
    minutes: Annotated[float, Field(gt=0, le=1440, description="A timer for this step.")] | None = (
        None
    )


class Recipe(_Strict):
    title: Title
    servings: Annotated[int, Field(ge=1, le=100)]
    ingredients: Annotated[list[Ingredient], Field(min_length=1, max_length=60)]
    steps: Annotated[list[RecipeStep], Field(min_length=1, max_length=40)]


class Point(_Strict):
    x: float
    y: float


class Series(_Strict):
    name: Annotated[str, Field(min_length=1, max_length=80)]
    values: Annotated[list[float], Field(max_length=200)] | None = None
    points: Annotated[list[Point], Field(max_length=500)] | None = None


class Chart(_Strict):
    title: Title
    type: Literal["bar", "line", "scatter"]
    labels: Annotated[list[Annotated[str, Field(max_length=80)]], Field(max_length=200)] | None = (
        None
    )
    series: Annotated[list[Series], Field(min_length=1, max_length=6)]
    x_label: Annotated[str, Field(max_length=80)] | None = None
    y_label: Annotated[str, Field(max_length=80)] | None = None


Short = Annotated[str, Field(min_length=1, max_length=80)]


class ComparedItem(_Strict):
    name: Short
    attributes: Annotated[
        # Plain keys: llama.cpp's grammar does not know propertyNames (checked below).
        dict[str, Annotated[str, Field(max_length=300)] | bool],
        Field(
            min_length=1,
            max_length=15,
            description="Same attribute names, in the same order, for every item; a text or "
            "yes (true) / no (false).",
        ),
    ]


class Comparison(_Strict):
    title: Title
    items: Annotated[list[ComparedItem], Field(min_length=2, max_length=8)]


class EmailVariant(_Strict):
    label: Annotated[str, Field(max_length=60, description="e.g. « Formel »")] | None = None
    subject: Annotated[str, Field(min_length=1, max_length=200)]
    body: Annotated[str, Field(min_length=1, max_length=6000)]


class Email(_Strict):
    title: Title
    variants: Annotated[list[EmailVariant], Field(min_length=1, max_length=3)]


class Step(_Strict):
    title: Annotated[str, Field(min_length=1, max_length=200)]
    text: Annotated[str, Field(max_length=2000)] | None = None


class Steps(_Strict):
    title: Title
    steps: Annotated[list[Step], Field(min_length=1, max_length=30)]


MODELS: dict[str, type[_Strict]] = {
    "quiz": Quiz,
    "recipe": Recipe,
    "chart": Chart,
    "comparison": Comparison,
    "email": Email,
    "steps": Steps,
}


def _path(location: tuple[int | str, ...]) -> str:
    out = ""
    for part in location:
        out += f"[{part}]" if isinstance(part, int) else (f".{part}" if out else str(part))
    return out


def _coherence(kind: str, card: BaseModel) -> list[str]:
    errors: list[str] = []
    if isinstance(card, Quiz):
        for i, q in enumerate(card.questions):
            if q.correct not in q.options:
                errors.append(t("cards.errors.correct_missing", path=f"questions[{i}].correct"))
            if len(set(q.options)) != len(q.options):
                errors.append(t("cards.errors.options_repeated", path=f"questions[{i}].options"))
    elif isinstance(card, Comparison):
        names = list(card.items[0].attributes)
        for i, item in enumerate(card.items):
            for name in item.attributes:
                if not name.strip() or len(name) > 80:
                    errors.append(t("cards.errors.attribute_name", path=f"items[{i}].attributes"))
        for i, item in enumerate(card.items[1:], start=1):
            if list(item.attributes) != names:
                errors.append(
                    t(
                        "cards.errors.attributes_differ",
                        path=f"items[{i}].attributes",
                        expected=", ".join(names),
                    )
                )
        if len({item.name for item in card.items}) != len(card.items):
            errors.append(t("cards.errors.items_repeated", path="items"))
    elif isinstance(card, Chart):
        if card.type == "scatter":
            for i, s in enumerate(card.series):
                if not s.points:
                    errors.append(t("cards.errors.points_missing", path=f"series[{i}].points"))
        else:
            labels = len(card.labels or [])
            if not labels:
                errors.append(t("cards.errors.labels_missing", path="labels"))
            for i, s in enumerate(card.series):
                count = len(s.values or [])
                if labels and count != labels:
                    errors.append(
                        t(
                            "cards.errors.values_count",
                            path=f"series[{i}].values",
                            count=count,
                            labels=labels,
                        )
                    )
    return errors


def check(kind: str | None, data: Any) -> tuple[dict[str, Any] | None, str | None]:
    """The card's data as checked (None if wrong) and the error (None if right): every error
    found, each with where it is (e.g. `questions[2].correct`), the first ones only."""
    if kind not in MODELS:
        return None, t("cards.errors.kind", kind=kind or "", kinds=", ".join(KINDS))
    if not isinstance(data, dict):
        return None, t("cards.errors.not_object")
    try:
        card = MODELS[kind].model_validate(data)
    except ValidationError as exc:
        errors = [f"{_path(e['loc']) or kind}: {e['msg']}" for e in exc.errors()]
        return None, "; ".join(errors[:5])
    errors = _coherence(kind, card)
    if errors:
        return None, "; ".join(errors[:5])
    return card.model_dump(exclude_none=True), None


def parse(text: str) -> tuple[Any, str | None]:
    """The JSON a tag holds (a code block around it is accepted)."""
    body = text.strip()
    fenced = re.fullmatch(r"```\w*\n(.*?)\n?```", body, re.DOTALL)
    if fenced:
        body = fenced.group(1).strip()
    try:
        return json.loads(body), None
    except json.JSONDecodeError as exc:
        return None, t("cards.errors.json", line=exc.lineno, column=exc.colno, error=exc.msg)


def block(kind: str, data: dict[str, Any]) -> str:
    """The card as kept in the answer's text (one line of JSON: it cannot end the block)."""
    return f"\n\n[[card:{kind}]]\n{json.dumps(data, ensure_ascii=False)}\n[[/card]]\n\n"


def title_of(data: Any, kind: str) -> str:
    if isinstance(data, dict) and isinstance(data.get("title"), str) and data["title"].strip():
        return data["title"].strip()[:120]
    return t(f"cards.kinds.{kind}") if kind in KINDS else t("cards.kinds.card")


def for_model(text: str) -> str:
    """An answer as sent back to the model: each card becomes `<card kind="…" title="…" />`."""

    def one(m: re.Match[str]) -> str:
        try:
            title = title_of(json.loads(m.group(2)), m.group(1))
        except json.JSONDecodeError:
            title = m.group(1)
        return f'<card kind="{m.group(1)}" title="{html.escape(title, quote=True)}" />'

    return BLOCK.sub(one, text)


# --- the show_card tool ---------------------------------------------------------------------


def _schema() -> dict[str, Any]:
    """The tool's arguments: the kind, and data matching one of the kinds' schemas (their
    definitions gathered at the top, as llama.cpp's grammar needs them)."""
    definitions: dict[str, Any] = {}
    shapes = []
    for model in MODELS.values():
        schema = model.model_json_schema(ref_template="#/$defs/{model}")
        definitions.update(schema.pop("$defs", {}))
        definitions[model.__name__] = schema
        shapes.append({"$ref": f"#/$defs/{model.__name__}"})
    return {
        "type": "object",
        "properties": {
            "kind": {"type": "string", "enum": list(KINDS)},
            "data": {"anyOf": shapes},
        },
        "required": ["kind", "data"],
        "additionalProperties": False,
        "$defs": definitions,
    }


async def _show(arguments: dict[str, Any]) -> str:
    _, error = check(arguments.get("kind"), arguments.get("data"))
    if error:
        raise ToolError(t("cards.tool_invalid", error=error))
    return "The card is shown to the user, in your answer. Do not repeat its content."


def answer_texts(content: str, meta: dict[str, Any] | None) -> list[str]:
    """An answer's texts in the order they are shown: the text of each tool round (a card the
    show_card tool showed may be there), then the final text. Cards are numbered across them."""
    rounds = (meta or {}).get("tool_rounds") or []
    return [r.get("content") or "" for r in rounds if isinstance(r, dict)] + [content]


def steps_count(texts: list[str], index: int) -> int | None:
    """How many steps the `index`-th card of an answer has (None: no such steps card)."""
    found = (m for text in texts for m in BLOCK.finditer(text))
    for i, m in enumerate(found):
        if i == index:
            if m.group(1) != "steps":
                return None
            try:
                return len(json.loads(m.group(2))["steps"])
            except (json.JSONDecodeError, KeyError, TypeError):
                return None
    return None


def card_tool() -> Tool:
    """show_card: shows a quiz, a recipe, a chart, a comparison, an e-mail or steps. Runs
    without asking by default (it only shows what the model wrote); an administrator can
    change that."""
    return Tool(
        name=TOOL_NAME,
        description=t("tools.show_card.description"),
        parameters=_schema(),
        run=_show,
        category="cards",
    )


def tool_block(arguments_text: str) -> str | None:
    """The card a successful show_card call shows, in the answer's form."""
    try:
        arguments = json.loads(arguments_text)
    except json.JSONDecodeError:
        return None
    if not isinstance(arguments, dict):
        return None
    data, error = check(arguments.get("kind"), arguments.get("data"))
    return None if data is None or error else block(arguments["kind"], data)

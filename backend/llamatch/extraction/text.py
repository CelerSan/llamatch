"""Plain text and source code files: recognised from their content (not their name), decoded
whatever their encoding (UTF-8, UTF-16/32 with a BOM, Windows-1252), newlines normalised."""

import codecs
from pathlib import PurePath

# Extension → (media type stored, language of the Markdown code block sent to the model).
TEXT_TYPES: dict[str, tuple[str, str]] = {
    ".txt": ("text/plain", ""),
    ".text": ("text/plain", ""),
    ".log": ("text/plain", ""),
    ".md": ("text/markdown", "markdown"),
    ".markdown": ("text/markdown", "markdown"),
    ".rst": ("text/x-rst", "rst"),
    ".csv": ("text/csv", "csv"),
    ".tsv": ("text/tab-separated-values", "tsv"),
    ".json": ("application/json", "json"),
    ".jsonl": ("application/jsonl", "json"),
    ".yaml": ("application/yaml", "yaml"),
    ".yml": ("application/yaml", "yaml"),
    ".toml": ("application/toml", "toml"),
    ".ini": ("text/plain", "ini"),
    ".cfg": ("text/plain", "ini"),
    ".conf": ("text/plain", ""),
    ".env": ("text/plain", "bash"),
    ".xml": ("application/xml", "xml"),
    ".svg": ("image/svg+xml", "xml"),
    ".html": ("text/html", "html"),
    ".htm": ("text/html", "html"),
    ".css": ("text/css", "css"),
    ".scss": ("text/x-scss", "scss"),
    ".js": ("text/javascript", "javascript"),
    ".mjs": ("text/javascript", "javascript"),
    ".cjs": ("text/javascript", "javascript"),
    ".jsx": ("text/javascript", "jsx"),
    ".ts": ("text/x-typescript", "typescript"),
    ".tsx": ("text/x-typescript", "tsx"),
    ".py": ("text/x-python", "python"),
    ".ipynb": ("application/x-ipynb+json", "json"),
    ".sh": ("text/x-shellscript", "bash"),
    ".bash": ("text/x-shellscript", "bash"),
    ".zsh": ("text/x-shellscript", "bash"),
    ".fish": ("text/x-shellscript", "fish"),
    ".ps1": ("text/x-powershell", "powershell"),
    ".bat": ("text/x-bat", "bat"),
    ".c": ("text/x-c", "c"),
    ".h": ("text/x-c", "c"),
    ".cpp": ("text/x-c++", "cpp"),
    ".cc": ("text/x-c++", "cpp"),
    ".hpp": ("text/x-c++", "cpp"),
    ".cs": ("text/x-csharp", "csharp"),
    ".java": ("text/x-java", "java"),
    ".kt": ("text/x-kotlin", "kotlin"),
    ".go": ("text/x-go", "go"),
    ".rs": ("text/x-rust", "rust"),
    ".rb": ("text/x-ruby", "ruby"),
    ".php": ("text/x-php", "php"),
    ".swift": ("text/x-swift", "swift"),
    ".lua": ("text/x-lua", "lua"),
    ".r": ("text/x-r", "r"),
    ".sql": ("application/sql", "sql"),
    ".tex": ("text/x-tex", "latex"),
    ".dockerfile": ("text/plain", "dockerfile"),
    ".makefile": ("text/plain", "makefile"),
    ".vue": ("text/plain", "vue"),
    ".svelte": ("text/plain", "svelte"),
}
# Files known by their whole name.
NAMED: dict[str, tuple[str, str]] = {
    "dockerfile": ("text/plain", "dockerfile"),
    "makefile": ("text/plain", "makefile"),
    "readme": ("text/plain", ""),
    "license": ("text/plain", ""),
}
PLAIN = ("text/plain", "")

_BOMS = (
    (codecs.BOM_UTF32_LE, "utf-32"),
    (codecs.BOM_UTF32_BE, "utf-32"),
    (codecs.BOM_UTF8, "utf-8-sig"),
    (codecs.BOM_UTF16_LE, "utf-16"),
    (codecs.BOM_UTF16_BE, "utf-16"),
)
# Control characters that do appear in real text files.
_ALLOWED_CONTROLS = {"\t", "\n", "\r", "\f", "\v", "\b", "\x1b"}


def type_of(filename: str) -> tuple[str, str]:
    """(media type, code block language) from the file's name; plain text if unknown."""
    path = PurePath(filename.lower())
    return TEXT_TYPES.get(path.suffix) or NAMED.get(path.stem if not path.suffix else "") or PLAIN


def decode_text(data: bytes) -> str | None:
    """The file's text, or None when it is not a text file (binary content)."""
    for bom, encoding in _BOMS:
        if data.startswith(bom):
            try:
                return _normalise(data.decode(encoding))
            except UnicodeDecodeError:
                return None
    if b"\x00" in data[:65536]:
        return None  # binary (or UTF-16 without BOM, rare enough to refuse)
    try:
        text = data.decode("utf-8")
    except UnicodeDecodeError:
        text = data.decode("cp1252", errors="replace")
        if text.count("�") > max(8, len(text) // 200):
            return None
    sample = text[:65536]
    controls = sum(1 for ch in sample if ord(ch) < 32 and ch not in _ALLOWED_CONTROLS)
    if controls > max(4, len(sample) // 1000):
        return None
    return _normalise(text)


def _normalise(text: str) -> str:
    return text.replace("\r\n", "\n").replace("\r", "\n")

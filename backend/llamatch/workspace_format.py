"""The file of an exported workspace (step 66): a ZIP archive, version 1.

    workspace.json            this manifest: settings, personas, and the list of what follows
    conversations/0001.json   each one is an ordinary conversation export (export.py)
    personas/0001.webp        pictures
    documents/0001.txt        text of the documents (Llamatch does not keep their original file)

No key, address of a server, or account data: providers and servers are only named. What is read
from such a file is never trusted (imports.py): every field is checked here."""

from typing import Annotated, Literal

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field

from llamatch.passages import MAX_SIZE, MIN_SIZE
from llamatch.tools.approval import ToolMode

WORKSPACE_VERSION = 1
MANIFEST = "workspace.json"
CONVERSATION_SWITCHES = ("artifacts", "visuals", "cards", "documents", "mcp", "autofix")

Name = Annotated[str, Field(min_length=1, max_length=100)]
Prompt = Annotated[str, Field(max_length=100_000)]
Model = Annotated[str, Field(min_length=1, max_length=300)]
ToolName = Annotated[str, Field(min_length=1, max_length=64)]
ToolNames = Annotated[list[ToolName], Field(max_length=500)]
ToolModes = Annotated[dict[ToolName, ToolMode], Field(max_length=500)]
Key = Annotated[str, Field(pattern=r"^[A-Za-z0-9]{1,32}$")]  # local to the file


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class ModelName(Strict):
    provider_name: Name | None
    model: Model


class DocumentSearch(Strict):
    """document_settings.DocumentSettings, with names instead of numbers."""

    engine: Literal["local", "provider", "api", "none"]
    source_name: Name | None = None  # of the provider or of the embeddings server
    model: Model | None = None
    chunk_size: int = Field(ge=MIN_SIZE, le=MAX_SIZE)
    chunk_overlap: int = Field(ge=0, le=MAX_SIZE // 2)
    results: int = Field(ge=1, le=20)
    min_score: float = Field(ge=0, le=1)
    use: Literal["auto", "tool"]


class WorkspaceSettings(Strict):
    name: Name
    icon: str = Field(pattern=r"^[a-z0-9-]{1,40}$")
    instructions: Prompt | None
    default_model: ModelName | None
    default_persona: Key | None
    switches: dict[Literal["artifacts", "visuals", "cards", "documents", "mcp"], bool]
    allowed_tools: ToolNames | None
    tool_modes: ToolModes
    document_search: DocumentSearch | None  # None: never chosen


class ExportedPersona(Strict):
    id: Key
    name: Name
    picture: str | None  # file of the archive
    model: ModelName
    system_prompt: Prompt | None
    temperature: float | None = Field(ge=0, le=2)
    top_p: float | None = Field(gt=0, le=1)
    max_tokens: int | None = Field(ge=1, le=1_000_000)
    allowed_tools: ToolNames | None
    tool_modes: ToolModes


class Transcript(Strict):
    """What was said in an attached recording or video (the conversation export has only the
    file itself)."""

    message_id: int
    position: int = Field(ge=0)  # among the attachments of the message
    text: str


class ExportedConversation(Strict):
    """What a conversation export does not say."""

    file: str
    persona: Key | None
    last_model: ModelName | None
    reasoning_level: Literal["off", "low", "medium", "high"] | None
    title_is_auto: bool
    pinned: bool = False  # step 69; absent from older files
    switches: dict[Literal[CONVERSATION_SWITCHES], bool]
    transcripts: list[Transcript]


class ExportedDocument(Strict):
    id: Key
    file: str
    name: str = Field(min_length=1, max_length=300)
    path: str | None = Field(max_length=1000)
    url: str | None = Field(max_length=2000)
    mime_type: str | None = Field(max_length=100, pattern=r"^[a-z]+/[a-z0-9.+-]+$")
    size: int = Field(ge=0, le=2**53)
    hash: str = Field(pattern=r"^[0-9a-f]{64}$")
    created_at: AwareDatetime
    updated_at: AwareDatetime


class Manifest(Strict):
    llamatch_workspace_version: Literal[1] = WORKSPACE_VERSION
    exported_at: AwareDatetime
    workspace: WorkspaceSettings
    personas: list[ExportedPersona]
    conversations: list[ExportedConversation]
    documents: list[ExportedDocument]

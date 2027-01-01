"""Database tables. Every model must be imported here so Alembic sees it."""

import secrets
import string
from datetime import UTC, datetime
from enum import StrEnum
from typing import Any

from sqlalchemy import JSON, Column, String, Text, UniqueConstraint
from sqlmodel import Field, SQLModel


def utc_now() -> datetime:
    return datetime.now(UTC)


PUBLIC_ID_ALPHABET = string.ascii_letters + string.digits
PUBLIC_ID_LENGTH = 12


def new_public_id() -> str:
    """Public id of a conversation or an account (step 33a): 12 letters and digits drawn by a
    secure generator (62^12, about 3·10^21 values: neither guessable nor colliding). Shown in
    addresses and in the API instead of the internal number, which would tell how many exist."""
    return "".join(secrets.choice(PUBLIC_ID_ALPHABET) for _ in range(PUBLIC_ID_LENGTH))


class AppMeta(SQLModel, table=True):
    """Key/value store for application metadata (e.g. the schema version)."""

    __tablename__ = "app_meta"

    key: str = Field(primary_key=True, max_length=100)
    value: str


class Role(StrEnum):
    ADMIN = "admin"
    USER = "user"
    PENDING = "pending"  # signed up, waiting for an administrator's approval


class User(SQLModel, table=True):
    __tablename__ = "users"

    id: int | None = Field(default=None, primary_key=True)
    # Shown instead of `id` (step 33a); `id` stays for the links between tables.
    # Nullable in the database only (adding it without rebuilding the table); always set.
    public_id: str = Field(
        default_factory=new_public_id,
        max_length=PUBLIC_ID_LENGTH,
        unique=True,
        index=True,
        nullable=True,
    )
    username: str = Field(max_length=32)  # as typed by the user, for display
    # Lowercased username: guarantees case-insensitive uniqueness.
    username_key: str = Field(max_length=32, unique=True, index=True)
    display_name: str = Field(max_length=100)
    email: str | None = Field(default=None, max_length=254)
    password_hash: str
    role: str = Field(default=Role.USER, max_length=16)
    is_active: bool = True
    # Set by an administrator's password reset: the user must choose a new password.
    must_change_password: bool = False
    created_at: datetime = Field(default_factory=utc_now)
    last_login_at: datetime | None = None


class UserSession(SQLModel, table=True):
    """A login session. Only the SHA-256 of the token is stored, never the token itself."""

    __tablename__ = "sessions"

    id: int | None = Field(default=None, primary_key=True)
    user_id: int = Field(foreign_key="users.id", index=True, ondelete="CASCADE")
    token_hash: str = Field(max_length=64, unique=True, index=True)
    created_at: datetime = Field(default_factory=utc_now)
    expires_at: datetime
    last_seen_at: datetime = Field(default_factory=utc_now)
    ip: str | None = Field(default=None, max_length=45)
    user_agent: str | None = Field(default=None, max_length=300)


class AppSetting(SQLModel, table=True):
    """Machine-wide settings (key → JSON value), e.g. the registration mode."""

    __tablename__ = "app_settings"

    key: str = Field(primary_key=True, max_length=100)
    value: str  # JSON
    updated_at: datetime = Field(default_factory=utc_now)


class AuditLog(SQLModel, table=True):
    """Administration journal: who did what to which account, and when."""

    __tablename__ = "audit_log"

    id: int | None = Field(default=None, primary_key=True)
    created_at: datetime = Field(default_factory=utc_now, index=True)
    actor_id: int | None = Field(default=None, foreign_key="users.id", ondelete="SET NULL")
    actor_username: str | None = Field(default=None, max_length=32)
    action: str = Field(max_length=50)
    # The target account may be deleted later: its username is kept as a snapshot.
    target_user_id: int | None = Field(default=None)
    target_username: str | None = Field(default=None, max_length=32)
    details: str | None = None  # JSON


class ProviderType(StrEnum):
    OPENAI_COMPATIBLE = "openai_compatible"
    ANTHROPIC = "anthropic"  # Messages API (step 30)
    GOOGLE = "google"  # Gemini API (step 30)


class Provider(SQLModel, table=True):
    """An LLM provider (machine setting, managed by administrators)."""

    __tablename__ = "providers"

    id: int | None = Field(default=None, primary_key=True)
    name: str = Field(max_length=100)
    type: str = Field(default=ProviderType.OPENAI_COMPATIBLE, max_length=32)
    base_url: str = Field(max_length=500)
    # Fernet token; the plain key is never stored.
    api_key_encrypted: str | None = None
    # Last 4 characters of the key, shown to recognise it (never the whole key).
    api_key_last4: str | None = Field(default=None, max_length=4)
    enabled: bool = True
    created_at: datetime = Field(default_factory=utc_now)
    updated_at: datetime = Field(default_factory=utc_now)


class EmbeddingServer(SQLModel, table=True):
    """A server that only computes embeddings (machine setting, managed by administrators).
    Apart from the providers: its model never shows up among those one can talk to."""

    __tablename__ = "embedding_servers"
    __table_args__ = {"sqlite_autoincrement": True}  # noqa: RUF012 - an id is never used again

    id: int | None = Field(default=None, primary_key=True)
    name: str = Field(max_length=100)
    base_url: str = Field(max_length=500)
    model: str = Field(max_length=300)
    api_key_encrypted: str | None = None
    api_key_last4: str | None = Field(default=None, max_length=4)
    created_at: datetime = Field(default_factory=utc_now)


class ModelVisibility(StrEnum):
    ALL = "all"  # every logged-in user (default when no row exists)
    ADMINS = "admins"  # administrators only
    # Not offered in the model picker; conversations already using it keep working.
    HIDDEN = "hidden"


class ModelAccess(SQLModel, table=True):
    """Who may use a model of a provider (like Open WebUI's model access control)."""

    __tablename__ = "model_access"
    __table_args__ = (UniqueConstraint("provider_id", "model_id"),)

    id: int | None = Field(default=None, primary_key=True)
    provider_id: int = Field(foreign_key="providers.id", index=True, ondelete="CASCADE")
    model_id: str = Field(max_length=300)
    visibility: str = Field(default=ModelVisibility.ALL, max_length=16)


class Workspace(SQLModel, table=True):
    """A user's space grouping conversations and settings (step 40)."""

    __tablename__ = "workspaces"

    id: int | None = Field(default=None, primary_key=True)
    public_id: str = Field(
        default_factory=new_public_id, max_length=PUBLIC_ID_LENGTH, unique=True, index=True
    )
    user_id: int = Field(foreign_key="users.id", index=True, ondelete="CASCADE")
    name: str = Field(max_length=100)
    icon: str = Field(max_length=40)  # name of a Lucide icon
    # Added to the system prompt of all its conversations, after the model's own.
    instructions: str | None = Field(default=None, sa_column=Column(Text, nullable=True))
    # Model offered to its new conversations (used by the interface, step 41).
    default_provider_id: int | None = Field(
        default=None, foreign_key="providers.id", ondelete="SET NULL"
    )
    default_model: str | None = Field(default=None, max_length=300)
    # Persona of its new conversations (step 42). No foreign key: the two tables would depend on
    # each other; llamatch/personas.py clears it.
    default_persona_id: int | None = None
    settings: dict[str, Any] = Field(default_factory=dict, sa_column=Column(JSON, nullable=False))
    created_at: datetime = Field(default_factory=utc_now)
    updated_at: datetime = Field(default_factory=utc_now)


class Persona(SQLModel, table=True):
    """A reusable character of a user, built on a model (step 42, llamatch/personas.py).
    Empty settings are those of the model."""

    __tablename__ = "personas"

    id: int | None = Field(default=None, primary_key=True)
    public_id: str = Field(
        default_factory=new_public_id, max_length=PUBLIC_ID_LENGTH, unique=True, index=True
    )
    user_id: int = Field(foreign_key="users.id", index=True, ondelete="CASCADE")
    # Offered in this workspace only, and deleted with it; null: in all of them.
    workspace_id: int | None = Field(
        default=None, foreign_key="workspaces.id", index=True, ondelete="CASCADE"
    )
    name: str = Field(max_length=100)
    # File name in data/uploads/avatars/.
    avatar: str | None = Field(default=None, max_length=100)
    provider_id: int | None = Field(default=None, foreign_key="providers.id", ondelete="SET NULL")
    model: str = Field(max_length=300)
    system_prompt: str | None = Field(default=None, sa_column=Column(Text, nullable=True))
    temperature: float | None = None
    top_p: float | None = None
    max_tokens: int | None = None
    # Step 60: the only tools it may use (null: all of them), and its own approval modes.
    allowed_tools: list[str] | None = Field(default=None, sa_column=Column(JSON, nullable=True))
    tool_modes: dict[str, Any] | None = Field(default=None, sa_column=Column(JSON, nullable=True))
    created_at: datetime = Field(default_factory=utc_now)
    updated_at: datetime = Field(default_factory=utc_now)


class Command(SQLModel, table=True):
    """Instructions a user calls by starting a message with "/name" (step 62,
    llamatch/commands.py)."""

    __tablename__ = "commands"
    __table_args__ = (UniqueConstraint("user_id", "name", name="uq_commands_user_name"),)

    id: int | None = Field(default=None, primary_key=True)
    public_id: str = Field(
        default_factory=new_public_id, max_length=PUBLIC_ID_LENGTH, unique=True, index=True
    )
    user_id: int = Field(foreign_key="users.id", index=True, ondelete="CASCADE")
    name: str = Field(max_length=40)  # lower case letters, digits and hyphens
    description: str = Field(default="", max_length=200)
    instructions: str = Field(default="", sa_column=Column(Text, nullable=False))
    created_at: datetime = Field(default_factory=utc_now)
    updated_at: datetime = Field(default_factory=utc_now)


class DocumentStatus(StrEnum):
    PENDING = "pending"  # waiting to be read, or being read
    DONE = "done"
    ERROR = "error"


class Document(SQLModel, table=True):
    """A document of a workspace (step 44, llamatch/documents.py): a file or a web page, whose
    text is kept in data/documents/. All the conversations of the workspace can use it."""

    __tablename__ = "documents"
    # The same content only once in a workspace.
    __table_args__ = (UniqueConstraint("workspace_id", "hash", name="uq_documents_content"),)

    id: int | None = Field(default=None, primary_key=True)
    public_id: str = Field(
        default_factory=new_public_id, max_length=PUBLIC_ID_LENGTH, unique=True, index=True
    )
    user_id: int = Field(foreign_key="users.id", index=True, ondelete="CASCADE")
    workspace_id: int = Field(foreign_key="workspaces.id", index=True, ondelete="CASCADE")
    name: str = Field(max_length=300)  # file name, or title of the page
    path: str | None = Field(default=None, max_length=1000)  # place in an imported folder
    url: str | None = Field(default=None, max_length=2000)  # web pages only
    mime_type: str | None = Field(default=None, max_length=100)  # known once read
    size: int = 0  # bytes of the file or page
    # SHA-256 of the file's content; of the address for a web page (its content changes).
    hash: str = Field(max_length=64)
    storage_name: str = Field(max_length=100)  # in data/documents/<user_id>/
    status: DocumentStatus = Field(
        default=DocumentStatus.PENDING, sa_column=Column(String(20), nullable=False, index=True)
    )
    # Why it could not be read; with status "done", why its last refresh failed.
    error: str | None = Field(default=None, sa_column=Column(Text, nullable=True))
    chars: int = 0  # length of its text
    # Passages it is cut into (step 45), and how many already have their vector.
    passages: int = 0
    indexed: int = 0
    # Embedding model and cutting used (DocumentSettings.index_key); None: not indexed.
    index_key: str | None = Field(default=None, max_length=400)
    created_at: datetime = Field(default_factory=utc_now)
    updated_at: datetime = Field(default_factory=utc_now)


class Conversation(SQLModel, table=True):
    """A user's conversation. Its messages form a tree (see llamatch/conversations.py)."""

    __tablename__ = "conversations"

    id: int | None = Field(default=None, primary_key=True)
    # Shown instead of `id` in addresses and in the API (step 33a).
    # Nullable in the database only (adding it without rebuilding the table); always set.
    public_id: str = Field(
        default_factory=new_public_id,
        max_length=PUBLIC_ID_LENGTH,
        unique=True,
        index=True,
        nullable=True,
    )
    user_id: int = Field(foreign_key="users.id", index=True, ondelete="CASCADE")
    # The workspace of the same user it belongs to (step 40); deleted with it.
    workspace_id: int = Field(foreign_key="workspaces.id", index=True, ondelete="CASCADE")
    title: str = Field(max_length=200)
    # The title may still be replaced by one written by the model (after the first answer);
    # false once it was generated, or chosen by the user.
    title_is_auto: bool = Field(default=False, sa_column_kwargs={"server_default": "0"})
    # Last message of the branch being shown. No foreign key on purpose (it would make the
    # two tables depend on each other); the code checks it belongs to the conversation.
    current_leaf_id: int | None = None
    # Model of the last message sent (offered again when the conversation is reopened).
    last_provider_id: int | None = Field(
        default=None, foreign_key="providers.id", ondelete="SET NULL"
    )
    last_model: str | None = Field(default=None, max_length=300)
    # Persona that answers (step 42); null: the model itself.
    persona_id: int | None = Field(default=None, foreign_key="personas.id", ondelete="SET NULL")
    # Tools the user chose « Toujours autoriser dans cette conversation » for (step 32b).
    allowed_tools: list[str] | None = Field(default=None, sa_column=Column(JSON, nullable=True))
    # « Outils MCP » switch of the composer (step 32c): MCP tools offered in this conversation.
    mcp_enabled: bool = Field(default=False, sa_column_kwargs={"server_default": "0"})
    # Reasoning level chosen in the composer: off | low | medium | high; null = automatic.
    reasoning_level: str | None = Field(default=None, max_length=8)
    # Artifacts (step 34): the model is told how to write them, and they are detected in its
    # answers. On by default.
    artifacts_enabled: bool = Field(default=True, sa_column_kwargs={"server_default": "1"})
    # Visuals (step 36a): diagrams and widgets drawn in the answer. On by default.
    visuals_enabled: bool = Field(default=True, sa_column_kwargs={"server_default": "1"})
    # Structured cards (step 39a): quiz, recipe, chart filled in by the model. On by default.
    cards_enabled: bool = Field(default=True, sa_column_kwargs={"server_default": "1"})
    # The workspace's documents (step 48): searched for each answer. On by default.
    documents_enabled: bool = Field(default=True, sa_column_kwargs={"server_default": "1"})
    # Automatic correction of artifacts that cannot be shown (step 36b). On by default.
    autofix_enabled: bool = Field(default=True, sa_column_kwargs={"server_default": "1"})
    # Kept at the top of its workspace's list (step 69).
    pinned: bool = Field(default=False, sa_column_kwargs={"server_default": "0"})
    created_at: datetime = Field(default_factory=utc_now)
    # Last activity (a new message); renaming does not change it.
    updated_at: datetime = Field(default_factory=utc_now, index=True)


class MessageRole(StrEnum):
    SYSTEM = "system"
    USER = "user"
    ASSISTANT = "assistant"


class MessageStatus(StrEnum):
    COMPLETE = "complete"
    STREAMING = "streaming"
    INTERRUPTED = "interrupted"
    ERROR = "error"


class Message(SQLModel, table=True):
    """A node of a conversation tree. Messages sharing a parent are variants (branches)."""

    __tablename__ = "messages"

    id: int | None = Field(default=None, primary_key=True)
    conversation_id: int = Field(foreign_key="conversations.id", index=True, ondelete="CASCADE")
    # None for a first message (several first messages = edited first question).
    parent_id: int | None = Field(
        default=None, foreign_key="messages.id", index=True, ondelete="CASCADE"
    )
    role: str = Field(max_length=16)
    content: str = ""
    reasoning: str | None = None
    # The provider may be deleted later: the model name is kept as a snapshot.
    provider_id: int | None = Field(default=None, foreign_key="providers.id", ondelete="SET NULL")
    model: str | None = Field(default=None, max_length=300)
    status: str = Field(default=MessageStatus.COMPLETE, max_length=16)
    # Durations, token counts… ("metadata" is a reserved name in SQLAlchemy).
    meta: dict[str, Any] = Field(default_factory=dict, sa_column=Column(JSON, nullable=False))
    created_at: datetime = Field(default_factory=utc_now)
    updated_at: datetime = Field(default_factory=utc_now)


class ModelSettings(SQLModel, table=True):
    """Default generation settings of a model (machine setting, administrators).
    A null value means "the server's own default" (nothing is sent)."""

    __tablename__ = "model_settings"
    __table_args__ = (UniqueConstraint("provider_id", "model_id"),)

    id: int | None = Field(default=None, primary_key=True)
    provider_id: int = Field(foreign_key="providers.id", index=True, ondelete="CASCADE")
    model_id: str = Field(max_length=300)
    temperature: float | None = None
    top_p: float | None = None
    max_context: int | None = None  # tokens; older messages are left out beyond it
    max_tokens: int | None = None  # longest answer, in tokens
    system_prompt: str | None = None
    # Send the model's past reasoning back with the history (off when null).
    include_reasoning: bool | None = None
    # What the model reads: null = automatic (what its server announces), true / false =
    # set by an administrator (when the server says nothing, or says it wrong).
    supports_vision: bool | None = None
    supports_video: bool | None = None
    supports_audio: bool | None = None
    # Audio files sent to this model: "local", "api" or "off"; null = the machine-wide choice
    # (Administration > Audio et vidéo).
    transcription: str | None = Field(default=None, max_length=10)
    # Images, sounds and videos of older messages: "last" (only the last message with media
    # sends them again) or "all"; null = the machine-wide choice.
    media_history: str | None = Field(default=None, max_length=10)
    # Anthropic and Google: tokens the model may use to reason before answering (null: no
    # reasoning asked). Never sent to OpenAI-compatible servers.
    thinking_budget: int | None = None
    # Tools (function calling, step 32a) offered to this model: null = no. Only for
    # OpenAI-compatible providers.
    tools_enabled: bool | None = None
    # Tools taken away from this model, for everyone (null: every tool is attributed).
    excluded_tools: list[str] | None = Field(default=None, sa_column=Column(JSON, nullable=True))
    updated_at: datetime = Field(default_factory=utc_now)


class UserModelSettings(SQLModel, table=True):
    """A user's own settings for a model, for their conversations (personal data)."""

    __tablename__ = "user_model_settings"
    __table_args__ = (UniqueConstraint("user_id", "provider_id", "model_id"),)

    id: int | None = Field(default=None, primary_key=True)
    user_id: int = Field(foreign_key="users.id", index=True, ondelete="CASCADE")
    provider_id: int = Field(foreign_key="providers.id", ondelete="CASCADE")
    model_id: str = Field(max_length=300)
    temperature: float | None = None
    system_prompt: str | None = None
    # Tools this user takes away from the model, for their conversations (null: none).
    excluded_tools: list[str] | None = Field(default=None, sa_column=Column(JSON, nullable=True))
    updated_at: datetime = Field(default_factory=utc_now)


class ThemeChoice(StrEnum):
    LIGHT = "light"
    DARK = "dark"
    SYSTEM = "system"  # follow the device


class UserPreferences(SQLModel, table=True):
    """A user's interface preferences (personal data, deleted with the account)."""

    __tablename__ = "user_preferences"

    user_id: int = Field(primary_key=True, foreign_key="users.id", ondelete="CASCADE")
    theme: str = Field(default=ThemeChoice.SYSTEM, max_length=16)
    # "auto" (the browser's language) or a code of locales/ (step 33e).
    language: str = Field(
        default="auto", max_length=16, sa_column_kwargs={"server_default": "auto"}
    )
    # A dictated message is sent as soon as it is transcribed (step 65).
    dictation_send: bool = Field(default=False, sa_column_kwargs={"server_default": "0"})
    updated_at: datetime = Field(default_factory=utc_now)


class Attachment(SQLModel, table=True):
    """An image sent with a message (personal data). The file lives in
    data/uploads/<user_id>/<storage_name>; it is removed once no attachment refers to it."""

    __tablename__ = "attachments"

    id: int | None = Field(default=None, primary_key=True)
    user_id: int = Field(foreign_key="users.id", index=True, ondelete="CASCADE")
    # Null between the upload and the sending of the message.
    message_id: int | None = Field(
        default=None, foreign_key="messages.id", index=True, ondelete="CASCADE"
    )
    filename: str = Field(max_length=200)  # as chosen by the user, for display
    mime_type: str = Field(max_length=100)  # checked from the file's content
    size: int  # bytes
    storage_name: str = Field(max_length=100)
    created_at: datetime = Field(default_factory=utc_now)


class McpServer(SQLModel, table=True):
    """An MCP server (step 32c), set by an administrator. HTTP servers (url) are used in the
    chat; stdio servers (command) are kept but not supported. Headers and environment variables are
    encrypted together in `secrets` (JSON {"headers": {...}, "env": {...}}): never shown again,
    never logged, never exported."""

    __tablename__ = "mcp_servers"

    id: int | None = Field(default=None, primary_key=True)
    name: str = Field(max_length=60, unique=True)
    transport: str = Field(default="auto", max_length=20)  # auto | streamable_http | sse
    url: str | None = Field(default=None, max_length=2000)
    command: str | None = Field(default=None, max_length=500)
    args: list[str] | None = Field(default=None, sa_column=Column(JSON, nullable=True))
    secrets: str | None = Field(default=None, sa_column=Column(Text, nullable=True))
    enabled: bool = Field(default=True, sa_column_kwargs={"server_default": "1"})
    # What « Tester » found: the transport and the address that answered.
    detected_transport: str | None = Field(default=None, max_length=20)
    detected_url: str | None = Field(default=None, max_length=2000)
    # Its tools, as listed at the last test: [{"name", "description", "input_schema"}].
    tools: list[dict[str, Any]] | None = Field(default=None, sa_column=Column(JSON, nullable=True))
    disabled_tools: list[str] | None = Field(default=None, sa_column=Column(JSON, nullable=True))
    # Last errors, newest first: [{"at": iso date, "message": text}].
    errors: list[dict[str, Any]] | None = Field(default=None, sa_column=Column(JSON, nullable=True))
    tools_updated_at: datetime | None = None
    created_at: datetime = Field(default_factory=utc_now)
    updated_at: datetime = Field(default_factory=utc_now)


class ArtifactType(StrEnum):
    """Kinds of artifacts (step 33); how each is shown comes with steps 35 to 37."""

    HTML = "html"
    SVG = "svg"
    MERMAID = "mermaid"
    CHARTJS = "chartjs"
    VEGALITE = "vegalite"
    REACT = "react"
    TABLE = "table"
    MARKDOWN = "markdown"
    CODE = "code"


class ArtifactAuthor(StrEnum):
    LLM = "llm"  # written by the model, in the answer `message_id`
    USER = "user"  # written or edited by the user


class Artifact(SQLModel, table=True):
    """A versioned document attached to a conversation (step 33): a page, a chart, a table…
    Its id is short and readable ("art_a1b2c3"), so the model can refer to it. The content is
    in its versions (ArtifactVersion), numbered 1, 2, 3… without gaps."""

    __tablename__ = "artifacts"

    id: str = Field(primary_key=True, max_length=16)
    user_id: int = Field(foreign_key="users.id", index=True, ondelete="CASCADE")
    conversation_id: int = Field(foreign_key="conversations.id", index=True, ondelete="CASCADE")
    type: str = Field(max_length=16)
    title: str = Field(max_length=200)
    created_at: datetime = Field(default_factory=utc_now)
    # Date of the latest version (or of a new title).
    updated_at: datetime = Field(default_factory=utc_now)


class ArtifactVersion(SQLModel, table=True):
    """One version of an artifact. Never changed once written: an edit adds a version."""

    __tablename__ = "artifact_versions"
    __table_args__ = (UniqueConstraint("artifact_id", "number"),)

    id: int | None = Field(default=None, primary_key=True)
    artifact_id: str = Field(foreign_key="artifacts.id", index=True, ondelete="CASCADE")
    number: int  # 1, 2, 3… within the artifact
    content: str = Field(sa_column=Column(Text, nullable=False))
    author: str = Field(max_length=8)  # ArtifactAuthor
    # The answer that wrote it (author "llm"); kept null if that message is deleted.
    message_id: int | None = Field(
        default=None, foreign_key="messages.id", index=True, ondelete="SET NULL"
    )
    # The model stopped before the end of the artifact (answer stopped or cut, step 34).
    incomplete: bool = Field(default=False, sa_column_kwargs={"server_default": "0"})
    created_at: datetime = Field(default_factory=utc_now)

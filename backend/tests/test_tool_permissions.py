"""Step 60: the tools a workspace and a persona allow, and a persona's own approval modes. A tool
that is not allowed is never sent to the model."""

import pytest
from sqlmodel import Session, select

from llamatch.models import Persona
from llamatch.tools.approval import ToolMode, read_allowed, with_own_modes
from tests.test_chat import alice, parse_sse  # noqa: F401 - `alice` is a fixture
from tests.test_mcp import chat_setup, mcp_servers  # noqa: F401 - fixture
from tests.test_personas import URL as PERSONAS
from tests.test_personas import create as create_persona
from tests.test_tool_approval import TOOLS, requests, setup
from tests.test_workspaces import URL, create, new_chat


async def ask(client, conversation: str, pid: int, persona: str | None = None) -> list[str]:
    """The names of the events of one answer (nothing here waits for an approval)."""
    response = await client.post(
        f"/api/conversations/{conversation}/messages",
        json={
            "content": "Combien font 6 * 7 ?",
            "provider_id": pid,
            "model": "fake-tools",
            "persona_id": persona,
            "mcp_tools": True,
        },
    )
    assert response.status_code == 200, response.text
    return [name for name, _ in parse_sse(response.text)]


def offered(app) -> set[str]:
    """What the model was offered for the last question (its first request)."""
    asked = [r for r in requests(app) if r["messages"][-1]["role"] == "user"][-1]
    return {tool["function"]["name"] for tool in asked.get("tools", [])}


def test_reading_the_stored_list():
    assert read_allowed(None) is None and read_allowed("x") is None
    assert read_allowed([]) == [] and read_allowed(["a", 3]) == ["a"]


def test_nothing_gives_back_a_forbidden_tool():
    above = {"a": ToolMode.FORBIDDEN, "b": ToolMode.CONFIRM}
    own = {"a": ToolMode.AUTO, "b": ToolMode.AUTO}
    assert with_own_modes(above, own) == {"a": ToolMode.FORBIDDEN, "b": ToolMode.AUTO}


async def test_only_the_tools_a_workspace_allows_are_sent(app, admin_client):
    pid, elsewhere = await setup(app, admin_client)
    code = await create(admin_client)
    url = f"{URL}/{code['id']}"
    assert code["allowed_tools"] is None
    await admin_client.put(f"{TOOLS}/calculator", json={"mode": "auto"})
    saved = await admin_client.patch(url, json={"allowed_tools": ["calculator", "calculator"]})
    assert saved.json()["allowed_tools"] == ["calculator"]

    inside = (await new_chat(admin_client, "Dedans", code["id"]))["id"]
    assert "tool_call_end" in await ask(admin_client, inside, pid)
    assert offered(app) == {"calculator"}
    # The other workspaces keep everything.
    await ask(admin_client, elsewhere, pid)
    assert {"calculator", "get_current_time"} <= offered(app)

    # Changing something else keeps the list; empty: no tool at all; null: every tool again.
    kept = await admin_client.patch(url, json={"name": "Code 2"})
    assert kept.json()["allowed_tools"] == ["calculator"]
    none = await admin_client.patch(url, json={"allowed_tools": []})
    assert none.json()["allowed_tools"] == []
    await ask(admin_client, inside, pid)
    assert offered(app) == set() and "tools" not in requests(app)[-1]
    await admin_client.patch(url, json={"allowed_tools": None})
    await ask(admin_client, inside, pid)
    assert {"calculator", "get_current_time"} <= offered(app)


async def test_only_one_mcp_tool_in_a_workspace(app, admin_client, mcp_servers):  # noqa: F811
    pid, *_ = await chat_setup(app, admin_client, mcp_servers)
    names = [tool["name"] for tool in (await admin_client.get("/api/tools")).json()]
    mcp = [name for name in names if name.startswith("mcp_")]
    assert len(mcp) > 1
    code = await create(admin_client)
    await admin_client.patch(f"{URL}/{code['id']}", json={"allowed_tools": [mcp[0]]})
    inside = (await new_chat(admin_client, "Dedans", code["id"]))["id"]
    await ask(admin_client, inside, pid)
    assert offered(app) == {mcp[0]}


async def test_a_persona_only_uses_its_tools(app, admin_client):
    pid, _ = await setup(app, admin_client)
    code = await create(admin_client)
    url = f"{URL}/{code['id']}"
    chat = (await new_chat(admin_client, "Dedans", code["id"]))["id"]
    clock = await create_persona(
        admin_client, pid, model="fake-tools", allowed_tools=["get_current_time"]
    )
    assert clock["allowed_tools"] == ["get_current_time"] and clock["tool_modes"] == {}
    await ask(admin_client, chat, pid, clock["id"])
    assert offered(app) == {"get_current_time"}

    # Both lists count: a persona never gives back what the workspace does not allow.
    await admin_client.patch(url, json={"allowed_tools": ["calculator"]})
    await ask(admin_client, chat, pid, clock["id"])
    assert offered(app) == set()


async def test_the_modes_of_a_persona_replace_those_of_the_workspace(app, admin_client):
    pid, _ = await setup(app, admin_client)
    code = await create(admin_client)
    url = f"{URL}/{code['id']}"
    chat = (await new_chat(admin_client, "Dedans", code["id"]))["id"]
    modes = {"calculator": "auto", "get_current_time": "forbidden"}
    maths = await create_persona(admin_client, pid, model="fake-tools", tool_modes=modes)
    assert maths["tool_modes"] == modes
    events = await ask(admin_client, chat, pid, maths["id"])
    assert "tool_call_end" in events and "tool_approval_required" not in events
    assert "get_current_time" not in offered(app)

    # Forbidden in the workspace, then by the administrator: it stays so.
    await admin_client.patch(url, json={"tool_modes": {"calculator": "forbidden"}})
    await ask(admin_client, chat, pid, maths["id"])
    assert "calculator" not in offered(app)
    await admin_client.patch(url, json={"tool_modes": {"calculator": None}})
    await admin_client.put(f"{TOOLS}/calculator", json={"mode": "forbidden"})
    await ask(admin_client, chat, pid, maths["id"])
    assert "calculator" not in offered(app)


@pytest.mark.parametrize(
    "fields",
    [
        {"allowed_tools": ["nexiste_pas"]},
        {"allowed_tools": ["x" * 65]},
        {"allowed_tools": "calculator"},
        {"tool_modes": {"nexiste_pas": "auto"}},
        {"tool_modes": {"calculator": "x"}},
    ],
)
async def test_unknown_tools_are_refused(app, admin_client, fields):
    pid, _ = await setup(app, admin_client)
    body = {"name": "P", "provider_id": pid, "model": "fake-tools", **fields}
    assert (await admin_client.post(PERSONAS, json=body)).status_code == 422
    code = await create(admin_client)
    assert (await admin_client.patch(f"{URL}/{code['id']}", json=fields)).status_code == 422


async def test_tools_that_have_disappeared_do_not_block_changes(app, admin_client):
    """An MCP server that is off or removed today."""
    pid, _ = await setup(app, admin_client)
    made = await create_persona(admin_client, pid, model="fake-tools")
    with Session(app.state.engine) as db:
        persona = db.exec(select(Persona)).one()
        persona.allowed_tools = ["mcp_old_tool"]
        persona.tool_modes = {"mcp_old_tool": "auto"}
        db.add(persona)
        db.commit()
    body = {
        "name": "Renommée",
        "provider_id": pid,
        "model": "fake-tools",
        "allowed_tools": ["calculator", "mcp_old_tool"],
        "tool_modes": {"mcp_old_tool": "auto"},
    }
    changed = await admin_client.put(f"{PERSONAS}/{made['id']}", json=body)
    assert changed.status_code == 200, changed.text
    assert changed.json()["allowed_tools"] == ["calculator", "mcp_old_tool"]


async def test_the_list_of_another_user_is_404(admin_client, user_client):
    theirs = await create(admin_client, "Admin")
    refused = await user_client.patch(f"{URL}/{theirs['id']}", json={"allowed_tools": []})
    assert refused.status_code == 404
    unchanged = (await admin_client.get(f"{URL}/{theirs['id']}")).json()
    assert unchanged["allowed_tools"] is None

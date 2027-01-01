"""Step 41: moving a conversation, and what a workspace sets for its conversations (switches of
the « Outils » panel, approval modes of the tools)."""

import pytest

from tests.test_chat import alice, parse_sse  # noqa: F401 - `alice` is a fixture
from tests.test_tool_approval import TOOLS, decide, requests, setup, start, waiting_call
from tests.test_workspaces import URL, create, new_chat, titles

SWITCHES = ("artifacts", "visuals", "cards", "mcp")


# --- moving a conversation -----------------------------------------------------------


async def test_a_conversation_moves_to_another_workspace(user_client):
    personal = (await user_client.get(URL)).json()[0]
    code = await create(user_client)
    chat = await new_chat(user_client, "Tri en Python")
    await new_chat(user_client, "Recette")
    moved = await user_client.patch(
        f"/api/conversations/{chat['id']}", json={"workspace_id": code["id"]}
    )
    assert moved.status_code == 200
    assert moved.json()["workspace_id"] == code["id"]
    assert moved.json()["title"] == "Tri en Python"
    assert await titles(user_client, code["id"]) == {"Tri en Python"}
    assert await titles(user_client, personal["id"]) == {"Recette"}
    # Omitted or null: it stays where it is.
    for body in ({"title": "Tri"}, {"workspace_id": None}):
        kept = await user_client.patch(f"/api/conversations/{chat['id']}", json=body)
        assert kept.json()["workspace_id"] == code["id"]


async def test_never_to_or_from_someone_else(user_client, admin_client):
    mine = await new_chat(user_client, "À moi")
    theirs = await create(admin_client, "Admin")
    url = f"/api/conversations/{mine['id']}"
    for target in (theirs["id"], "inconnu", ""):
        refused = await user_client.patch(url, json={"workspace_id": target, "title": "Non"})
        assert refused.status_code == 404
    unchanged = (await user_client.get(url)).json()
    assert (unchanged["title"], unchanged["workspace_id"]) == ("À moi", mine["workspace_id"])
    stolen = await admin_client.patch(url, json={"workspace_id": theirs["id"]})
    assert stolen.status_code == 404
    assert await titles(admin_client, theirs["id"]) == set()


# --- switches of new conversations -----------------------------------------------------


@pytest.mark.artifacts_on
async def test_switches_apply_to_new_conversations_only(user_client):
    code = await create(user_client)
    before = await new_chat(user_client, "Avant", code["id"])
    assert (before["artifacts_enabled"], before["visuals_enabled"]) == (True, True)

    url = f"{URL}/{code['id']}"
    saved = await user_client.patch(url, json={"switches": {"visuals": False, "mcp": False}})
    assert saved.json()["switches"] == {
        "artifacts": True,
        "visuals": False,
        "cards": True,
        "documents": True,
        "mcp": False,
    }
    # One at a time: the others keep their value.
    saved = await user_client.patch(url, json={"switches": {"cards": False}})
    assert [saved.json()["switches"][name] for name in SWITCHES] == [True, False, False, False]

    after = await new_chat(user_client, "Après", code["id"])
    assert [after[f"{name}_enabled"] for name in SWITCHES] == [True, False, False, False]
    old = (await user_client.get(f"/api/conversations/{before['id']}")).json()
    assert old["visuals_enabled"] is True
    elsewhere = await new_chat(user_client, "Ailleurs")
    assert elsewhere["visuals_enabled"] is True


# --- approval modes ----------------------------------------------------------------------


async def ask(client, conversation: str, pid: int) -> list[tuple[str, dict]]:
    response = await client.post(
        f"/api/conversations/{conversation}/messages",
        json={"content": "Combien font 6 * 7 ?", "provider_id": pid, "model": "fake-tools"},
    )
    return parse_sse(response.text)


async def test_a_workspace_has_its_own_approval_modes(app, admin_client):
    pid, elsewhere = await setup(app, admin_client)
    code = await create(admin_client)
    url = f"{URL}/{code['id']}"
    saved = await admin_client.patch(url, json={"tool_modes": {"calculator": "auto"}})
    assert saved.json()["tool_modes"] == {"calculator": "auto"}

    inside = (await new_chat(admin_client, "Dedans", code["id"]))["id"]
    names = [name for name, _ in await ask(admin_client, inside, pid)]
    assert "tool_call_end" in names and "tool_approval_required" not in names

    # The other workspace still asks.
    task = await start(admin_client, elsewhere, "Combien font 6 * 7 ?", pid)
    approval = await waiting_call(app, task)
    await decide(admin_client, approval, "deny")
    assert "tool_approval_required" in (await task).text

    # Forbidden here only.
    await admin_client.patch(url, json={"tool_modes": {"calculator": "forbidden"}})
    await ask(admin_client, inside, pid)
    offered = [t["function"]["name"] for t in requests(app)[-1]["tools"]]
    assert "calculator" not in offered and "get_current_time" in offered

    # null: the general mode again.
    back = await admin_client.patch(url, json={"tool_modes": {"calculator": None}})
    assert back.json()["tool_modes"] == {}


async def test_a_workspace_never_gives_back_a_forbidden_tool(app, admin_client):
    pid, _ = await setup(app, admin_client)
    code = await create(admin_client)
    await admin_client.patch(f"{URL}/{code['id']}", json={"tool_modes": {"calculator": "auto"}})
    await admin_client.put(f"{TOOLS}/calculator", json={"mode": "forbidden"})
    inside = (await new_chat(admin_client, "Dedans", code["id"]))["id"]
    await ask(admin_client, inside, pid)
    offered = [t["function"]["name"] for t in requests(app)[-1]["tools"]]
    assert "calculator" not in offered


async def test_unknown_tools_and_modes_are_refused(user_client):
    url = f"{URL}/{(await create(user_client))['id']}"
    for modes in ({"nexiste_pas": "auto"}, {"calculator": "x"}):
        assert (await user_client.patch(url, json={"tool_modes": modes})).status_code == 422
    # A tool that has disappeared can still be cleared.
    cleared = await user_client.patch(url, json={"tool_modes": {"nexiste_pas": None}})
    assert cleared.status_code == 200


async def test_settings_of_another_user_are_404(admin_client, user_client):
    theirs = await create(admin_client, "Admin")
    for body in ({"switches": {"mcp": False}}, {"tool_modes": {"calculator": "auto"}}):
        response = await user_client.patch(f"{URL}/{theirs['id']}", json=body)
        assert response.status_code == 404


async def test_the_tool_list_says_the_general_mode(admin_client, user_client):
    await admin_client.put(f"{TOOLS}/calculator", json={"mode": "auto"})
    modes = {t["name"]: t["mode"] for t in (await user_client.get("/api/tools")).json()}
    assert modes["calculator"] == "auto" and modes["get_current_time"] == "confirm"

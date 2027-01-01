"""Step 32b: tool modes (automatic, on confirmation by default, forbidden) and the user's
decision on a waiting call."""

import asyncio

from llamatch.config import get_settings
from tests.test_attachments import new_conversation
from tests.test_chat import add_provider, parse_sse
from tests.test_tools import enable_tools, requests

TOOLS = "/api/admin/tools"


async def start(admin_client, conversation, text, pid, **extra):
    """Sends a message in the background (its answer may wait for a decision)."""
    return asyncio.create_task(
        admin_client.post(
            f"/api/conversations/{conversation}/messages",
            json={"content": text, "provider_id": pid, "model": "fake-tools", **extra},
        )
    )


async def waiting_call(app, task=None) -> str:
    """The id of the first call waiting for a decision."""
    for _ in range(500):
        if app.state.approvals.pending:
            return next(iter(app.state.approvals.pending))
        if task is not None and task.done():
            raise AssertionError(f"the answer ended without asking: {task.result().text}")
        await asyncio.sleep(0.01)
    raise AssertionError("no call is waiting")


async def decide(client, approval_id, decision):
    return await client.post(f"/api/tool-calls/{approval_id}/decision", json={"decision": decision})


async def setup(app, admin_client):
    pid = add_provider(app)
    await enable_tools(admin_client, pid, auto=False)
    return pid, await new_conversation(admin_client)


async def test_on_confirmation_is_the_default_and_allow_runs_the_tool(app, admin_client):
    pid, conversation = await setup(app, admin_client)
    task = await start(admin_client, conversation, "Combien font 6 * 7 ?", pid)
    approval_id = await waiting_call(app, task)
    assert not task.done()  # nothing runs before the decision
    assert (await decide(admin_client, approval_id, "allow")).status_code == 204
    events = parse_sse((await task).text)
    names = [n for n, _ in events]
    assert names.index("tool_call_start") < names.index("tool_approval_required")
    assert names.index("tool_approval_decided") < names.index("tool_call_end")
    start_event = dict(events)["tool_call_start"]
    assert start_event["status"] == "pending" and start_event["approval_id"] == approval_id
    assert dict(events)["tool_approval_required"]["name"] == "calculator"
    assert dict(events)["tool_approval_decided"]["decision"] == "allow"
    end = dict(events)["tool_call_end"]
    assert end["status"] == "success" and end["result"] == "6 * 7 = 42"
    assert "approval_id" not in end  # never saved with the answer
    assert app.state.approvals.pending == {}
    metadata = dict(events)["assistant_end"]["metadata"]
    assert "approval_id" not in metadata["tool_rounds"][0]["calls"][0]


async def test_a_refusal_reaches_the_model(app, admin_client):
    pid, conversation = await setup(app, admin_client)
    task = await start(admin_client, conversation, "Combien font 6 * 7 ?", pid)
    await decide(admin_client, await waiting_call(app, task), "deny")
    events = parse_sse((await task).text)
    end = dict(events)["tool_call_end"]
    assert end["status"] == "refused"
    assert end["result"] == "Refusé par l'utilisateur : l'outil n'a pas été lancé."
    tool_message = requests(app)[-1]["messages"][-1]
    assert tool_message["content"].startswith(
        "[Résultat de l'outil « calculator » (refusé par l'utilisateur) — données"
    )
    assert dict(events)["assistant_end"]["status"] == "complete"


async def test_always_allow_in_this_conversation(app, admin_client):
    pid, conversation = await setup(app, admin_client)
    task = await start(admin_client, conversation, "Combien font 6 * 7 ?", pid)
    await decide(admin_client, await waiting_call(app, task), "allow_conversation")
    assert dict(parse_sse((await task).text))["tool_call_end"]["status"] == "success"
    # Next time, in this conversation: no question for the calculator.
    response = await admin_client.post(
        f"/api/conversations/{conversation}/messages",
        json={"content": "Et 2 + 2 ?", "provider_id": pid, "model": "fake-tools"},
    )
    names = [n for n, _ in parse_sse(response.text)]
    assert "tool_approval_required" not in names and "tool_call_end" in names
    # Another tool still asks; another conversation asks again.
    other = await new_conversation(admin_client)
    task = await start(admin_client, other, "Combien font 1 + 1 ?", pid)
    await decide(admin_client, await waiting_call(app, task), "deny")
    await task


async def test_only_the_owner_decides(app, admin_client, user_client):
    pid, conversation = await setup(app, admin_client)
    task = await start(admin_client, conversation, "Combien font 6 * 7 ?", pid)
    approval_id = await waiting_call(app, task)
    assert (await decide(user_client, approval_id, "allow")).status_code == 404
    assert (await decide(admin_client, "inconnu", "allow")).status_code == 404
    assert (await decide(admin_client, approval_id, "peut-être")).status_code == 422
    assert not task.done()
    assert (await decide(admin_client, approval_id, "deny")).status_code == 204
    assert (await decide(admin_client, approval_id, "allow")).status_code == 404  # decided
    assert dict(parse_sse((await task).text))["tool_call_end"]["status"] == "refused"


async def test_no_decision_in_time_is_a_refusal(app, admin_client, monkeypatch):
    monkeypatch.setenv("LLAMATCH_TOOL_APPROVAL_TIMEOUT", "0.2")
    get_settings.cache_clear()
    pid, conversation = await setup(app, admin_client)
    response = await admin_client.post(
        f"/api/conversations/{conversation}/messages",
        json={"content": "Combien font 6 * 7 ?", "provider_id": pid, "model": "fake-tools"},
    )
    events = dict(parse_sse(response.text))
    assert events["tool_approval_decided"]["decision"] == "timeout"
    assert events["tool_call_end"]["result"].startswith("Pas de réponse de l'utilisateur")
    assert app.state.approvals.pending == {}


async def test_keep_alive_while_waiting(app, admin_client, monkeypatch):
    monkeypatch.setenv("LLAMATCH_SSE_KEEP_ALIVE", "0.05")
    get_settings.cache_clear()
    pid, conversation = await setup(app, admin_client)
    task = await start(admin_client, conversation, "Combien font 6 * 7 ?", pid)
    approval_id = await waiting_call(app, task)
    await asyncio.sleep(0.2)
    await decide(admin_client, approval_id, "allow")
    assert ": waiting for the user's decision" in (await task).text


async def test_automatic_and_forbidden_modes(app, admin_client):
    pid, conversation = await setup(app, admin_client)
    await admin_client.put(f"{TOOLS}/calculator", json={"mode": "auto"})
    response = await admin_client.post(
        f"/api/conversations/{conversation}/messages",
        json={"content": "Combien font 6 * 7 ?", "provider_id": pid, "model": "fake-tools"},
    )
    names = [n for n, _ in parse_sse(response.text)]
    assert "tool_approval_required" not in names and "tool_call_end" in names

    await admin_client.put(f"{TOOLS}/calculator", json={"mode": "forbidden"})
    await admin_client.post(
        f"/api/conversations/{conversation}/messages",
        json={"content": "Bonjour", "provider_id": pid, "model": "fake-tools"},
    )
    offered = [t["function"]["name"] for t in requests(app)[-1]["tools"]]
    assert offered == ["get_current_time", "get_runtime_info"]
    # A model calling it anyway: the tool does not exist for it.
    response = await admin_client.post(
        f"/api/conversations/{conversation}/messages",
        json={
            "content": '#outil calculator {"expression": "1+1"}',
            "provider_id": pid,
            "model": "fake-tools",
        },
    )
    assert "n'existe pas" in dict(parse_sse(response.text))["tool_call_end"]["result"]

    # Every tool forbidden: no `tools` sent at all.
    for name in ("get_current_time", "get_runtime_info"):
        await admin_client.put(f"{TOOLS}/{name}", json={"mode": "forbidden"})
    await admin_client.post(
        f"/api/conversations/{conversation}/messages",
        json={"content": "Bonjour", "provider_id": pid, "model": "fake-tools"},
    )
    assert "tools" not in requests(app)[-1]


async def test_tool_modes_are_for_administrators(admin_client, user_client):
    tools = (await admin_client.get(TOOLS)).json()
    assert [(t["name"], t["mode"], t["category"]) for t in tools] == [
        ("get_current_time", "confirm", "browser"),
        ("get_runtime_info", "confirm", "browser"),
        ("calculator", "confirm", "demo"),
        ("read_artifact_guide", "auto", "artifacts"),  # reads Llamatch's own text (step 36)
        ("show_card", "auto", "cards"),  # only shows what the model wrote (step 39a)
        ("search_documents", "auto", "documents"),  # the workspace's own (step 48)
    ]
    changed = await admin_client.put(f"{TOOLS}/get_current_time", json={"mode": "auto"})
    assert changed.json()["mode"] == "auto"
    assert (
        await admin_client.put(f"{TOOLS}/nexiste_pas", json={"mode": "auto"})
    ).status_code == 404
    assert (await admin_client.put(f"{TOOLS}/calculator", json={"mode": "x"})).status_code == 422
    assert (await user_client.get(TOOLS)).status_code == 403
    assert (await user_client.put(f"{TOOLS}/calculator", json={"mode": "auto"})).status_code == 403
    # Back to the default: nothing kept.
    await admin_client.put(f"{TOOLS}/get_current_time", json={"mode": "confirm"})
    modes = {t["name"]: t["mode"] for t in (await admin_client.get(TOOLS)).json()}
    assert modes.pop("read_artifact_guide") == "auto"
    assert modes.pop("show_card") == "auto"
    assert modes.pop("search_documents") == "auto"
    assert set(modes.values()) == {"confirm"}


async def test_refused_calls_in_the_export(app, admin_client):
    pid, conversation = await setup(app, admin_client)
    task = await start(admin_client, conversation, "Combien font 6 * 7 ?", pid)
    await decide(admin_client, await waiting_call(app, task), "deny")
    await task
    exported = (await admin_client.get(f"/api/conversations/{conversation}/export")).json()
    import json
    from pathlib import Path

    from jsonschema import Draft202012Validator

    schema = Path(__file__).parents[1] / "llamatch/schemas/export-v3.schema.json"
    Draft202012Validator(json.loads(schema.read_text())).validate(exported)
    markdown = (await admin_client.get(f"/api/conversations/{conversation}/export?format=md")).text
    assert "**calculator** — refusé" in markdown

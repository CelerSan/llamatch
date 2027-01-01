"""Step 62: commands — CRUD, isolation, what is sent to the model for one message only."""

import pytest

from llamatch import commands
from llamatch.models import Message
from tests.test_chat import add_provider, alice  # noqa: F401 - fixture
from tests.test_tool_approval import setup as tools_setup
from tests.test_workspaces import new_chat

URL = "/api/commands"
SEARCH = {
    "name": "search",
    "description": "Chercher sur le web",
    "instructions": "Cherche sur le web, puis cite tes sources.",
}


async def create(client, **fields) -> dict:
    response = await client.post(URL, json={**SEARCH, **fields})
    assert response.status_code == 201, response.text
    return response.json()


def asked(app) -> list[dict]:
    """The messages of the last question sent to the model (not the request for a title)."""
    for request in reversed(app.state.model_catalog.transport.chat_requests):
        if request.get("stream"):
            return request["messages"]
    raise AssertionError("no question was sent")


async def send(client, chat: str, pid: int, content: str, **extra) -> None:
    body = {"content": content, "provider_id": pid, "model": "fake-echo", **extra}
    response = await client.post(f"/api/conversations/{chat}/messages", json=body)
    assert response.status_code == 200, response.text


async def messages(client, chat: str) -> list[dict]:
    return (await client.get(f"/api/conversations/{chat}")).json()["messages"]


# --- CRUD --------------------------------------------------------------------------------


async def test_create_read_update_delete(user_client):
    made = await create(user_client, name=" search ", description=" Chercher  sur le web ")
    assert len(made["id"]) == 12
    assert {k: made[k] for k in SEARCH} == SEARCH
    await create(user_client, name="corrige")
    assert [c["name"] for c in (await user_client.get(URL)).json()] == ["corrige", "search"]

    body = {"name": "web", "instructions": "Autre."}
    changed = (await user_client.put(f"{URL}/{made['id']}", json=body)).json()
    assert (changed["name"], changed["description"]) == ("web", "")
    assert changed["instructions"] == "Autre."
    assert (await user_client.delete(f"{URL}/{made['id']}")).status_code == 204
    assert [c["name"] for c in (await user_client.get(URL)).json()] == ["corrige"]


@pytest.mark.parametrize(
    "fields",
    [
        {"name": ""},
        {"name": "Search"},
        {"name": "é"},
        {"name": "deux mots"},
        {"name": "-x"},
        {"name": "a/b"},
        {"name": "x" * 41},
        {"description": "x" * 201},
        {"instructions": "  "},
        {"instructions": "x" * 20_001},
    ],
)
async def test_invalid_commands_are_refused(user_client, fields):
    assert (await user_client.post(URL, json={**SEARCH, **fields})).status_code == 422
    assert (await user_client.get(URL)).json() == []


async def test_a_name_is_used_once_by_each_user(user_client, other_user_client):
    await create(user_client)
    again = await user_client.post(URL, json=SEARCH)
    assert again.status_code == 409 and "/search" in again.json()["detail"]
    other = await create(user_client, name="autre")
    renamed = await user_client.put(f"{URL}/{other['id']}", json=SEARCH)
    assert renamed.status_code == 409
    assert [c["name"] for c in (await user_client.get(URL)).json()] == ["autre", "search"]
    await create(other_user_client)  # the same name for someone else


async def test_commands_of_another_user_are_404(app, user_client, other_user_client):
    theirs = await create(other_user_client)
    assert (await user_client.get(URL)).json() == []
    assert (await user_client.put(f"{URL}/{theirs['id']}", json=SEARCH)).status_code == 404
    assert (await user_client.delete(f"{URL}/{theirs['id']}")).status_code == 404
    # And it cannot be called: ordinary text.
    pid = add_provider(app)
    chat = (await new_chat(user_client, "À moi"))["id"]
    await send(user_client, chat, pid, "/search llama")
    assert asked(app)[-1]["content"] == "/search llama"


# --- in a conversation -------------------------------------------------------------------


@pytest.mark.parametrize(
    ("content", "calls"),
    [
        ("/search", True),
        ("  /search x", True),
        ("/Search x", True),
        ("/search\nx", True),
        ("/searching x", False),
        ("/search/x", False),
        ("fais /search x", False),
        ("/ search", False),
        ("/inconnu x", False),
    ],
)
async def test_what_calls_a_command(app, user_client, content, calls):
    pid = add_provider(app)
    await create(user_client)
    chat = (await new_chat(user_client, "Essai"))["id"]
    await send(user_client, chat, pid, content)
    question = (await messages(user_client, chat))[0]
    assert question["content"] == content  # always shown as typed
    assert ("command" in question["metadata"]) is calls
    if not calls:
        assert asked(app)[-1]["content"] == content


async def test_a_command_acts_on_one_message_only(app, user_client):
    pid = add_provider(app)
    await create(user_client)
    chat = (await new_chat(user_client, "Essai"))["id"]
    await send(user_client, chat, pid, "/search dernière version de llama.cpp")
    sent = asked(app)[-1]["content"]
    assert SEARCH["instructions"] in sent
    assert sent.endswith("dernière version de llama.cpp")
    kept = (await messages(user_client, chat))[0]["metadata"]["command"]
    assert kept == {"name": "search", "instructions": SEARCH["instructions"]}

    await send(user_client, chat, pid, "Merci")
    # (The fake model repeats the question in its answer: only the questions are checked.)
    questions = [m["content"] for m in asked(app) if m["role"] == "user"]
    assert questions[0] == "/search dernière version de llama.cpp"
    # The model is told once that the command is over (it would imitate its last answer).
    assert questions[1].startswith("[La consigne de la commande /search ne valait que")
    assert questions[1].endswith("\n\nMerci")
    assert (await messages(user_client, chat))[2]["content"] == "Merci"
    await send(user_client, chat, pid, "Encore")
    assert asked(app)[-1]["content"] == "Encore"


async def test_an_answer_written_again_keeps_the_old_instructions(app, user_client):
    pid = add_provider(app)
    made = await create(user_client)
    chat = (await new_chat(user_client, "Essai"))["id"]
    await send(user_client, chat, pid, "/search llama")
    answer = (await messages(user_client, chat))[-1]
    choice = {"provider_id": pid, "model": "fake-echo"}

    await user_client.put(f"{URL}/{made['id']}", json={**SEARCH, "instructions": "Nouvelle."})
    again = await user_client.post(f"/api/messages/{answer['id']}/regenerate", json=choice)
    assert again.status_code == 200
    assert SEARCH["instructions"] in asked(app)[-1]["content"]
    assert "Nouvelle." not in asked(app)[-1]["content"]

    # Even once the command is deleted; a new message uses what exists now.
    await user_client.delete(f"{URL}/{made['id']}")
    await user_client.post(f"/api/messages/{answer['id']}/regenerate", json=choice)
    assert SEARCH["instructions"] in asked(app)[-1]["content"]
    await send(user_client, chat, pid, "/search encore")
    assert asked(app)[-1]["content"].endswith("\n\n/search encore")
    assert SEARCH["instructions"] not in asked(app)[-1]["content"]


async def test_a_command_gives_no_right_to_a_tool(app, admin_client):
    pid, chat = await tools_setup(app, admin_client)
    await admin_client.put("/api/admin/tools/calculator", json={"mode": "forbidden"})
    await create(admin_client, name="calcul", instructions="Utilise l'outil calculator.")
    await send(admin_client, chat, pid, "/calcul 6 * 7", model="fake-tools")
    request = app.state.model_catalog.transport.chat_requests[-1]
    assert "calculator" not in {t["function"]["name"] for t in request.get("tools", [])}


def test_the_text_of_a_command_alone():
    stored = {"command": {"name": "resume", "instructions": "Résume la conversation."}}
    alone = Message(conversation_id=1, role="user", content="/resume", meta=stored)
    assert commands.typed_text(alone) == "/resume"
    assert commands.for_model(alone).endswith("Résume la conversation.")
    assert commands.for_model(alone, alone) == commands.for_model(alone)  # the same one again
    plain = Message(conversation_id=1, role="user", content="/resume")
    assert commands.for_model(plain) == commands.asked_text(plain) == "/resume"

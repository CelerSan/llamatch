"""Tools attributed to each model (complement of step 32b, with step 32d): an administrator
takes tools away from a model for everyone; a user takes more away for themselves, never
gives back what the administrator took."""

from tests.test_attachments import new_conversation
from tests.test_chat import add_provider
from tests.test_tools import enable_tools, requests

SETTINGS = "/api/admin/model-settings"
MINE = "/api/model-settings"


async def offered(app, client, conversation, pid) -> list[str]:
    response = await client.post(
        f"/api/conversations/{conversation}/messages",
        json={"content": "Bonjour", "provider_id": pid, "model": "fake-tools"},
    )
    assert response.status_code == 200, response.text
    return [t["function"]["name"] for t in requests(app)[-1].get("tools", [])]


async def test_every_tool_is_attributed_by_default(app, admin_client):
    pid = add_provider(app)
    await enable_tools(admin_client, pid)
    conversation = await new_conversation(admin_client)
    assert await offered(app, admin_client, conversation, pid) == [
        "get_current_time",
        "get_runtime_info",
        "calculator",
    ]


async def test_administrator_and_user_take_tools_away(
    app, admin_client, user_client, other_user_client
):
    pid = add_provider(app)
    await enable_tools(admin_client, pid, excluded_tools=["calculator", "calculator"])
    saved = (await admin_client.get(SETTINGS)).json()[0]
    assert saved["excluded_tools"] == ["calculator"]  # no duplicates

    # The user takes get_runtime_info away for themselves, and asks for calculator back.
    mine = await user_client.put(
        MINE,
        json={"provider_id": pid, "model_id": "fake-tools", "excluded_tools": ["get_runtime_info"]},
    )
    assert mine.status_code == 200, mine.text
    assert mine.json()["mine"]["excluded_tools"] == ["get_runtime_info"]
    assert mine.json()["defaults"]["excluded_tools"] == ["calculator"]

    conversation = (await user_client.post("/api/conversations", json={"title": "Outils"})).json()[
        "id"
    ]
    assert await offered(app, user_client, conversation, pid) == ["get_current_time"]
    # Another user only loses what the administrator took away.
    other = (await other_user_client.post("/api/conversations", json={"title": "Outils"})).json()[
        "id"
    ]
    assert await offered(app, other_user_client, other, pid) == [
        "get_current_time",
        "get_runtime_info",
    ]

    # Emptying the list gives the tools back (nothing kept when nothing is set).
    cleared = await user_client.put(
        MINE, json={"provider_id": pid, "model_id": "fake-tools", "excluded_tools": []}
    )
    assert cleared.json()["mine"]["excluded_tools"] is None


async def test_names_are_checked(app, admin_client):
    pid = add_provider(app)
    for bad in ([""], ["x" * 65]):
        response = await admin_client.put(
            SETTINGS, json={"provider_id": pid, "model_id": "fake-tools", "excluded_tools": bad}
        )
        assert response.status_code == 422


async def test_users_list_the_tools_that_are_not_forbidden(admin_client, user_client):
    await admin_client.put("/api/admin/tools/calculator", json={"mode": "forbidden"})
    tools = (await user_client.get("/api/tools")).json()
    assert [t["name"] for t in tools] == [
        "get_current_time",
        "get_runtime_info",
        "read_artifact_guide",  # step 36: can be taken away from a model like the others
        "show_card",  # step 39a: shows a card, can be taken away too
        "search_documents",  # step 48: searches the documents of the workspace
    ]
    assert tools[0]["category"] == "browser" and tools[0]["description"]

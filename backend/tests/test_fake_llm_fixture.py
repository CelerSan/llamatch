async def test_fake_llm_runs_in_memory(fake_llm):
    response = await fake_llm.post(
        "/chat/completions",
        json={"model": "fake-echo", "messages": [{"role": "user", "content": "ping"}]},
    )
    assert response.status_code == 200
    assert response.json()["choices"][0]["message"]["content"] == "Écho : ping"

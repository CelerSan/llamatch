/** Waits until Llamatch and the fake LLM answer (their containers start with the run). */
async function waitFor(url: string, what: string) {
  const deadline = Date.now() + 90_000;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url);
      if (response.ok) return;
    } catch {
      // not started yet
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`${what} ne répond pas (${url}).`);
}

export default async function globalSetup() {
  await waitFor(`${process.env.E2E_BASE_URL ?? "https://localhost:3100"}/api/health`, "Llamatch");
  await waitFor(`${process.env.E2E_LLM_URL ?? "http://localhost:9998/v1"}/models`, "Le faux LLM");
}

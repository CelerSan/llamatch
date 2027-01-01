import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Conversation, Message } from "../src/api/conversations.ts";
import { type AudioOutput, setAudioFactory, speechPlayer } from "../src/chat/speechPlayer.ts";
import { cleanForSpeech, splitForSpeech } from "../src/chat/speechText.ts";
import { renderAppAt } from "./render.tsx";
import { server } from "./server.ts";

const NOW = "2026-11-19T10:00:00Z";
const ANSWER = [
  "## Résumé",
  "",
  "Voici **le point** important, avec [un lien](https://exemple.fr) et `print()`.",
  "",
  "```python",
  'print("code jamais lu")',
  "```",
  "",
  "- premier élément",
  "- second élément",
  "",
  "La formule $E = mc^2$ est célèbre.",
  "",
  "$$\\int_0^1 x\\,dx$$",
  "",
  "| Nom | Âge |",
  "|---|---|",
  "| Léa | 30 |",
].join("\n");

describe("text prepared for reading aloud", () => {
  it("drops code, formulas, addresses and Markdown marks", () => {
    expect(cleanForSpeech(ANSWER)).toBe(
      [
        "Résumé.",
        "Voici le point important, avec un lien et print().",
        "premier élément.",
        "second élément.",
        "La formule est célèbre.",
        "Nom, Âge.",
        "Léa, 30.",
      ].join("\n"),
    );
    expect(cleanForSpeech("Début\n```js\nconst a = 1;\n")).toBe("Début."); // block still open
    expect(cleanForSpeech("*Italique* et _aussi_, ~~barré~~ ; > non\n> Citation")).toBe(
      "Italique et aussi, barré ; > non.\nCitation.",
    );
    expect(cleanForSpeech("```\nque du code\n```")).toBe("");
  });

  it("cuts long texts at sentence ends, with a short first part", () => {
    const sentences = Array.from({ length: 40 }, (_, i) => `Phrase numéro ${i + 1} du texte.`);
    const parts = splitForSpeech(sentences.join(" "));
    expect(parts.length).toBeGreaterThan(2);
    expect(parts[0].length).toBeLessThanOrEqual(200);
    expect(parts.every((p) => p.length <= 600)).toBe(true);
    expect(parts.every((p) => p.endsWith("."))).toBe(true);
    expect(parts.join(" ")).toBe(sentences.join(" "));
    const long = `${"mot ".repeat(400)}fin.`;
    const pieces = splitForSpeech(long);
    expect(pieces.every((p) => p.length <= 600)).toBe(true);
    expect(pieces.join(" ").replace(/\s+/g, " ")).toBe(long.replace(/\s+/g, " "));
  });
});

/** A fake audio output: records what is played; `end()` finishes the current sound. */
class FakeAudio implements AudioOutput {
  static played: FakeAudio[] = [];
  onended: ((event: Event) => unknown) | null = null;
  onerror: ((event: Event | string) => unknown) | null = null;
  paused = false;
  constructor(readonly url: string) {}
  play() {
    FakeAudio.played.push(this);
    return Promise.resolve();
  }
  pause() {
    this.paused = true;
  }
  end() {
    this.onended?.(new Event("ended"));
  }
}

function msg(fields: Partial<Message> & Pick<Message, "id" | "role" | "content">): Message {
  return {
    parent_id: null,
    reasoning: null,
    provider_id: 3,
    provider_name: "Faux LLM",
    model: "fake-echo",
    status: "complete",
    metadata: {},
    created_at: NOW,
    updated_at: NOW,
    sibling_count: 1,
    sibling_position: 1,
    sibling_ids: [fields.id],
    attachments: [],
    ...fields,
  };
}

function backend({ enabled = true, content = ANSWER } = {}) {
  const spoken: string[] = [];
  server.use(
    http.get("*/api/tts", () => HttpResponse.json({ enabled })),
    http.post("*/api/tts", async ({ request }) => {
      const { text } = (await request.json()) as { text: string };
      spoken.push(text);
      if (text.includes("Panne")) {
        return HttpResponse.json({ detail: "La lecture a échoué : Voix inconnue." }, { status: 502 });
      }
      return new HttpResponse(new Uint8Array([82, 73, 70, 70]), {
        headers: { "Content-Type": "audio/wav" },
      });
    }),
    http.get("*/api/conversations/7", () =>
      HttpResponse.json({
        id: "7",
        title: "Lecture",
        created_at: NOW,
        updated_at: NOW,
        current_leaf_id: 2,
        last_provider_id: 3,
        last_model: "fake-echo",
        messages: [
          msg({ id: 1, role: "user", content: "Explique" }),
          msg({ id: 2, role: "assistant", content, parent_id: 1 }),
        ],
      } satisfies Conversation),
    ),
  );
  return spoken;
}

async function answerActions() {
  const answer = await screen.findByRole("article", { name: "Réponse de l'assistant" });
  return within(answer);
}

/** The entry of the "…" menu of the answer. */
async function readEntry(user: ReturnType<typeof userEvent.setup>, name = "Lire à voix haute") {
  await user.click((await answerActions()).getByRole("button", { name: "Plus d'actions" }));
  return screen.findByRole("menuitem", { name });
}

describe("reading an answer aloud", () => {
  beforeEach(() => {
    FakeAudio.played = [];
    setAudioFactory((url) => new FakeAudio(url));
    URL.createObjectURL = vi.fn(() => "blob:son");
    URL.revokeObjectURL = vi.fn();
  });
  afterEach(() => speechPlayer.stop());

  it("reads the cleaned text, then the button stops the reading", async () => {
    const user = userEvent.setup();
    const spoken = backend();
    renderAppAt("/c/7");
    const a = await answerActions();
    await user.click(await readEntry(user));
    expect(await a.findByRole("button", { name: "Arrêter la lecture" })).toBeEnabled();
    await waitFor(() => expect(FakeAudio.played).toHaveLength(1));
    expect(spoken[0]).toContain("Voici le point important");
    expect(spoken.join(" ")).not.toMatch(/code jamais lu|\$|\*\*|https|```/);

    await user.click(a.getByRole("button", { name: "Arrêter la lecture" }));
    expect(FakeAudio.played[0].paused).toBe(true);
    await waitFor(() => expect(a.queryByRole("button", { name: "Arrêter la lecture" })).not.toBeInTheDocument());
    expect(await readEntry(user)).not.toHaveAttribute("aria-disabled");
  });

  it("plays every part in turn, then comes back to rest", async () => {
    const user = userEvent.setup();
    const sentences = Array.from({ length: 12 }, (_, i) => `Voici la phrase ${i + 1}, assez longue pour compter.`);
    const spoken = backend({ content: sentences.join(" ") });
    renderAppAt("/c/7");
    const a = await answerActions();
    await user.click(await readEntry(user));
    for (let n = 1; n <= 2; n += 1) {
      await waitFor(() => expect(FakeAudio.played).toHaveLength(n));
      FakeAudio.played[n - 1].end();
    }
    await waitFor(() => expect(a.queryByRole("button", { name: "Arrêter la lecture" })).not.toBeInTheDocument());
    expect(await readEntry(user)).not.toHaveAttribute("aria-disabled");
    expect(spoken).toHaveLength(2);
    expect(spoken.join(" ")).toBe(sentences.join(" "));
  });

  it("explains a failure", async () => {
    const user = userEvent.setup();
    backend({ content: "Panne de voix." });
    renderAppAt("/c/7");
    const a = await answerActions();
    await user.click(await readEntry(user));
    expect(await screen.findByText("La lecture à voix haute a échoué")).toBeInTheDocument();
    expect(screen.getByText("La lecture a échoué : Voix inconnue.")).toBeInTheDocument();
    await waitFor(() => expect(a.queryByRole("button", { name: "Arrêter la lecture" })).not.toBeInTheDocument());
    expect(await readEntry(user)).not.toHaveAttribute("aria-disabled");
  });

  it("is shown disabled while no speech server is set", async () => {
    const user = userEvent.setup();
    backend({ enabled: false });
    renderAppAt("/c/7");
    expect(await readEntry(user, "Lire à voix haute (non configurée)")).toHaveAttribute("aria-disabled", "true");
  });
});

describe("Administration > Audio et vidéo", () => {
  beforeEach(() => {
    FakeAudio.played = [];
    setAudioFactory((url) => new FakeAudio(url));
    URL.createObjectURL = vi.fn(() => "blob:son");
    URL.revokeObjectURL = vi.fn();
  });
  afterEach(() => speechPlayer.stop());

  function adminBackend(initial: object) {
    const saved: Record<string, unknown>[] = [];
    let current = { enabled: false, base_url: "", api_key_last4: null, model: "tts-1", voice: "alloy", speed: 1, ...initial };
    server.use(
      http.get("*/api/admin/tts", () => HttpResponse.json(current)),
      http.put("*/api/admin/tts", async ({ request }) => {
        const body = (await request.json()) as Record<string, unknown>;
        saved.push(body);
        const { api_key, ...rest } = body;
        const last4 =
          api_key === undefined ? current.api_key_last4 : api_key ? String(api_key).slice(-4) : null;
        current = { ...current, ...rest, api_key_last4: last4 } as typeof current;
        return HttpResponse.json(current);
      }),
    );
    return saved;
  }

  it("has its own speech server (not the chat providers), then plays a sample", async () => {
    const user = userEvent.setup();
    const spoken = backend();
    const saved = adminBackend({});
    renderAppAt("/admin/audio");
    const tts = within(await screen.findByRole("region", { name: "Lecture à voix haute" }));
    // Off: only the switch (its fields are hidden), no provider list.
    expect(await tts.findByRole("switch", { name: "Activer la lecture à voix haute" })).not.toBeChecked();
    expect(tts.queryByRole("textbox", { name: "Adresse du serveur de synthèse vocale" })).not.toBeInTheDocument();
    expect(tts.queryByRole("combobox")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Écouter un essai" })).toBeDisabled();

    await user.click(screen.getByRole("switch", { name: "Activer la lecture à voix haute" }));
    const address = tts.getByRole("textbox", { name: "Adresse du serveur de synthèse vocale" });
    await user.type(address, "http://localhost:5000/v1");
    await user.type(screen.getByLabelText("Clé API (facultative)"), "sk-piper-9876");
    const voice = screen.getByRole("textbox", { name: "Voix" });
    await user.clear(voice);
    await user.type(voice, "fr_FR-siwis-medium");
    expect(screen.getByText("Enregistre d'abord pour écouter un essai.")).toBeInTheDocument();
    await user.click(within(screen.getByRole("region", { name: "Lecture à voix haute" })).getByRole("button", { name: "Enregistrer" }));
    expect(await screen.findByText("Réglages audio enregistrés")).toBeInTheDocument();
    expect(saved).toEqual([
      {
        enabled: true,
        base_url: "http://localhost:5000/v1",
        api_key: "sk-piper-9876",
        model: "tts-1",
        voice: "fr_FR-siwis-medium",
        speed: 1,
      },
    ]);
    expect(screen.getByText(/Clé enregistrée : ••••9876/)).toBeInTheDocument();
    expect(screen.getByLabelText("Clé API (facultative)")).toHaveValue("");

    await user.click(screen.getByRole("button", { name: "Écouter un essai" }));
    await waitFor(() => expect(FakeAudio.played).toHaveLength(1));
    expect(spoken[0]).toContain("essai de la lecture à voix haute");
  });

  it("keeps the saved key unless it is replaced or removed", async () => {
    const user = userEvent.setup();
    const saved = adminBackend({ enabled: true, base_url: "http://localhost:5000/v1", api_key_last4: "9876" });
    renderAppAt("/admin/audio");
    const speed = await screen.findByRole("spinbutton", { name: "Vitesse" });
    await user.clear(speed);
    await user.type(speed, "1.5");
    await user.click(within(screen.getByRole("region", { name: "Lecture à voix haute" })).getByRole("button", { name: "Enregistrer" }));
    await screen.findByText("Réglages audio enregistrés");
    expect(saved[0]).not.toHaveProperty("api_key");
    expect(saved[0].speed).toBe(1.5);

    await user.click(screen.getByRole("switch", { name: "Retirer la clé enregistrée" }));
    await user.click(within(screen.getByRole("region", { name: "Lecture à voix haute" })).getByRole("button", { name: "Enregistrer" }));
    await waitFor(() => expect(saved).toHaveLength(2));
    expect(saved[1].api_key).toBe("");
    await waitFor(() => expect(screen.queryByText(/Clé enregistrée/)).not.toBeInTheDocument());
  });
});

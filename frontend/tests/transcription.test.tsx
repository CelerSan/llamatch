import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import type { Conversation } from "../src/api/conversations.ts";
import { renderAppAt } from "./render.tsx";
import { server } from "./server.ts";

const NOW = new Date().toISOString();

function gate() {
  let open!: () => void;
  const promise = new Promise<void>((resolve) => (open = resolve));
  return { promise, open };
}

function conversation() {
  server.use(
    http.get("*/api/conversations/7", () =>
      HttpResponse.json({
        id: "7",
        title: "Audio",
        created_at: NOW,
        updated_at: NOW,
        current_leaf_id: null,
        last_provider_id: 3,
        last_model: "fake-echo",
        messages: [],
      } satisfies Conversation),
    ),
  );
}

describe("audio recordings", () => {
  it("are transcribed while uploaded, with the chosen model", async () => {
    conversation();
    const uploads: Record<string, unknown>[] = [];
    const transcribed = gate();
    server.use(
      http.post("*/api/attachments", async ({ request }) => {
        uploads.push((await request.json()) as Record<string, unknown>);
        await transcribed.promise;
        return HttpResponse.json(
          { id: 70, filename: "reunion.mp3", mime_type: "audio/mpeg", size: 2_400_000, created_at: NOW, tokens: 850 },
          { status: 201 },
        );
      }),
    );
    renderAppAt("/c/7");
    await screen.findByRole("button", { name: /^Modèle : / });
    const input = screen.getByTestId("file-input") as HTMLInputElement;
    for (const accepted of ["audio/*", ".mp3", ".wav", ".ogg", ".flac", ".m4a"]) {
      expect(input.accept).toContain(accepted);
    }
    fireEvent.change(input, { target: { files: [new File(["ID3"], "reunion.mp3", { type: "audio/mpeg" })] } });
    const card = await screen.findByTestId("attachment-card");
    expect(card).toHaveTextContent("Envoi et transcription…");
    await waitFor(() => expect(uploads).toHaveLength(1));
    expect(uploads[0]).toMatchObject({ filename: "reunion.mp3", provider_id: 3, model: "fake-echo" });
    transcribed.open();
    await waitFor(() => expect(card).toHaveTextContent("reunion.mp3MP3 · 2,3 Mo · ≈ 850 tokens"));
  });

  it("a refused transcription is shown in the card", async () => {
    conversation();
    server.use(
      http.post("*/api/attachments", () =>
        HttpResponse.json(
          { detail: "La transcription est désactivée et ce modèle ne comprend pas l'audio (Administration > Système > Audio et vidéo)." },
          { status: 422 },
        ),
      ),
    );
    renderAppAt("/c/7");
    await screen.findByRole("button", { name: /^Modèle : / });
    fireEvent.change(screen.getByTestId("file-input"), {
      target: { files: [new File(["RIFF"], "note.wav", { type: "audio/wav" })] },
    });
    expect(await screen.findByRole("alert")).toHaveTextContent("La transcription est désactivée");
  });
});

const section = () =>
  within(screen.getByRole("region", { name: "Transcription des fichiers audio" }));

describe("Administration > Audio et vidéo > transcription", () => {
  function backend(initial: Record<string, unknown>) {
    const saved: Record<string, unknown>[] = [];
    let current = {
      engine: "off",
      local_model: "",
      local_models: [] as string[],
      language: "",
      api_base_url: "",
      api_key_last4: null as string | null,
      api_model: "whisper-1",
      ...initial,
    };
    server.use(
      http.get("*/api/admin/tts", () =>
        HttpResponse.json({ enabled: false, base_url: "", api_key_last4: null, model: "tts-1", voice: "alloy", speed: 1 }),
      ),
      http.get("*/api/admin/transcription", () => HttpResponse.json(current)),
      http.put("*/api/admin/transcription", async ({ request }) => {
        const body = (await request.json()) as Record<string, unknown>;
        saved.push(body);
        const { api_key, ...rest } = body;
        current = { ...current, ...rest, api_key_last4: api_key ? String(api_key).slice(-4) : current.api_key_last4 } as typeof current;
        return HttpResponse.json(current);
      }),
    );
    return saved;
  }

  it("uses the Whisper model included in Llamatch", async () => {
    const user = userEvent.setup();
    const saved = backend({ engine: "local", local_models: ["base", "small"], local_model: "small" });
    renderAppAt("/admin/audio");
    const engine = await screen.findByRole("combobox", { name: "Moteur de transcription" });
    expect(engine).toHaveValue("local");
    const model = screen.getByRole("combobox", { name: "Modèle Whisper" });
    expect(within(model).getAllByRole("option").map((o) => o.textContent)).toEqual(["base", "small"]);
    await user.selectOptions(model, "base");
    await user.type(screen.getByRole("textbox", { name: "Langue parlée" }), "fr");
    await user.click(section().getByRole("button", { name: "Enregistrer" }));
    expect(await screen.findByText("Réglages de transcription enregistrés")).toBeInTheDocument();
    expect(saved).toEqual([
      { engine: "local", local_model: "base", language: "fr", api_base_url: "", api_model: "whisper-1" },
    ]);
  });

  it("without a local model, offers an API", async () => {
    const user = userEvent.setup();
    const saved = backend({});
    renderAppAt("/admin/audio");
    const engine = await screen.findByRole("combobox", { name: "Moteur de transcription" });
    expect(within(engine).getByRole("option", { name: "Locale (aucun modèle Whisper inclus)" })).toBeDisabled();
    await user.selectOptions(engine, "api");
    await user.type(screen.getByRole("textbox", { name: "Adresse du serveur de transcription" }), "http://localhost:8000/v1");
    await user.type(screen.getByLabelText("Clé API de transcription (facultative)"), "sk-stt-1234");
    await user.click(section().getByRole("button", { name: "Enregistrer" }));
    await screen.findByText("Réglages de transcription enregistrés");
    expect(saved[0]).toEqual({
      engine: "api",
      local_model: "",
      language: "",
      api_base_url: "http://localhost:8000/v1",
      api_model: "whisper-1",
      api_key: "sk-stt-1234",
    });
    expect(screen.getByText(/Clé enregistrée : ••••1234/)).toBeInTheDocument();
  });
});

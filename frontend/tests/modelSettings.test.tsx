import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import type { Conversation, Message } from "../src/api/conversations.ts";
import { type DefaultSettings, type PersonalSettings, parseNumber } from "../src/api/modelSettings.ts";
import { renderAppAt } from "./render.tsx";
import { ALICE, server } from "./server.ts";

const NOW = "2026-11-19T10:00:00Z";
const EMPTY: DefaultSettings = {
  temperature: null,
  top_p: null,
  max_context: null,
  max_tokens: null,
  system_prompt: null,
  include_reasoning: null,
  supports_vision: null,
  supports_video: null,
  supports_audio: null,
  transcription: null,
  media_history: null,
  thinking_budget: null,
  tools_enabled: null,
  excluded_tools: null,
};

function settingsBackend(
  defaults: DefaultSettings = EMPTY,
  mine: PersonalSettings = { temperature: null, system_prompt: null },
) {
  const state: { put: unknown } = { put: null };
  server.use(
    http.get("*/api/model-settings", () => HttpResponse.json({ defaults, mine })),
    http.put("*/api/model-settings", async ({ request }) => {
      state.put = await request.json();
      const body = state.put as { temperature: number | null; system_prompt: string | null };
      return HttpResponse.json({
        defaults,
        mine: { temperature: body.temperature, system_prompt: body.system_prompt },
      });
    }),
  );
  return state;
}

async function openSettings(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole("button", { name: /^Modèle : fake-echo/ }));
  await user.click(await screen.findByRole("button", { name: /^Personnaliser fake-echo…/ }));
  return screen.findByRole("dialog", { name: "Personnaliser fake-echo" });
}

describe("quick settings of the chosen model", () => {
  it("saves the user's own temperature and system prompt", async () => {
    const user = userEvent.setup();
    const backend = settingsBackend({ ...EMPTY, temperature: 0.2, system_prompt: "Sois poli." });
    renderAppAt("/");
    const dialog = await openSettings(user);
    const temperature = within(dialog).getByLabelText("Température");
    expect(temperature).toHaveAttribute("placeholder", "défaut : 0.2");
    expect(within(dialog).getByLabelText("Prompt système")).toHaveAttribute("placeholder", "Sois poli.");

    await user.type(temperature, "0,8");
    await user.type(within(dialog).getByLabelText("Prompt système"), "Tu réponds comme un pirate.");
    await user.click(within(dialog).getByRole("button", { name: "Enregistrer" }));

    await waitFor(() =>
      expect(backend.put).toEqual({
        provider_id: 3,
        model_id: "fake-echo",
        temperature: 0.8,
        system_prompt: "Tu réponds comme un pirate.",
        excluded_tools: [],
      }),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(await screen.findByText("Réglages enregistrés")).toBeInTheDocument();
  });

  it("refuses a temperature out of range without saving", async () => {
    const user = userEvent.setup();
    const backend = settingsBackend();
    renderAppAt("/");
    const dialog = await openSettings(user);
    await user.type(within(dialog).getByLabelText("Température"), "3");
    expect(within(dialog).getByText("La température doit être comprise entre 0 et 2.")).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Enregistrer" }));
    expect(backend.put).toBeNull();
  });

  it("emptying the fields goes back to the defaults", async () => {
    const user = userEvent.setup();
    const backend = settingsBackend(EMPTY, { temperature: 1.1, system_prompt: "Ancien" });
    renderAppAt("/");
    const dialog = await openSettings(user);
    await user.clear(within(dialog).getByLabelText("Température"));
    await user.clear(within(dialog).getByLabelText("Prompt système"));
    await user.click(within(dialog).getByRole("button", { name: "Enregistrer" }));
    await waitFor(() =>
      expect(backend.put).toEqual({
        provider_id: 3,
        model_id: "fake-echo",
        temperature: null,
        system_prompt: null,
        excluded_tools: [],
      }),
    );
  });

  it("administrators reach the defaults for everyone; simple users do not", async () => {
    const user = userEvent.setup();
    settingsBackend();
    const { unmount } = renderAppAt("/");
    const dialog = await openSettings(user);
    expect(within(dialog).getByRole("link", { name: "Valeurs par défaut pour tous…" })).toHaveAttribute(
      "href",
      "/admin/models?model=3%3A%3Afake-echo",
    );
    unmount();

    server.use(http.get("*/api/auth/me", () => HttpResponse.json(ALICE)));
    renderAppAt("/");
    const userDialog = await openSettings(user);
    expect(within(userDialog).queryByRole("link")).not.toBeInTheDocument();
  });
});

describe("Administration > Modèles", () => {
  function adminBackend() {
    const state: { saved: unknown[] } = { saved: [] };
    server.use(
      http.get("*/api/admin/model-settings", () =>
        HttpResponse.json([{ provider_id: 2, model_id: "Qwen3.6-35B-A3B", ...EMPTY, max_context: 32768 }]),
      ),
      http.put("*/api/admin/model-settings", async ({ request }) => {
        const body = await request.json();
        state.saved.push(body);
        return HttpResponse.json(body);
      }),
    );
    return state;
  }

  it("lists every model, opens the one asked for, and saves its defaults", async () => {
    const user = userEvent.setup();
    const backend = adminBackend();
    renderAppAt("/admin/models?model=2%3A%3AQwen3.6-35B-A3B");
    const tabs = within(await screen.findByRole("navigation", { name: "Modèles" }));
    expect(tabs.getByRole("link", { name: "Modèles" })).toHaveAttribute("aria-current", "page");
    // The library: one section per provider, the model asked for opened on the right.
    const qwenGroup = await screen.findByRole("region", { name: "Qwen 35B" });
    const qwen = within(qwenGroup).getByRole("button", { name: /^Qwen3\.6-35B-A3B/ });
    expect(qwen).toHaveAttribute("aria-current", "true");
    expect(qwen).toHaveTextContent("1 réglage");
    expect(screen.getByRole("button", { name: /^fake-echo/ })).not.toHaveAttribute("aria-current");
    expect(screen.getByRole("complementary", { name: "Fiche de Qwen3.6-35B-A3B" })).toBeInTheDocument();

    const context = screen.getByLabelText("Contexte maximum (tokens)");
    expect(context).toHaveValue("32768");
    await user.type(screen.getByLabelText("Température"), "0.6");
    await user.type(screen.getByLabelText("Prompt système"), "Tu réponds toujours comme un pirate.");
    await user.click(screen.getByRole("button", { name: "Enregistrer" }));
    await waitFor(() =>
      expect(backend.saved).toEqual([
        {
          provider_id: 2,
          model_id: "Qwen3.6-35B-A3B",
          temperature: 0.6,
          top_p: null,
          max_context: 32768,
          max_tokens: null,
          system_prompt: "Tu réponds toujours comme un pirate.",
          include_reasoning: null,
          supports_vision: null,
          supports_video: null,
          supports_audio: null,
          transcription: null,
          media_history: null,
          thinking_budget: null,
          tools_enabled: null,
          excluded_tools: null,
        },
      ]),
    );

    await user.click(screen.getByRole("button", { name: "Revenir aux valeurs du serveur" }));
    expect(await screen.findByRole("dialog")).toHaveTextContent("effacés, pour tous");
    expect(backend.saved).toHaveLength(1);
    await user.click(screen.getByRole("button", { name: "Effacer les réglages" }));
    await waitFor(() => expect(backend.saved).toHaveLength(2));
    expect(backend.saved[1]).toEqual({ provider_id: 2, model_id: "Qwen3.6-35B-A3B", ...EMPTY });
    expect(context).toHaveValue("");
  });

  it("a model chooses its transcription and the media of older messages (steps 29d, 29f)", async () => {
    const user = userEvent.setup();
    const backend = adminBackend();
    renderAppAt("/admin/models?model=2%3A%3AQwen3.6-35B-A3B");
    const media = await screen.findByRole("combobox", { name: "Images, sons et vidéos des anciens messages" });
    expect(media).toHaveValue("");
    await user.selectOptions(media, "all");
    await user.selectOptions(screen.getByRole("combobox", { name: "Transcription des fichiers audio" }), "api");
    await user.click(screen.getByRole("button", { name: "Enregistrer" }));
    await waitFor(() => expect(backend.saved).toHaveLength(1));
    expect(backend.saved[0]).toMatchObject({ media_history: "all", transcription: "api" });
  });

  it("checks the values before saving", async () => {
    const user = userEvent.setup();
    const backend = adminBackend();
    renderAppAt("/admin/models?model=2%3A%3AQwen3.6-35B-A3B");
    const context = await screen.findByLabelText("Contexte maximum (tokens)");
    await user.clear(context);
    await user.type(context, "100");
    await user.type(screen.getByLabelText("Top-p"), "abc");
    expect(screen.getByText("Le contexte maximum doit être un entier d'au moins 256.")).toBeInTheDocument();
    expect(screen.getByText("Nombre invalide.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Enregistrer" }));
    expect(backend.saved).toEqual([]);
  });
});

describe("context limit warning", () => {
  it("an answer tells when old messages were left out", async () => {
    const base = {
      reasoning: null,
      provider_id: 3,
      provider_name: "Faux LLM",
      model: "fake-echo",
      status: "complete",
      created_at: NOW,
      updated_at: NOW,
      sibling_count: 1,
      sibling_position: 1,
      sibling_ids: [] as number[],
      attachments: [] as never[],
    } as const;
    const messages: Message[] = [
      { ...base, id: 1, parent_id: null, role: "user", content: "suite", metadata: {} },
      {
        ...base,
        id: 2,
        parent_id: 1,
        role: "assistant",
        content: "Écho : suite",
        metadata: { trimmed_messages: 4, max_context: 4096 },
      },
    ];
    server.use(
      http.get("*/api/conversations/5", () =>
        HttpResponse.json({
          id: "5",
          title: "Long",
          created_at: NOW,
          updated_at: NOW,
          current_leaf_id: 2,
          last_provider_id: 3,
          last_model: "fake-echo",
          messages,
        } satisfies Conversation),
      ),
    );
    renderAppAt("/c/5");
    expect(
      await screen.findByText(
        /^Les 4 plus anciens messages n'ont pas été envoyés au modèle \(contexte limité à 4\s096 tokens\)\.$/,
      ),
    ).toBeInTheDocument();
  });
});

describe("parseNumber", () => {
  it("accepts a comma or a dot, empty means none", () => {
    expect(parseNumber("0,7")).toBe(0.7);
    expect(parseNumber(" 12 ")).toBe(12);
    expect(parseNumber("")).toBeNull();
    expect(parseNumber("1e3")).toBeNaN();
  });
});

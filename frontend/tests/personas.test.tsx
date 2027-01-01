/** Step 42: personas — page, choice in the picker, default of a workspace, answers. */
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import axe from "axe-core";
import { http, HttpResponse } from "msw";
import { afterEach, describe, expect, it } from "vitest";
import type { Persona, PersonaInput } from "../src/api/personas.ts";
import type { WorkspaceChanges } from "../src/api/workspaces.ts";
import { renderAppAt } from "./render.tsx";
import { PERSONAL, server } from "./server.ts";

const NOW = "2026-12-31T10:00:00Z";
const PROF: Persona = {
  id: "ProfProfProf",
  name: "Prof de maths",
  avatar_url: null,
  provider_id: 2,
  provider_name: "Local",
  model: "Qwen3.6-35B-A3B",
  system_prompt: "Tu expliques simplement.",
  temperature: 0.3,
  top_p: null,
  max_tokens: null,
  workspace_id: null,
  allowed_tools: null,
  tool_modes: {},
  available: true,
  created_at: NOW,
  updated_at: NOW,
};

afterEach(() => window.localStorage.clear());

function backend(personas: Persona[] = [PROF], workspace = PERSONAL) {
  const state = {
    personas,
    saved: [] as { id: string | null; input: PersonaInput }[],
    pictures: [] as string[],
    patches: [] as WorkspaceChanges[],
    sent: [] as Record<string, unknown>[],
    refusePicture: false,
  };
  server.use(
    http.get("*/api/workspaces", () => HttpResponse.json([workspace])),
    http.patch("*/api/workspaces/:id", async ({ request }) => {
      const changes = (await request.json()) as WorkspaceChanges;
      state.patches.push(changes);
      return HttpResponse.json({ ...workspace, ...changes });
    }),
    http.get("*/api/personas", () => HttpResponse.json(state.personas)),
    http.post("*/api/personas", async ({ request }) => {
      const input = (await request.json()) as PersonaInput;
      state.saved.push({ id: null, input });
      const made = { ...PROF, ...input, id: "NouvelleNouv" };
      state.personas = [...state.personas, made];
      return HttpResponse.json(made, { status: 201 });
    }),
    http.put("*/api/personas/:id", async ({ params, request }) => {
      const input = (await request.json()) as PersonaInput;
      state.saved.push({ id: String(params.id), input });
      return HttpResponse.json({ ...PROF, ...input, id: String(params.id) });
    }),
    http.put("*/api/personas/:id/avatar", async ({ params, request }) => {
      if (state.refusePicture) return HttpResponse.json({ detail: "Image abîmée." }, { status: 422 });
      state.pictures.push(((await request.json()) as { data_base64: string }).data_base64);
      return HttpResponse.json({ ...PROF, id: String(params.id), avatar_url: "/x" });
    }),
    http.delete("*/api/personas/:id", ({ params }) => {
      state.personas = state.personas.filter((p) => p.id !== params.id);
      return new HttpResponse(null, { status: 204 });
    }),
    http.post("*/api/conversations", () =>
      HttpResponse.json(
        { id: "conv1", title: "Essai", workspace_id: workspace.id, created_at: NOW, updated_at: NOW },
        { status: 201 },
      ),
    ),
    http.post("*/api/conversations/:id/messages", async ({ request }) => {
      state.sent.push((await request.json()) as Record<string, unknown>);
      return HttpResponse.json({ detail: "Arrêt du test." }, { status: 500 });
    }),
  );
  return state;
}

function conversation(fields: Record<string, unknown>) {
  server.use(
    http.get("*/api/conversations/conv1", () =>
      HttpResponse.json({
        id: "conv1",
        title: "Essai",
        workspace_id: PERSONAL.id,
        created_at: NOW,
        updated_at: NOW,
        current_leaf_id: null,
        last_provider_id: 2,
        last_model: "Qwen3.6-35B-A3B",
        messages: [],
        ...fields,
      }),
    ),
  );
}

const picker = (name: RegExp) => screen.findByRole("button", { name });
const message = () => screen.findByRole("textbox", { name: "Message" });

describe("personas page", () => {
  it("creates one, with its picture", async () => {
    const state = backend([]);
    const user = userEvent.setup();
    renderAppAt("/settings/personas");
    expect(await screen.findByText("Aucune persona pour l'instant.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Nouvelle persona" }));
    const dialog = await screen.findByRole("dialog", { name: "Nouvelle persona" });
    const save = within(dialog).getByRole("button", { name: "Enregistrer" });
    expect(save).toBeDisabled();
    await user.type(within(dialog).getByLabelText("Nom"), "Prof");
    await waitFor(() => expect(within(dialog).getByLabelText("Modèle")).toBeEnabled());
    await user.selectOptions(within(dialog).getByLabelText("Modèle"), "Qwen3.6-35B-A3B");
    await user.type(within(dialog).getByLabelText("Prompt système"), "Explique.");
    await user.type(within(dialog).getByLabelText("Température"), "0,5");
    await user.upload(
      within(dialog).getByLabelText("Choisir une image"),
      new File(["x"], "a.png", { type: "image/png" }),
    );
    await user.click(save);
    expect(await screen.findByText("Persona créée")).toBeInTheDocument();
    expect(state.saved).toEqual([
      {
        id: null,
        input: {
          name: "Prof",
          provider_id: 2,
          model: "Qwen3.6-35B-A3B",
          system_prompt: "Explique.",
          temperature: 0.5,
          top_p: null,
          max_tokens: null,
          workspace_id: null,
          allowed_tools: null,
          tool_modes: {},
        },
      },
    ]);
    expect(state.pictures).toHaveLength(1);
    expect(await screen.findByText("Prof")).toBeInTheDocument();
  });

  it("does not create it twice when the picture is refused", async () => {
    const state = backend([]);
    state.refusePicture = true;
    const user = userEvent.setup();
    renderAppAt("/settings/personas");
    await user.click(await screen.findByRole("button", { name: "Nouvelle persona" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText("Nom"), "Prof");
    await waitFor(() => expect(within(dialog).getByLabelText("Modèle")).toBeEnabled());
    await user.selectOptions(within(dialog).getByLabelText("Modèle"), "Qwen3.6-35B-A3B");
    await user.upload(
      within(dialog).getByLabelText("Choisir une image"),
      new File(["x"], "a.png", { type: "image/png" }),
    );
    await user.click(within(dialog).getByRole("button", { name: "Enregistrer" }));
    expect(await within(dialog).findByText("Image abîmée.")).toBeInTheDocument();
    state.refusePicture = false;
    await user.click(within(dialog).getByRole("button", { name: "Enregistrer" }));
    await waitFor(() => expect(state.pictures).toHaveLength(1));
    expect(state.saved.map((s) => s.id)).toEqual([null, "NouvelleNouv"]);
  });

  it("refuses wrong values and files that are not pictures", async () => {
    backend();
    const user = userEvent.setup({ applyAccept: false });
    renderAppAt("/settings/personas");
    await user.click(await screen.findByRole("button", { name: "Modifier « Prof de maths »" }));
    const dialog = await screen.findByRole("dialog");
    const temperature = within(dialog).getByLabelText("Température");
    await user.clear(temperature);
    await user.type(temperature, "5");
    expect(within(dialog).getByText("Entre 0 et 2.")).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Enregistrer" })).toBeDisabled();
    await user.upload(
      within(dialog).getByLabelText("Choisir une image"),
      new File(["<svg/>"], "a.svg", { type: "image/svg+xml" }),
    );
    expect(within(dialog).getByRole("alert")).toHaveTextContent("PNG, JPEG ou WebP seulement");
  });

  it("asks before losing what was typed, by a click beside it, Escape or « Annuler » (U42)", async () => {
    const state = backend();
    const user = userEvent.setup();
    renderAppAt("/settings/personas");
    const open = async () => {
      await user.click(await screen.findByRole("button", { name: "Modifier « Prof de maths »" }));
      const dialog = await screen.findByRole("dialog", { name: /Prof de maths/ });
      await waitFor(() => expect(within(dialog).getByLabelText("Modèle")).toBeEnabled());
      return dialog;
    };
    const question = () => screen.findByRole("dialog", { name: "Modifications non enregistrées" });
    const beside = () => user.click(document.querySelector(".bg-overlay")!);

    // Nothing typed: it simply closes.
    await open();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());

    let dialog = await open();
    await user.type(within(dialog).getByLabelText("Prompt système"), " Et tu souris.");
    await beside();
    await user.click(within(await question()).getByRole("button", { name: "Revenir à ma saisie" }));
    expect(within(dialog).getByLabelText("Prompt système")).toHaveValue("Tu expliques simplement. Et tu souris.");

    within(dialog).getByLabelText("Nom").focus();
    await user.keyboard("{Escape}");
    await user.click(within(await question()).getByRole("button", { name: "Revenir à ma saisie" }));

    await user.click(within(dialog).getByRole("button", { name: "Annuler" }));
    await user.click(within(await question()).getByRole("button", { name: "Ne pas enregistrer" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(state.saved).toEqual([]);

    // « Enregistrer » in the question saves, then closes.
    dialog = await open();
    await user.type(within(dialog).getByLabelText("Prompt système"), " Vraiment.");
    await beside();
    await user.click(within(await question()).getByRole("button", { name: "Enregistrer" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(state.saved.map((s) => s.input.system_prompt)).toEqual(["Tu expliques simplement. Vraiment."]);
  });

  it("changes and deletes one, and is accessible", async () => {
    const state = backend();
    const user = userEvent.setup();
    const { container } = renderAppAt("/settings/personas");
    await user.click(await screen.findByRole("button", { name: "Modifier « Prof de maths »" }));
    const dialog = await screen.findByRole("dialog");
    const name = within(dialog).getByLabelText("Nom");
    expect(name).toHaveValue("Prof de maths");
    await waitFor(() => expect(within(dialog).getByLabelText("Modèle")).toBeEnabled());
    await user.clear(name);
    await user.type(name, "Prof");
    await user.click(within(dialog).getByRole("button", { name: "Enregistrer" }));
    await waitFor(() => expect(state.saved[0]).toMatchObject({ id: PROF.id, input: { name: "Prof", temperature: 0.3 } }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());

    const results = await axe.run(container, { rules: { "color-contrast": { enabled: false } } });
    expect(results.violations).toEqual([]);
    await user.click(screen.getByRole("button", { name: "Supprimer « Prof de maths »" }));
    await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Supprimer" }));
    expect(await screen.findByText("Aucune persona pour l'instant.")).toBeInTheDocument();
  });
});

describe("in the chat", () => {
  it("is chosen beside the models, and sent; choosing a model leaves it", async () => {
    const state = backend();
    const user = userEvent.setup();
    renderAppAt(`/w/${PERSONAL.id}`);
    await user.click(await picker(/^Modèle : /));
    const group = await screen.findByRole("group", { name: "Personas" });
    await user.click(within(group).getByRole("option", { name: /Prof de maths/ }));
    expect(await picker(/^Persona : Prof de maths \(Qwen3.6-35B-A3B\)/)).toBeInTheDocument();
    await user.type(await message(), "bonjour{Enter}");
    await waitFor(() => expect(state.sent).toHaveLength(1));
    expect(state.sent[0]).toMatchObject({
      persona_id: PROF.id,
      provider_id: 2,
      model: "Qwen3.6-35B-A3B",
    });
  });

  it("leaves the persona for a model", async () => {
    const state = backend([PROF], { ...PERSONAL, default_persona_id: PROF.id });
    const user = userEvent.setup();
    renderAppAt(`/w/${PERSONAL.id}`);
    // The default persona of the workspace is there from the start.
    await user.click(await picker(/^Persona : Prof de maths/));
    const models = await screen.findByRole("listbox", { name: "Modèles" });
    await user.click(within(models).getByRole("option", { name: /^Qwen3.6-35B-A3B/ }));
    expect(await picker(/^Modèle : Qwen3.6/)).toBeInTheDocument();
    await user.type(await message(), "bonjour{Enter}");
    await waitFor(() => expect(state.sent[0]).toMatchObject({ persona_id: null }));
  });

  it("does not offer those of another workspace, nor those that cannot answer", async () => {
    backend([
      { ...PROF, id: "ailleurs", name: "Ailleurs", workspace_id: "AutreAutreAu" },
      { ...PROF, id: "eteinte", name: "Éteinte", available: false },
      PROF,
    ]);
    const user = userEvent.setup();
    renderAppAt(`/w/${PERSONAL.id}`);
    await user.click(await picker(/^Modèle : /));
    const group = await screen.findByRole("group", { name: "Personas" });
    expect(within(group).getAllByRole("option")).toHaveLength(1);
  });

  it("is named in the details of its answers, and stays chosen", async () => {
    backend();
    const answer = (id: number, persona: unknown) => ({
      id,
      parent_id: null,
      role: "assistant",
      content: "Voilà.",
      reasoning: null,
      provider_id: 2,
      provider_name: "Local",
      model: "Qwen3.6-35B-A3B",
      status: "complete",
      metadata: persona ? { persona } : {},
      created_at: NOW,
      updated_at: NOW,
      sibling_count: 1,
      sibling_position: 1,
      sibling_ids: [id],
      attachments: [],
    });
    conversation({
      persona_id: PROF.id,
      messages: [
        answer(1, { id: PROF.id, name: "Ancien nom" }),
        answer(2, { id: "supprimee", name: "Disparue" }),
        answer(3, null),
      ],
    });
    renderAppAt(`/w/${PERSONAL.id}/c/conv1`);
    const user = userEvent.setup();
    const answers = await screen.findAllByRole("article", { name: "Réponse de l'assistant" });
    for (const [index, name] of ["Prof de maths", "Disparue", null].entries()) {
      await user.click(within(answers[index]).getByRole("button", { name: "Plus d'actions" }));
      const menu = await screen.findByRole("menu");
      if (name) await waitFor(() => expect(within(menu).getByTestId("answer-persona").lastChild).toHaveTextContent(name));
      else expect(within(menu).queryByTestId("answer-persona")).not.toBeInTheDocument();
      expect(within(menu).getByText("Qwen3.6-35B-A3B")).toBeInTheDocument();
      await user.keyboard("{Escape}");
      await waitFor(() => expect(screen.queryByRole("menu")).not.toBeInTheDocument());
    }
    expect(await picker(/^Persona : Prof de maths/)).toBeInTheDocument();
  });

  it("says when the conversation's persona cannot answer any more", async () => {
    backend([{ ...PROF, available: false, provider_id: null, provider_name: null }]);
    conversation({ persona_id: PROF.id });
    renderAppAt(`/w/${PERSONAL.id}/c/conv1`);
    expect(await screen.findByText(/La persona « Prof de maths » n'est pas disponible/)).toBeInTheDocument();
  });
});

it("is set as the default persona of a workspace", async () => {
  const state = backend();
  const user = userEvent.setup();
  renderAppAt(`/w/${PERSONAL.id}/settings`);
  const general = await screen.findByRole("region", { name: "Général" });
  await within(general).findByRole("option", { name: "Prof de maths" });
  await user.selectOptions(within(general).getByLabelText("Persona par défaut"), "Prof de maths");
  await user.click(within(general).getByRole("button", { name: "Enregistrer" }));
  await waitFor(() => expect(state.patches).toEqual([{ default_persona_id: PROF.id }]));
});

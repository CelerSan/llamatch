/** Redesign, step 2: the menu « + » of the message input (additions, tools, « Rétablir »). */
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it, vi } from "vitest";
import { PLUS, renderAppAt } from "./render.tsx";
import { PERSONAL, server } from "./server.ts";

const field = () => screen.getByRole("textbox", { name: "Message" });
const plus = () => screen.getByRole("button", { name: PLUS });

async function open() {
  const user = userEvent.setup();
  renderAppAt(`/w/${PERSONAL.id}`);
  await screen.findByRole("button", { name: /^Modèle : / });
  await user.click(plus());
  return { user, menu: await screen.findByRole("dialog", { name: "Ajouts et outils" }) };
}

const withCommand = () =>
  server.use(
    http.get("*/api/commands", () =>
      HttpResponse.json([
        {
          id: "abcdefghijkl",
          name: "resume",
          description: "Résumer",
          instructions: "Résume.",
          created_at: PERSONAL.created_at,
          updated_at: PERSONAL.created_at,
        },
      ]),
    ),
  );

describe("additions", () => {
  it("« Joindre un fichier » opens the file chooser; Escape gives the focus back", async () => {
    const { user, menu } = await open();
    const chooser = vi.spyOn(screen.getByTestId<HTMLInputElement>("file-input"), "click");
    await user.click(within(menu).getByRole("button", { name: "Joindre un fichier" }));
    expect(chooser).toHaveBeenCalledOnce();
    await waitFor(() => expect(menu).not.toBeInTheDocument());
    await user.click(plus());
    await user.keyboard("{Escape}");
    await waitFor(() => expect(plus()).toHaveFocus());
  });

  it("a command is put before the message already written", async () => {
    withCommand();
    const { user } = await open();
    await user.keyboard("{Escape}");
    await user.type(field(), "Mon texte");
    await user.click(plus());
    await user.click(await screen.findByRole("button", { name: "Utiliser une commande" }));
    await user.click(await screen.findByRole("option", { name: /\/resume/ }));
    expect(field()).toHaveValue("/resume Mon texte");
    expect(field()).toHaveFocus();
  });

  it("without any command, the line says so", async () => {
    const { menu } = await open();
    expect(within(menu).getByRole("button", { name: /^Utiliser une commande/ })).toBeDisabled();
    expect(within(menu).getByText("Tu n'as pas encore de commande.")).toBeInTheDocument();
  });

  it("a web page goes to the workspace's documents; the message is not sent", async () => {
    const pages: unknown[] = [];
    const created = vi.fn();
    server.use(
      http.post("*/api/workspaces/:id/documents/page", async ({ request }) => {
        pages.push(await request.json());
        return HttpResponse.json({}, { status: 201 });
      }),
      http.post("*/api/conversations", () => {
        created();
        return HttpResponse.json({ detail: "non" }, { status: 500 });
      }),
    );
    const { user } = await open();
    await user.keyboard("{Escape}");
    await user.type(field(), "Brouillon");
    await user.click(plus());
    await user.click(await screen.findByRole("button", { name: "Ajouter une page web aux documents" }));
    const dialog = await screen.findByRole("dialog", { name: "Ajouter une page web" });
    await user.type(within(dialog).getByRole("textbox"), "https://exemple.test/a{Enter}");
    expect(await screen.findByText("Page ajoutée aux documents")).toBeInTheDocument();
    expect(pages).toHaveLength(1);
    expect(created).not.toHaveBeenCalled();
    expect(field()).toHaveValue("Brouillon");
  });
});

describe("tools changed", () => {
  it("nothing changed: no dot, no « Rétablir »", async () => {
    const { menu } = await open();
    expect(screen.queryByTestId("tools-changed")).not.toBeInTheDocument();
    expect(within(menu).queryByRole("button", { name: "Rétablir" })).not.toBeInTheDocument();
  });

  it("a dot and the button's name say so; « Rétablir » goes back to the workspace's values", async () => {
    server.use(
      http.get("*/api/workspaces", () =>
        HttpResponse.json([{ ...PERSONAL, switches: { ...PERSONAL.switches, cards: false } }]),
      ),
    );
    const { user, menu } = await open();
    const cards = within(menu).getByRole("switch", { name: "Cartes" });
    expect(cards).not.toBeChecked(); // the workspace's own choice is not a change
    expect(screen.queryByTestId("tools-changed")).not.toBeInTheDocument();
    await user.click(cards);
    await user.click(within(menu).getByRole("switch", { name: "Corriger automatiquement" }));
    await user.click(within(menu).getByRole("switch", { name: "Artefacts" })); // hides the line above
    expect(screen.getByTestId("tools-changed")).toBeInTheDocument();
    expect(within(menu).getByRole("status")).toHaveTextContent("Outils modifiés");
    await user.click(within(menu).getByRole("button", { name: "Rétablir" }));
    expect(cards).not.toBeChecked();
    expect(within(menu).getByRole("switch", { name: "Artefacts" })).toBeChecked();
    expect(within(menu).getByRole("switch", { name: "Corriger automatiquement" })).toBeChecked();
    expect(screen.queryByTestId("tools-changed")).not.toBeInTheDocument();
    await user.keyboard("{Escape}");
    expect(await screen.findByRole("button", { name: "Ajouter" })).toHaveFocus();
  });

  it("« Rétablir » also ticks the model's tools again, and says it goes beyond this conversation", async () => {
    const defaults = { temperature: null, system_prompt: null, tools_enabled: true, excluded_tools: ["interdit"] };
    let mine: Record<string, unknown> = { temperature: 0.7, system_prompt: "Bref.", excluded_tools: ["calculator"] };
    const puts: Record<string, unknown>[] = [];
    server.use(
      http.get("*/api/model-settings", () => HttpResponse.json({ defaults, mine })),
      http.put("*/api/model-settings", async ({ request }) => {
        mine = (await request.json()) as Record<string, unknown>;
        puts.push(mine);
        return HttpResponse.json({ defaults, mine });
      }),
      http.get("*/api/tools", () =>
        HttpResponse.json(
          ["calculator", "interdit"].map((name) => ({ name, description: "", category: "demo", group: "Démonstration" })),
        ),
      ),
    );
    const { user, menu } = await open();
    expect(await within(menu).findByText("0/1")).toBeInTheDocument();
    expect(screen.getByTestId("tools-changed")).toBeInTheDocument();
    expect(within(menu).getByText(/recoche aussi les outils de ce modèle, dans toutes tes conversations/)).toBeInTheDocument();
    await user.click(within(menu).getByRole("button", { name: "Rétablir" }));
    expect(await within(menu).findByText("1/1")).toBeInTheDocument();
    await waitFor(() =>
      expect(puts).toEqual([expect.objectContaining({ temperature: 0.7, system_prompt: "Bref.", excluded_tools: [] })]),
    );
    expect(screen.queryByTestId("tools-changed")).not.toBeInTheDocument();
  });
});

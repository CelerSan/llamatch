/** Step 62: the « Commandes » page, the list opened by "/", and "/name" in a conversation. */
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it, vi } from "vitest";
import { type Command, type CommandInput, messageCommand } from "../src/api/commands.ts";
import Composer from "../src/chat/Composer.tsx";
import CommandMessage from "../src/commands/CommandMessage.tsx";
import { renderAppAt } from "./render.tsx";
import { PERSONAL, server } from "./server.ts";

const command = (name: string, description = ""): Command => ({
  id: `id-${name}`.padEnd(12, "x"),
  name,
  description,
  instructions: `Consigne de ${name}.`,
  created_at: PERSONAL.created_at,
  updated_at: PERSONAL.created_at,
});
const COMMANDS = [command("corrige"), command("resume", "Résumer"), command("search", "Chercher")];

function backend(commands: Command[] = []) {
  const state = { commands, sent: [] as CommandInput[], refuse: false };
  server.use(
    http.get("*/api/commands", () => HttpResponse.json(state.commands)),
    http.post("*/api/commands", async ({ request }) => {
      const input = (await request.json()) as CommandInput;
      state.sent.push(input);
      if (state.refuse)
        return HttpResponse.json({ detail: "Tu as déjà une commande /search." }, { status: 409 });
      const made = { ...command(input.name), ...input };
      state.commands = [...state.commands, made];
      return HttpResponse.json(made, { status: 201 });
    }),
    http.put("*/api/commands/:id", async ({ params, request }) => {
      const input = (await request.json()) as CommandInput;
      state.sent.push(input);
      state.commands = state.commands.map((c) => (c.id === params.id ? { ...c, ...input } : c));
      return HttpResponse.json(state.commands.find((c) => c.id === params.id));
    }),
    http.delete("*/api/commands/:id", ({ params }) => {
      state.commands = state.commands.filter((c) => c.id !== params.id);
      return new HttpResponse(null, { status: 204 });
    }),
  );
  return state;
}

describe("the page", () => {
  it("offers an example, created only once it is saved", async () => {
    const state = backend();
    const user = userEvent.setup();
    renderAppAt("/settings/commands");
    expect(await screen.findByText("Aucune commande pour l'instant.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Utiliser cet exemple" }));
    const dialog = await screen.findByRole("dialog", { name: "Nouvelle commande" });
    expect(within(dialog).getByLabelText("Nom")).toHaveValue("search");
    expect(state.sent).toEqual([]);
    state.refuse = true;
    await user.click(within(dialog).getByRole("button", { name: "Enregistrer" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("Tu as déjà une commande");
    state.refuse = false;
    await user.click(within(dialog).getByRole("button", { name: "Enregistrer" }));
    expect(await screen.findByText("Commande créée")).toBeInTheDocument();
    expect(state.sent[1].instructions).toContain("TinySearch");
    expect(await screen.findByText("/search")).toBeInTheDocument();
    expect(screen.queryByText("Utiliser cet exemple")).not.toBeInTheDocument();
  });

  it("asks before losing instructions being typed (U42)", async () => {
    backend([command("search")]);
    const user = userEvent.setup();
    renderAppAt("/settings/commands");
    await user.click(await screen.findByRole("button", { name: "Modifier /search" }));
    const dialog = await screen.findByRole("dialog", { name: "Modifier /search" });
    const field = within(dialog).getByLabelText("Consigne");
    await user.type(field, " Et cite tes sources.");
    await user.keyboard("{Escape}");
    const question = await screen.findByRole("dialog", { name: "Modifications non enregistrées" });
    await user.click(within(question).getByRole("button", { name: "Revenir à ma saisie" }));
    expect((field as HTMLTextAreaElement).value).toContain("Et cite tes sources.");
  });

  it("checks the name, changes and deletes", async () => {
    const state = backend([command("search")]);
    const user = userEvent.setup();
    renderAppAt("/settings/commands");
    await user.click(await screen.findByRole("button", { name: "Modifier /search" }));
    const dialog = await screen.findByRole("dialog", { name: "Modifier /search" });
    const name = within(dialog).getByLabelText("Nom");
    await user.clear(name);
    await user.type(name, "deux mots");
    expect(within(dialog).getByText(/Seulement des minuscules/)).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Enregistrer" })).toBeDisabled();
    await user.clear(name);
    await user.type(name, "/Web");
    expect(name).toHaveValue("web");
    await user.click(within(dialog).getByRole("button", { name: "Enregistrer" }));
    await waitFor(() =>
      expect(state.sent).toEqual([
        { name: "web", description: "", instructions: "Consigne de search." },
      ]),
    );
    await user.click(await screen.findByRole("button", { name: "Supprimer /web" }));
    const ask = await screen.findByRole("dialog", { name: "Supprimer /web ?" });
    await user.click(within(ask).getByRole("button", { name: "Supprimer" }));
    expect(await screen.findByText("Aucune commande pour l'instant.")).toBeInTheDocument();
  });
});

describe("the list opened by « / »", () => {
  const setup = () => {
    const onSend = vi.fn();
    render(<Composer onSend={onSend} commands={COMMANDS} />);
    return { onSend, user: userEvent.setup(), field: screen.getByRole("textbox", { name: "Message" }) };
  };
  const names = () => screen.getAllByRole("option").map((o) => o.textContent?.split(/(?=[A-Z])/)[0]);
  const highlighted = () => screen.getByRole("option", { selected: true });

  it("is filtered while typing, and chosen with the keyboard", async () => {
    const { onSend, user, field } = setup();
    await user.type(field, "/");
    expect(names()).toEqual(["/corrige", "/resume", "/search"]);
    expect(highlighted()).toHaveTextContent("/corrige");
    expect(field).toHaveAttribute("aria-activedescendant", highlighted().id);
    await user.keyboard("{ArrowUp}");
    expect(highlighted()).toHaveTextContent("/search");
    await user.keyboard("{ArrowDown}{ArrowDown}");
    expect(highlighted()).toHaveTextContent("/resume");
    await user.type(field, "se");
    expect(names()).toEqual(["/search"]);
    await user.keyboard("{Enter}");
    expect(field).toHaveValue("/search ");
    expect(onSend).not.toHaveBeenCalled();
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    await user.type(field, "llama{Enter}");
    expect(onSend).toHaveBeenCalledWith("/search llama", []);
  });

  it("does not break where scrollIntoView returns a promise (recent Chrome)", async () => {
    const original = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = (() => Promise.resolve()) as unknown as typeof original;
    try {
      const { user, field } = setup();
      await user.type(field, "/{ArrowDown}{Enter}");
      expect(field).toHaveValue("/resume ");
    } finally {
      Element.prototype.scrollIntoView = original;
    }
  });

  it("closes with Escape, and opens again for another message", async () => {
    const { onSend, user, field } = setup();
    await user.type(field, "/re{Escape}");
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    await user.type(field, "s{Enter}");
    expect(onSend).toHaveBeenCalledWith("/res", []);
    await user.type(field, "/");
    expect(screen.getByRole("listbox", { name: "Commandes" })).toBeInTheDocument();
  });

  it("is chosen with a click; not shown elsewhere in the text or for an unknown word", async () => {
    const { user, field } = setup();
    await user.type(field, "et /");
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    await user.clear(field);
    await user.type(field, "/zzz");
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    await user.clear(field);
    await user.type(field, "/");
    await user.click(screen.getByRole("option", { name: /resume/ }));
    expect(field).toHaveValue("/resume ");
    expect(field).toHaveFocus();
  });

  it("does nothing without commands", async () => {
    const onSend = vi.fn();
    render(<Composer onSend={onSend} />);
    await userEvent.type(screen.getByRole("textbox", { name: "Message" }), "/search{Enter}");
    expect(onSend).toHaveBeenCalledWith("/search", []);
  });
});

describe("a question sent with a command", () => {
  it("shows its name; its instructions on a click", async () => {
    const used = messageCommand({ command: { name: "search", instructions: "Cherche." } })!;
    render(<CommandMessage command={used} content="/search llama" />);
    expect(screen.getByText(/llama/)).toBeInTheDocument();
    expect(screen.queryByText("Cherche.")).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Consigne de /search" }));
    expect(screen.getByText("Cherche.")).toBeInTheDocument();
    expect(messageCommand({})).toBeNull();
    expect(messageCommand({ command: { name: 3 } })).toBeNull();
  });
});

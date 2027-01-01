/** A message being written is kept in the browser until it is sent (U11). */
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it } from "vitest";
import { draftKey, forgetDrafts, loadDraft, saveDraft } from "../src/chat/messageDrafts.ts";
import { renderAppAt, USER_MENU } from "./render.tsx";
import { PERSONAL, server } from "./server.ts";

const NOW = "2027-01-01T10:00:00Z";
const field = () => screen.findByRole("textbox", { name: "Message" });
const drafts = () => Object.keys(window.localStorage).filter((key) => key.startsWith("llamatch.draft."));
type User = ReturnType<typeof userEvent.setup>;

beforeEach(() => {
  window.localStorage.clear();
  const conversation = (id: string) => ({
    id, title: `Sujet ${id}`, workspace_id: PERSONAL.id, created_at: NOW, updated_at: NOW,
  });
  server.use(
    http.get("*/api/conversations", () => HttpResponse.json([conversation("7"), conversation("8")])),
    http.get("*/api/conversations/:id", ({ params }) =>
      HttpResponse.json({
        ...conversation(String(params.id)), current_leaf_id: null, last_provider_id: null, last_model: null, messages: [],
      }),
    ),
    http.post("*/api/conversations/7/messages", () =>
      new HttpResponse('event: user_message\ndata: {"id":1,"parent_id":null}\n\n', {
        headers: { "Content-Type": "text/event-stream" },
      }),
    ),
    http.post("*/api/auth/logout", () => new HttpResponse(null, { status: 204 })),
  );
});

async function write(user: User, text: string) {
  await screen.findByRole("button", { name: /^Modèle : / });
  await waitFor(async () => expect(await field()).toBeEnabled());
  await user.type(await field(), text);
}

describe("the draft of a message", () => {
  it("each conversation, and the home page, finds its own again", async () => {
    const user = userEvent.setup();
    const { unmount } = renderAppAt(`/w/${PERSONAL.id}/c/7`);
    await write(user, "pour sept");
    await user.click(screen.getByRole("link", { name: "Sujet 8" }));
    await waitFor(async () => expect(await field()).toHaveValue(""));
    await write(user, "pour huit");
    await user.click(screen.getByRole("link", { name: "Nouvelle conversation" }));
    await screen.findByTestId("splash");
    await write(user, "pour l'accueil");
    await user.click(screen.getByRole("link", { name: "Sujet 7" }));
    await waitFor(async () => expect(await field()).toHaveValue("pour sept"));
    await user.click(screen.getByRole("link", { name: "Nouvelle conversation" }));
    await waitFor(async () => expect(await field()).toHaveValue("pour l'accueil"));
    unmount(); // the page is loaded again
    renderAppAt(`/w/${PERSONAL.id}/c/8`);
    await waitFor(async () => expect(await field()).toHaveValue("pour huit"));
  });

  it("is forgotten once sent", async () => {
    const user = userEvent.setup();
    renderAppAt(`/w/${PERSONAL.id}/c/7`);
    await write(user, "bonjour");
    expect(drafts()).toHaveLength(1);
    await user.keyboard("{Enter}");
    await waitFor(() => expect(drafts()).toEqual([]));
  });

  it("comes back when the conversation could not be created", async () => {
    const user = userEvent.setup();
    server.use(http.post("*/api/conversations", () => HttpResponse.json({ detail: "Non." }, { status: 500 })));
    renderAppAt(`/w/${PERSONAL.id}`);
    await write(user, "à garder{Enter}");
    await screen.findByText("Non.");
    expect(await field()).toHaveValue("à garder");
  });

  it("is forgotten with the session", async () => {
    const user = userEvent.setup();
    renderAppAt(`/w/${PERSONAL.id}/c/7`);
    await write(user, "secret");
    await user.click(screen.getByRole("button", { name: USER_MENU }));
    await user.click(await screen.findByRole("menuitem", { name: "Se déconnecter" }));
    await screen.findByRole("heading", { name: "Connexion à Llamatch" });
    expect(drafts()).toEqual([]);
  });

  it("belongs to one account, and goes with its conversation", () => {
    saveDraft(draftKey(1, "7"), "à moi");
    saveDraft(draftKey(1, "8"), "autre");
    expect(loadDraft(draftKey(2, "7"))).toBe("");
    forgetDrafts("7");
    expect(loadDraft(draftKey(1, "7"))).toBe("");
    expect(loadDraft(draftKey(1, "8"))).toBe("autre");
    saveDraft(draftKey(1, "8"), "  ");
    expect(drafts()).toEqual([]);
  });
});

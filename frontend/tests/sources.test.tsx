/** Step 48: the documents in an answer — numbers, « Documents consultés », switch. */
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { citedNumbers, type Source, SourcesContext } from "../src/chat/citations.ts";
import Markdown from "../src/chat/markdown/Markdown.tsx";
import { cleanForSpeech } from "../src/chat/speechText.ts";
import ToastProvider from "../src/components/ui/ToastProvider.tsx";
import { renderAppAt, PLUS } from "./render.tsx";
import { PERSONAL, server } from "./server.ts";

const NOW = "2026-12-31T10:00:00Z";

function source(n: number, name: string, text: string): Source {
  return {
    n,
    document_id: `doc-${name}`,
    name,
    url: null,
    page: n,
    heading: "",
    text,
    start: 0,
    score: 0.8,
  };
}

const SOURCES = [
  source(1, "contrat.pdf", "Le préavis est de 23 jours."),
  source(2, "notes.txt", "Le budget est de 18 500 euros."),
];

function message(id: number, role: string, content: string, metadata = {}) {
  return {
    id,
    parent_id: id === 1 ? null : id - 1,
    role,
    content,
    reasoning: null,
    provider_id: 2,
    provider_name: "Faux",
    model: "fake-echo",
    status: "complete",
    metadata,
    created_at: NOW,
    updated_at: NOW,
    sibling_count: 1,
    sibling_position: 1,
    sibling_ids: [id],
    attachments: [],
  };
}

function conversation(content: string, metadata: object = { sources: SOURCES }, extra = {}) {
  server.use(
    http.get("*/api/conversations/conv1", () =>
      HttpResponse.json({
        id: "conv1",
        title: "Essai",
        workspace_id: PERSONAL.id,
        created_at: NOW,
        updated_at: NOW,
        current_leaf_id: 2,
        last_provider_id: 2,
        last_model: "fake-echo",
        messages: [message(1, "user", "Le préavis ?"), message(2, "assistant", content, metadata)],
        ...extra,
      }),
    ),
  );
}

describe("numbers in the text", () => {
  function show(text: string) {
    return render(
      <ToastProvider>
        <SourcesContext.Provider value={{ sources: SOURCES, open: () => undefined }}>
          <Markdown>{text}</Markdown>
        </SourcesContext.Provider>
      </ToastProvider>,
    );
  }

  it("are buttons only when they are sources of the answer", () => {
    show("Vingt-trois jours [1][2], ou **mille** [1, 2]. Faux [7], et `t[1]`.\n\n```\nx[1]\n```");
    expect(screen.getAllByRole("button", { name: /^Passage 1 : contrat\.pdf · Page 1$/ })).toHaveLength(2);
    expect(screen.getAllByRole("button", { name: /^Passage 2/ })).toHaveLength(2);
    expect(screen.queryByRole("button", { name: /Passage 7/ })).not.toBeInTheDocument();
    expect(screen.getByText(/Faux \[7\]/)).toBeInTheDocument();
    expect(screen.getByText("t[1]")).toBeInTheDocument();
    expect(screen.getByText("x[1]")).toBeInTheDocument();
  });

  it("leaves links and an answer without sources alone", () => {
    render(<Markdown>{"Voir [1](https://exemple.fr) et [1]."}</Markdown>);
    expect(screen.getByRole("link", { name: "1" })).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("are found, and not read aloud", () => {
    expect(citedNumbers("a [2] `b[3]` [1, 2]\n```\n[4]\n```")).toEqual([2, 1]);
    expect(cleanForSpeech("Vingt-trois jours [1][2].")).toBe("Vingt-trois jours.");
  });
});

describe("an answer with its documents", () => {
  it("opens the passage of a number, and lists the documents", async () => {
    conversation("Le préavis est de 23 jours [1].");
    server.use(
      http.get("*/api/documents/doc-contrat.pdf/text", () =>
        HttpResponse.json({ text: "Le préavis est de 23 jours. Fin.", truncated: false, start: 0 }),
      ),
    );
    const user = userEvent.setup();
    renderAppAt(`/w/${PERSONAL.id}/c/conv1`);
    await user.click(await screen.findByRole("button", { name: /^Passage 1/ }));
    const dialog = await screen.findByRole("dialog", { name: "contrat.pdf" });
    expect((await within(dialog).findByText(SOURCES[0].text)).tagName).toBe("MARK");
    await user.keyboard("{Escape}");

    // Under the answer: only what it cites. In the block: everything the model was given.
    const cited = screen.getByRole("list", { name: "Documents cités" });
    expect(within(cited).getAllByRole("button")).toHaveLength(1);
    expect(cited).toHaveTextContent("contrat.pdf[1]");
    await user.click(screen.getByRole("button", { name: "Documents consultés · 2 passages" }));
    const all = screen.getByRole("list", { name: "Documents consultés" });
    expect(within(all).getAllByRole("button")).toHaveLength(2);
  });

  it("still shows the passage of a deleted document", async () => {
    conversation("Le préavis est de 23 jours [1].");
    server.use(
      http.get("*/api/documents/:id/text", () =>
        HttpResponse.json({ detail: "Document introuvable." }, { status: 404 }),
      ),
    );
    const user = userEvent.setup();
    renderAppAt(`/w/${PERSONAL.id}/c/conv1`);
    await user.click(await screen.findByRole("button", { name: /^Passage 1/ }));
    const dialog = await screen.findByRole("dialog", { name: "contrat.pdf" });
    expect(await within(dialog).findByText("Document introuvable.")).toBeInTheDocument();
    expect(within(dialog).getByText(SOURCES[0].text)).toBeInTheDocument();
  });

  it("says why the documents were not searched", async () => {
    conversation("Bonjour.", { documents_error: "Serveur éteint." });
    renderAppAt(`/w/${PERSONAL.id}/c/conv1`);
    expect(
      await screen.findByText("Réponse sans tes documents : Serveur éteint."),
    ).toBeInTheDocument();
  });
});

const MODELS = http.get("*/api/models", () =>
  HttpResponse.json([
    { provider_id: 2, provider_name: "Faux", model_id: "fake-echo", display_name: null },
  ]),
);

describe("« Documents » switch", () => {
  it("is offered when the workspace has documents, and sent with the message", async () => {
    conversation("Bonjour.", {}, { documents_enabled: true });
    const sent: Record<string, unknown>[] = [];
    server.use(
      MODELS,
      http.get("*/api/workspaces/:id/documents", () =>
        HttpResponse.json([{ id: "a", name: "a.txt", status: "done", passages: 3 }]),
      ),
      http.post("*/api/conversations/conv1/messages", async ({ request }) => {
        sent.push((await request.json()) as Record<string, unknown>);
        return new HttpResponse("", { headers: { "Content-Type": "text/event-stream" } });
      }),
    );
    const user = userEvent.setup();
    renderAppAt(`/w/${PERSONAL.id}/c/conv1`);
    await user.click(await screen.findByRole("button", { name: PLUS }));
    const toggle = await screen.findByRole("switch", { name: "Documents" });
    expect(toggle).toBeChecked();
    await user.click(toggle);
    await user.keyboard("{Escape}");
    await user.type(screen.getByRole("textbox"), "Et alors ?{Enter}");
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({ content: "Et alors ?", documents: false });
  });

  it("is hidden without any document", async () => {
    conversation("Bonjour.", {});
    server.use(MODELS);
    const user = userEvent.setup();
    renderAppAt(`/w/${PERSONAL.id}/c/conv1`);
    await user.click(await screen.findByRole("button", { name: PLUS }));
    expect(await screen.findByRole("switch", { name: "Cartes" })).toBeInTheDocument();
    expect(screen.queryByRole("switch", { name: "Documents" })).not.toBeInTheDocument();
  });
});

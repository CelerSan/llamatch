import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import type { Conversation, Message } from "../src/api/conversations.ts";
import { filesBudget, filesWarning } from "../src/chat/fileBudget.ts";
import { renderAppAt } from "./render.tsx";
import { server } from "./server.ts";

const NOW = new Date().toISOString();
const NONE = { vision: null, video: null, audio: null, context_length: null };

function message(fields: Partial<Message> & Pick<Message, "id" | "role" | "content">): Message {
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

/** A conversation using fake-echo (whose context is `context` tokens), an upload route that
 * answers like the server for text files (≈ 4 bytes per token), and a streamed answer. */
function backend({ context = null as number | null, messages = [] as Message[], events = [] as string[] } = {}) {
  const state = { uploads: [] as { filename: string }[], posted: [] as Record<string, unknown>[] };
  server.use(
    http.get("*/api/models", () =>
      HttpResponse.json([
        { provider_id: 3, provider_name: "Faux LLM", model_id: "fake-echo", supports_vision: false, supports_video: false, supports_audio: false, context_length: context, detected: NONE },
      ]),
    ),
    http.get("*/api/conversations/7", () =>
      HttpResponse.json({
        id: "7",
        title: "Fichiers",
        created_at: NOW,
        updated_at: NOW,
        current_leaf_id: null,
        last_provider_id: 3,
        last_model: "fake-echo",
        messages,
      } satisfies Conversation),
    ),
    http.post("*/api/attachments", async ({ request }) => {
      const body = (await request.json()) as { filename: string; data_base64: string };
      state.uploads.push({ filename: body.filename });
      const size = atob(body.data_base64.split(",")[1]).length;
      const mime = body.filename.endsWith(".py")
        ? "text/x-python"
        : body.filename.endsWith(".pdf")
          ? "application/pdf"
          : body.filename.endsWith(".pptx")
            ? "application/vnd.openxmlformats-officedocument.presentationml.presentation"
            : "text/plain";
      return HttpResponse.json(
        { id: 60 + state.uploads.length, filename: body.filename, mime_type: mime, size, created_at: NOW, tokens: Math.ceil(size / 4) },
        { status: 201 },
      );
    }),
    http.post("*/api/conversations/7/messages", async ({ request }) => {
      state.posted.push((await request.json()) as Record<string, unknown>);
      const encoder = new TextEncoder();
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(encoder.encode('event: user_message\ndata: {"id": 1, "parent_id": null}\n\n'));
          controller.enqueue(
            encoder.encode('event: assistant_start\ndata: {"id": 2, "parent_id": 1, "provider_id": 3, "model": "fake-echo"}\n\n'),
          );
          for (const event of events) controller.enqueue(encoder.encode(event));
          controller.enqueue(encoder.encode('event: content_delta\ndata: {"text": "Lu."}\n\n'));
        },
      });
      return new HttpResponse(body, { headers: { "Content-Type": "text/event-stream" } });
    }),
  );
  return state;
}

async function ready() {
  await screen.findByRole("button", { name: /^Modèle : / });
  return screen.getByTestId("file-input") as HTMLInputElement;
}

const code = (name: string, bytes: number) =>
  new File(["x".repeat(bytes)], name, { type: name.endsWith(".py") ? "text/x-python" : "" });

describe("text and code files", () => {
  it("are joined as cards with their size in tokens, then sent with the message", async () => {
    const user = userEvent.setup();
    const state = backend();
    renderAppAt("/c/7");
    const input = await ready();
    expect(input.accept).toContain(".py");
    expect(input.accept).toContain("text/*");
    fireEvent.change(input, { target: { files: [code("script.py", 1200)] } });
    const list = await screen.findByRole("list", { name: "Fichiers joints" });
    const card = within(list).getByTestId("attachment-card");
    await waitFor(() => expect(card).toHaveTextContent("script.pyPY · 1 Ko · ≈ 300 tokens"));
    expect(within(card).queryByRole("img")).not.toBeInTheDocument(); // no thumbnail
    // The model does not read images, but these are not images: no warning.
    expect(screen.queryByText(/n'est pas indiqué comme lisant les images/)).not.toBeInTheDocument();

    await user.type(screen.getByRole("textbox", { name: "Message" }), "Explique");
    await user.click(screen.getByRole("button", { name: "Envoyer" }));
    await waitFor(() => expect(state.posted).toHaveLength(1));
    expect(state.posted[0]).toMatchObject({ content: "Explique", attachment_ids: [61] });
  });

  it("can be dropped or pasted, whatever their name", async () => {
    const state = backend();
    renderAppAt("/c/7");
    await ready();
    const field = screen.getByRole("textbox", { name: "Message" });
    fireEvent.drop(field.closest("form") as HTMLFormElement, {
      dataTransfer: { files: [code("Dockerfile", 40)] },
    });
    const paste = new Event("paste", { bubbles: true, cancelable: true });
    Object.assign(paste, { clipboardData: { files: [code("notes.txt", 40)] } });
    fireEvent(field, paste);
    await waitFor(() => expect(state.uploads.map((u) => u.filename)).toEqual(["Dockerfile", "notes.txt"]));
    expect(await screen.findAllByTestId("attachment-card")).toHaveLength(2);
  });

  it("warns before sending when they are too long for the model", async () => {
    backend({ context: 8000 }); // 6000 tokens for the files (a quarter kept for the answer)
    renderAppAt("/c/7");
    const input = await ready();
    fireEvent.change(input, { target: { files: [code("court.txt", 4000)] } });
    await waitFor(() => expect(screen.getAllByTestId("attachment-card")[0]).toHaveTextContent("≈ 1 000 tokens"));
    expect(screen.queryByText(/ils seront tronqués/)).not.toBeInTheDocument();
    fireEvent.change(input, { target: { files: [code("long.txt", 24_000)] } });
    expect(
      await screen.findByText(
        "Les fichiers joints (≈ 7 000 tokens) dépassent ce que le modèle peut lire (contexte de 8 000 tokens) : ils seront tronqués.",
      ),
    ).toBeInTheDocument();
  });

  it("an answer tells which files were cut down, live and in the history", async () => {
    const user = userEvent.setup();
    const truncated = { name: "long.log", kept_tokens: 1492, total_tokens: 13473 };
    backend({
      events: [`event: files_truncated\ndata: ${JSON.stringify({ files: [truncated], max_context: 2000 })}\n\n`],
    });
    renderAppAt("/c/7");
    await ready();
    await user.type(screen.getByRole("textbox", { name: "Message" }), "Résume");
    await user.click(screen.getByRole("button", { name: "Envoyer" }));
    const warning = "« long.log » a été tronqué pour tenir dans le contexte du modèle : environ 1 492 tokens lus sur 13 473 tokens.";
    expect(await screen.findByText(warning)).toBeInTheDocument();
  });

  it("the warning is kept with the saved answer", async () => {
    backend({
      messages: [
        message({ id: 1, role: "user", content: "Résume", attachments: [{ id: 9, filename: "long.log", mime_type: "text/plain", size: 53_000 }] }),
        message({ id: 2, role: "assistant", parent_id: 1, content: "Voici.", metadata: { truncated_files: [{ name: "long.log", kept_tokens: 1492, total_tokens: 13473 }], max_context: 2000 } }),
      ],
    });
    renderAppAt("/c/7");
    expect(await screen.findByText(/« long\.log » a été tronqué/)).toBeInTheDocument();
    const sent = screen.getByRole("list", { name: "Fichiers envoyés" });
    expect(within(sent).getByTestId("attachment-card")).toHaveTextContent("long.logLOG · 52 Ko");
  });

  it("the budget keeps room for the answer, like the server", () => {
    expect(filesBudget(null)).toBeNull();
    expect(filesBudget(65_536)).toBe(65_536 - 4096);
    expect(filesBudget(8_000)).toBe(6_000);
    expect(filesWarning(6_000, 8_000)).toBeNull();
    expect(filesWarning(10, null)).toBeNull();
  });
});

describe("documents (step 29c)", () => {
  it("PDF, Word and PowerPoint can be picked and show their kind", async () => {
    backend();
    renderAppAt("/c/7");
    const input = await ready();
    for (const accepted of [".pdf", ".docx", ".pptx", "application/pdf"]) {
      expect(input.accept).toContain(accepted);
    }
    fireEvent.change(input, {
      target: {
        files: [
          new File(["x".repeat(2048)], "rapport.pdf", { type: "application/pdf" }),
          new File(["x".repeat(4096)], "projet.pptx", { type: "" }),
        ],
      },
    });
    await waitFor(() => {
      const cards = screen.getAllByTestId("attachment-card");
      expect(cards[0]).toHaveTextContent("rapport.pdfPDF · 2 Ko · ≈ 512 tokens");
      expect(cards[1]).toHaveTextContent("projet.pptxPowerPoint · 4 Ko");
    });
  });
});


import { createEvent, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import type { Conversation, Message } from "../src/api/conversations.ts";
import { PLUS, renderAppAt } from "./render.tsx";
import { CLIENT, server } from "./server.ts";

const NOW = new Date().toISOString();
const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);

function png(name = "photo.png") {
  return new File([PNG_BYTES], name, { type: "image/png" });
}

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

function backend(lastModel = "fake-echo") {
  const state = {
    uploads: [] as { filename: string; data_base64: string }[],
    posted: [] as unknown[],
    messages: [] as Message[],
  };
  server.use(
    http.get("*/api/conversations/7", () =>
      HttpResponse.json({
        id: "7",
        title: "Photos",
        created_at: NOW,
        updated_at: NOW,
        current_leaf_id: null,
        last_provider_id: 3,
        last_model: lastModel,
        messages: state.messages,
      } satisfies Conversation),
    ),
    http.post("*/api/attachments", async ({ request }) => {
      const body = (await request.json()) as { filename: string; data_base64: string };
      state.uploads.push(body);
      return HttpResponse.json(
        { id: 50 + state.uploads.length, filename: body.filename, mime_type: "image/png", size: 12, created_at: NOW },
        { status: 201 },
      );
    }),
    http.post("*/api/conversations/7/messages", async ({ request }) => {
      state.posted.push(await request.json());
      const encoder = new TextEncoder();
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(encoder.encode('event: user_message\ndata: {"id": 1, "parent_id": null}\n\n'));
          controller.enqueue(
            encoder.encode('event: assistant_start\ndata: {"id": 2, "parent_id": 1, "provider_id": 3, "model": "fake-echo"}\n\n'),
          );
          controller.enqueue(encoder.encode('event: content_delta\ndata: {"text": "Images reçues : 1 (image/png)."}\n\n'));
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

function choose(input: HTMLInputElement, ...files: File[]) {
  fireEvent.change(input, { target: { files } });
}

describe("adding images to a message", () => {
  it("paper clip: uploads, shows a thumbnail, then sends it with the message", async () => {
    const user = userEvent.setup();
    const state = backend();
    renderAppAt("/c/7");
    const input = await ready();
    await user.click(screen.getByRole("button", { name: PLUS }));
    expect(await screen.findByRole("button", { name: "Joindre un fichier" })).toBeEnabled();
    await user.keyboard("{Escape}");
    choose(input, png("chat.png"));

    const thumbnails = await screen.findByRole("list", { name: "Fichiers joints" });
    expect(await within(thumbnails).findByRole("img", { name: "chat.png" })).toBeInTheDocument();
    expect(state.uploads).toEqual([
      {
        filename: "chat.png",
        data_base64: expect.stringMatching(/^data:image\/png;base64,/),
        // The chosen model (it decides how recordings are transcribed, step 29d).
        provider_id: 3,
        model: "fake-echo",
      },
    ]);

    await user.type(screen.getByRole("textbox", { name: "Message" }), "#image{Enter}");
    await waitFor(() =>
      expect(state.posted).toEqual([
        { content: "#image", provider_id: 3, model: "fake-echo", attachment_ids: [51], client: CLIENT, checks: true },
      ]),
    );
    // Shown in the thread at once; the input is emptied.
    const sent = await screen.findByRole("list", { name: "Fichiers envoyés" });
    expect(within(sent).getByRole("img", { name: "chat.png" })).toHaveAttribute("src", "/api/attachments/51");
    expect(screen.queryByRole("list", { name: "Fichiers joints" })).not.toBeInTheDocument();
    expect(await screen.findByText("Images reçues : 1 (image/png).")).toBeInTheDocument();
  });

  it("a message can be only an image; a thumbnail can be removed", async () => {
    const user = userEvent.setup();
    const state = backend();
    renderAppAt("/c/7");
    const input = await ready();
    const send = screen.getByRole("button", { name: "Envoyer" });
    expect(send).toBeDisabled();
    choose(input, png("a.png"), png("b.png"));
    await screen.findByRole("img", { name: "b.png" });
    expect(send).toBeEnabled(); // no text needed
    await user.click(screen.getByRole("button", { name: "Retirer a.png" }));
    expect(screen.queryByRole("img", { name: "a.png" })).not.toBeInTheDocument();
    await user.click(send);
    await waitFor(() => expect(state.posted).toHaveLength(1));
    expect(state.posted[0]).toMatchObject({ content: "", attachment_ids: [52] });
  });

  it("pasting or dropping an image adds it", async () => {
    const state = backend();
    renderAppAt("/c/7");
    await ready();
    const field = screen.getByRole("textbox", { name: "Message" });
    const paste = createEvent.paste(field, { clipboardData: { files: [png("collee.png")] } });
    fireEvent(field, paste);
    await screen.findByRole("img", { name: "collee.png" });

    const form = field.closest("form") as HTMLFormElement;
    fireEvent.drop(form, { dataTransfer: { files: [png("deposee.png")] } });
    await screen.findByRole("img", { name: "deposee.png" });
    expect(state.uploads.map((u) => u.filename)).toEqual(["collee.png", "deposee.png"]);
  });

  it("refuses other image types and too big files without uploading them", async () => {
    // Other files (PDF…) go to the server, which reads their content (step 29b).
    const state = backend();
    renderAppAt("/c/7");
    const input = await ready();
    choose(input, new File(["BM"], "dessin.bmp", { type: "image/bmp" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Type d'image non autorisé : PNG, JPEG, WebP ou GIF seulement.",
    );
    const big = png("geante.png");
    Object.defineProperty(big, "size", { value: 11 * 1024 * 1024 });
    choose(input, big);
    const cards = await screen.findAllByTestId("attachment-card");
    await waitFor(() => expect(cards.at(-1)).toHaveTextContent("geante.pngLe fichier dépasse la taille maximale (10 Mo)."));
    expect(state.uploads).toEqual([]);
    expect(screen.getByRole("button", { name: "Envoyer" })).toBeDisabled();
  });

  it("shows the server's refusal", async () => {
    backend();
    server.use(
      http.post("*/api/attachments", () =>
        HttpResponse.json(
          { detail: "Type de fichier non pris en charge : images (PNG, JPEG, WebP, GIF), fichiers texte ou code seulement." },
          { status: 422 },
        ),
      ),
    );
    renderAppAt("/c/7");
    const input = await ready();
    choose(input, new File(["%PDF"], "doc.pdf", { type: "application/pdf" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Type de fichier non pris en charge");
  });
});

describe("files that do not go", () => {
  it("beyond eight, tells how many were not added (U12)", async () => {
    const user = userEvent.setup();
    backend();
    renderAppAt("/c/7");
    const input = await ready();
    choose(input, ...Array.from({ length: 10 }, (_, n) => png(`${n}.png`)));
    expect(await screen.findByText("8 fichiers au plus par message : 2 n'ont pas été ajoutés.")).toBeInTheDocument();
    expect(screen.getAllByTestId("attachment-card")).toHaveLength(8);
    await user.click(await screen.findByRole("button", { name: "Retirer 0.png" }));
    expect(screen.queryByText(/fichiers au plus/)).not.toBeInTheDocument();
    choose(input, png("8.png")); // the eighth again: nothing is left out
    expect(screen.getAllByTestId("attachment-card")).toHaveLength(8);
    expect(screen.queryByText(/fichiers au plus/)).not.toBeInTheDocument();
  });

  it("a refused file keeps the message from being sent until it is removed (U13)", async () => {
    const user = userEvent.setup();
    const state = backend();
    renderAppAt("/c/7");
    const input = await ready();
    choose(input, new File(["BM"], "dessin.bmp", { type: "image/bmp" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Retire le fichier refusé pour envoyer.");
    await user.type(screen.getByRole("textbox", { name: "Message" }), "Regarde{Enter}");
    expect(screen.getByRole("button", { name: "Envoyer" })).toBeDisabled();
    expect(state.posted).toEqual([]);
    await user.click(screen.getByRole("button", { name: "Retirer dessin.bmp" }));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Envoyer" }));
    await waitFor(() => expect(state.posted).toHaveLength(1));
    expect(state.posted[0]).toMatchObject({ content: "Regarde" });
  });
});

describe("vision warning", () => {
  it("warns when the model is not marked as reading images", async () => {
    backend("fake-slow");
    renderAppAt("/c/7");
    const input = await ready();
    expect(screen.queryByText(/n'est pas indiqué comme lisant les images/)).not.toBeInTheDocument();
    choose(input, png());
    expect(
      await screen.findByText(/« fake-slow » n'est pas indiqué comme lisant les images/),
    ).toBeInTheDocument();
  });

  it("no warning for a model that reads images", async () => {
    backend("fake-echo");
    renderAppAt("/c/7");
    const input = await ready();
    choose(input, png());
    await screen.findByRole("img", { name: "photo.png" });
    expect(screen.queryByText(/n'est pas indiqué comme lisant les images/)).not.toBeInTheDocument();
  });
});

describe("images in the history", () => {
  it("are shown above the question, and open in full size", async () => {
    const state = backend();
    state.messages = [
      message({
        id: 1,
        role: "user",
        content: "Décris cette image",
        attachments: [{ id: 9, filename: "plage.jpg", mime_type: "image/jpeg", size: 2048 }],
      }),
      message({ id: 2, role: "assistant", content: "Une plage.", parent_id: 1 }),
    ];
    renderAppAt("/c/7");
    const sent = await screen.findByRole("list", { name: "Fichiers envoyés" });
    const image = within(sent).getByRole("img", { name: "plage.jpg" });
    expect(image).toHaveAttribute("src", "/api/attachments/9");
    expect(image.closest("a")).toHaveAttribute("href", "/api/attachments/9");
    expect(image.closest("a")).toHaveAttribute("target", "_blank");
  });
});

describe("Administration > Modèles", () => {
  it("vision: Automatic shows what the server announces; Yes / No override it", async () => {
    const user = userEvent.setup();
    let saved: Record<string, unknown> | null = null;
    server.use(
      http.get("*/api/admin/model-settings", () => HttpResponse.json([])),
      http.put("*/api/admin/model-settings", async ({ request }) => {
        saved = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json(saved);
      }),
    );
    renderAppAt("/admin/models?model=2%3A%3AQwen3.6-35B-A3B");
    const vision = await screen.findByLabelText("Images (vision)");
    expect(vision).toHaveValue("auto");
    expect(within(vision).getByRole("option", { name: "Automatique (non annoncé)" })).toBeInTheDocument();
    await user.selectOptions(vision, "yes");
    await user.selectOptions(screen.getByLabelText("Audio"), "no");
    await user.click(within(vision.closest("form") as HTMLElement).getByRole("button", { name: "Enregistrer" }));
    await waitFor(() => expect(saved?.supports_vision).toBe(true));
    const sent = saved as Record<string, unknown> | null;
    expect(sent?.supports_audio).toBe(false);
    expect(sent?.supports_video).toBeNull(); // still automatic
  });
});


describe("files as cards", () => {
  it("each joined file shows its name, type and size, and can be removed", async () => {
    backend();
    renderAppAt("/c/7");
    const input = await ready();
    choose(input, png("vacances.png"));
    const card = await screen.findByTestId("attachment-card");
    await waitFor(() => expect(card).toHaveTextContent("vacances.pngPNG · 12 o"));
    expect(within(card).getByRole("button", { name: "Retirer vacances.png" })).toBeInTheDocument();
  });
});

describe("drag and drop", () => {
  function drag(target: Element, kind: "dragEnter" | "dragLeave" | "drop", files: File[] = []) {
    fireEvent[kind](target, { dataTransfer: { types: ["Files"], files } });
  }

  it("shows where to drop while files are dragged over the conversation", async () => {
    const state = backend();
    renderAppAt("/c/7");
    await ready();
    // Events start where the pointer is (here, in the message field) and go up.
    const area = screen.getByRole("textbox", { name: "Message" });
    const child = area.closest("form") as HTMLElement;
    expect(screen.queryByTestId("drop-overlay")).not.toBeInTheDocument();

    drag(area, "dragEnter");
    const overlay = screen.getByTestId("drop-overlay");
    expect(overlay).toHaveTextContent("Dépose tes fichiers ici");
    expect(overlay).toHaveTextContent("Images, vidéos, audio, PDF, Word, PowerPoint, texte ou code");
    // Crossing a child does not make it blink.
    drag(child, "dragEnter");
    drag(child, "dragLeave");
    expect(screen.getByTestId("drop-overlay")).toBeInTheDocument();
    drag(area, "dragLeave");
    expect(screen.queryByTestId("drop-overlay")).not.toBeInTheDocument();

    drag(area, "dragEnter");
    drag(area, "drop", [png("ici.png")]);
    expect(screen.queryByTestId("drop-overlay")).not.toBeInTheDocument();
    await screen.findByRole("img", { name: "ici.png" });
    expect(state.uploads.map((u) => u.filename)).toEqual(["ici.png"]);
  });

  it("dragging text (not files) shows nothing", async () => {
    backend();
    renderAppAt("/");
    const field = await screen.findByRole("textbox", { name: "Message" });
    fireEvent.dragEnter(field, { dataTransfer: { types: ["text/plain"], files: [] } });
    expect(screen.queryByTestId("drop-overlay")).not.toBeInTheDocument();
  });
});

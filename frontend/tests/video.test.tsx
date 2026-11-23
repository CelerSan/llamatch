import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import type { Conversation, Message } from "../src/api/conversations.ts";
import { renderAppAt } from "./render.tsx";
import { server } from "./server.ts";

const NOW = new Date().toISOString();
const NONE = { vision: null, video: null, audio: null, context_length: null };

function conversation(messages: Message[] = [], vision = false, video = false) {
  server.use(
    http.get("*/api/models", () =>
      HttpResponse.json([
        { provider_id: 3, provider_name: "Faux LLM", model_id: "fake-echo", supports_vision: vision, supports_video: video, supports_audio: false, context_length: null, detected: NONE },
      ]),
    ),
    http.get("*/api/conversations/7", () =>
      HttpResponse.json({
        id: "7",
        title: "Vidéo",
        created_at: NOW,
        updated_at: NOW,
        current_leaf_id: null,
        last_provider_id: 3,
        last_model: "fake-echo",
        messages,
      } satisfies Conversation),
    ),
  );
}

function gate() {
  let open!: () => void;
  const promise = new Promise<void>((resolve) => (open = resolve));
  return { promise, open };
}

describe("videos", () => {
  it("are uploaded with the chosen model, then show their first image and kept images", async () => {
    conversation();
    const uploads: Record<string, unknown>[] = [];
    const done = gate();
    server.use(
      http.post("*/api/attachments", async ({ request }) => {
        uploads.push((await request.json()) as Record<string, unknown>);
        await done.promise;
        return HttpResponse.json(
          { id: 80, filename: "vacances.mp4", mime_type: "video/mp4", size: 3_200_000, created_at: NOW, tokens: 120, frames: 8 },
          { status: 201 },
        );
      }),
    );
    renderAppAt("/c/7");
    await screen.findByRole("button", { name: /^Modèle : / });
    const input = screen.getByTestId("file-input") as HTMLInputElement;
    for (const accepted of ["video/*", ".mp4", ".mov", ".webm", ".mkv"]) {
      expect(input.accept).toContain(accepted);
    }
    fireEvent.change(input, { target: { files: [new File(["ftyp"], "vacances.mp4", { type: "video/mp4" })] } });
    const card = await screen.findByTestId("attachment-card");
    expect(card).toHaveTextContent("Envoi, images et transcription…");
    await waitFor(() => expect(uploads).toHaveLength(1));
    expect(uploads[0]).toMatchObject({ filename: "vacances.mp4", provider_id: 3, model: "fake-echo" });
    done.open();
    await waitFor(() => expect(card).toHaveTextContent("vacances.mp4MP4 · 3,1 Mo · 8 images · ≈ 120 tokens"));
    expect(within(card).getByRole("img", { name: "vacances.mp4" })).toHaveAttribute("src", "/api/attachments/80/frames/1");
    // This model sees neither videos nor images.
    expect(screen.getByText(/ne voit ni les vidéos ni les images : il ne recevra que la transcription/)).toBeInTheDocument();
  });

  it("no warning for a model that sees images", async () => {
    conversation([], true);
    server.use(
      http.post("*/api/attachments", () =>
        HttpResponse.json({ id: 81, filename: "v.webm", mime_type: "video/webm", size: 100, created_at: NOW, tokens: null, frames: 8 }, { status: 201 }),
      ),
    );
    renderAppAt("/c/7");
    await screen.findByRole("button", { name: /^Modèle : / });
    fireEvent.change(screen.getByTestId("file-input"), { target: { files: [new File(["x"], "v.webm", { type: "video/webm" })] } });
    await waitFor(() => expect(screen.getByTestId("attachment-card")).toHaveTextContent("WebM · 100 o · 8 images"));
    expect(screen.queryByText(/ne voit ni les vidéos/)).not.toBeInTheDocument();
  });

  it("show their first image in the history", async () => {
    conversation([
      {
        id: 1, role: "user", content: "Décris", parent_id: null, reasoning: null, provider_id: null, provider_name: null, model: null,
        status: "complete", metadata: {}, created_at: NOW, updated_at: NOW, sibling_count: 1, sibling_position: 1, sibling_ids: [1],
        attachments: [{ id: 9, filename: "film.mov", mime_type: "video/quicktime", size: 2048 }],
      },
    ]);
    renderAppAt("/c/7");
    const sent = await screen.findByRole("list", { name: "Fichiers envoyés" });
    expect(within(sent).getByRole("img", { name: "film.mov" })).toHaveAttribute("src", "/api/attachments/9/frames/1");
    expect(within(sent).getByTestId("attachment-card")).toHaveTextContent("film.movMOV · 2 Ko");
  });
});

describe("Administration > Audio et vidéo > media", () => {
  it("sets how many images are kept from each video, and the media of older messages", async () => {
    const user = userEvent.setup();
    const saved: unknown[] = [];
    server.use(
      http.get("*/api/admin/tts", () =>
        HttpResponse.json({ enabled: false, base_url: "", api_key_last4: null, model: "tts-1", voice: "alloy", speed: 1 }),
      ),
      http.put("*/api/admin/video", async ({ request }) => {
        const body = await request.json();
        saved.push(body);
        return HttpResponse.json(body);
      }),
    );
    renderAppAt("/admin/audio");
    expect(await screen.findByRole("link", { name: "Audio et vidéo" })).toBeInTheDocument();
    const section = within(await screen.findByRole("region", { name: "Images, sons et vidéos joints" }));
    const field = section.getByRole("spinbutton", { name: "Images extraites de chaque vidéo" });
    expect(field).toHaveValue(8);
    await user.clear(field);
    await user.type(field, "40");
    expect(section.getByText("Un nombre entier de 1 à 32.")).toBeInTheDocument();
    expect(section.getByRole("button", { name: "Enregistrer" })).toBeDisabled();
    await user.clear(field);
    await user.type(field, "12");
    const media = section.getByRole("combobox", { name: "Médias des anciens messages" });
    expect(media).toHaveValue("last");
    await user.selectOptions(media, "all");
    await user.click(section.getByRole("button", { name: "Enregistrer" }));
    expect(await screen.findByText("Réglages des médias enregistrés")).toBeInTheDocument();
    expect(saved).toEqual([{ frames: 12, media_history: "all" }]);
  });
});

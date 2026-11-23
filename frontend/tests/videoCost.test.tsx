import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { estimateVideo, type VideoCost } from "../src/api/chat.ts";
import type { Conversation } from "../src/api/conversations.ts";
import { renderAppAt } from "./render.tsx";
import { server } from "./server.ts";

const NOW = new Date().toISOString();
const NONE = { vision: null, video: null, audio: null, context_length: null };
// The rule measured on the developer's llama-server (Qwen3.6, 65 536 tokens).
const QWEN: VideoCost = { per_pixel: 0.000947, per_second: 15.3, measured_at: "2026-11-20T15:00:00", max_tokens: 11_960 };

function backend(cost: VideoCost | null, context = 65_536) {
  server.use(
    http.get("*/api/models", () =>
      HttpResponse.json([
        { provider_id: 3, provider_name: "Qwen", model_id: "qwen", supports_vision: true, supports_video: true, supports_audio: false, context_length: context, detected: NONE, video_cost: cost },
      ]),
    ),
    http.get("*/api/conversations/7", () =>
      HttpResponse.json({
        id: "7", title: "Vidéo", created_at: NOW, updated_at: NOW, current_leaf_id: null,
        last_provider_id: 3, last_model: "qwen", messages: [],
      } satisfies Conversation),
    ),
    http.post("*/api/attachments", async ({ request }) => {
      const { filename } = (await request.json()) as { filename: string };
      const [seconds, width, height] = filename.replace(".mp4", "").split("-").map(Number);
      return HttpResponse.json(
        { id: 90, filename, mime_type: "video/mp4", size: 5000, created_at: NOW, tokens: null, frames: 8, duration: seconds, width, height },
        { status: 201 },
      );
    }),
  );
}

async function attach(name: string) {
  await screen.findByRole("button", { name: /^Modèle : / });
  fireEvent.change(screen.getByTestId("file-input"), { target: { files: [new File(["x"], name, { type: "video/mp4" })] } });
  await waitFor(() => expect(screen.getByTestId("attachment-card")).toHaveTextContent("8 images"));
}

describe("native videos and the context (step 29f)", () => {
  it("the measured rule, with the server's cap", () => {
    expect(estimateVideo(QWEN, { duration: 10, width: 320, height: 240 })).toBe(881);
    expect(estimateVideo(QWEN, { duration: 2, width: 1280, height: 720 })).toBe(1777);
    expect(estimateVideo(QWEN, { duration: 30, width: 1280, height: 720 })).toBe(11_960);
    expect(estimateVideo(QWEN, { duration: null, width: 1, height: 1 })).toBeNull();
  });

  it("warns when a video may not fit the model's context", async () => {
    backend(QWEN, 16_384); // 12 288 tokens for the files and media
    renderAppAt("/c/7");
    await attach("30-1280-720.mp4"); // capped at 11 960: fits
    expect(screen.queryByText(/risque de dépasser/)).not.toBeInTheDocument();
  });

  it("warns for a video too long for a small context", async () => {
    backend(QWEN, 8_192); // 6 144 tokens for the files and media
    renderAppAt("/c/7");
    await attach("10-1280-720.mp4"); // ≈ 8 881 tokens
    expect(
      await screen.findByText(
        "La vidéo (≈ 8 881 tokens) risque de dépasser ce que « qwen » peut lire (contexte de 8 192 tokens) : raccourcis-la ou réduis sa résolution.",
      ),
    ).toBeInTheDocument();
  });

  it("says when the cost was never measured", async () => {
    backend(null);
    renderAppAt("/c/7");
    await attach("10-1280-720.mp4");
    expect(await screen.findByText(/Le coût des vidéos n'a pas été mesuré pour « qwen »/)).toBeInTheDocument();
  });
});

describe("Administration > Modèles > coût des vidéos", () => {
  it("measures it on the server, then shows it", async () => {
    const user = userEvent.setup();
    let cost: VideoCost | null = null;
    const asked: unknown[] = [];
    server.use(
      http.get("*/api/models", () =>
        HttpResponse.json([
          { provider_id: 3, provider_name: "Qwen", model_id: "qwen", supports_vision: true, supports_video: true, supports_audio: false, context_length: 65_536, detected: NONE, video_cost: cost },
          { provider_id: 3, provider_name: "Qwen", model_id: "texte", supports_vision: false, supports_video: false, supports_audio: false, context_length: null, detected: NONE, video_cost: null },
        ]),
      ),
      http.get("*/api/admin/model-settings", () => HttpResponse.json([])),
      http.post("*/api/admin/model-settings/video-cost", async ({ request }) => {
        asked.push(await request.json());
        cost = QWEN;
        return HttpResponse.json({ ...QWEN, ten_seconds_720p: 8879, ten_seconds_480p: 3_850 });
      }),
    );
    renderAppAt("/admin/models?model=3%3A%3Aqwen");
    const panel = within(await screen.findByRole("region", { name: "Coût des vidéos" }));
    expect(panel.getByText(/Pas encore mesuré/)).toBeInTheDocument();
    await user.click(panel.getByRole("button", { name: "Mesurer le coût des vidéos" }));
    expect(await screen.findByText("Coût des vidéos mesuré pour qwen")).toBeInTheDocument();
    expect(asked).toEqual([{ provider_id: 3, model_id: "qwen" }]);
    await waitFor(() => expect(panel.getByText(/Une vidéo de 10 s ≈ .* tokens en 720p/)).toBeInTheDocument());
    expect(panel.getByText(/au plus 11 960 tokens par vidéo/)).toBeInTheDocument();
    expect(panel.getByRole("button", { name: "Mesurer à nouveau" })).toBeEnabled();
    // A model that does not read videos has no such panel.
    await user.click(screen.getByRole("button", { name: /^texte/ }));
    await screen.findByRole("complementary", { name: "Fiche de texte" });
    expect(screen.queryByRole("region", { name: "Coût des vidéos" })).not.toBeInTheDocument();
  });
});

describe("Administration layout (step 31 retouches)", () => {
  it("title and tabs stay on top while the page scrolls under them", async () => {
    renderAppAt("/admin/audio");
    const header = await screen.findByTestId("admin-header");
    expect(header).toHaveClass("sticky", "top-0", "z-20", "bg-bg");
    expect(within(header).getByRole("heading", { level: 1, name: "Administration" })).toBeInTheDocument();
    expect(within(header).getByRole("navigation", { name: "Administration" })).toBeInTheDocument();
  });

  it("the tabs only scroll sideways: no vertical bar (no tab overflowing by 1 px)", async () => {
    renderAppAt("/admin/audio");
    const nav = await screen.findByRole("navigation", { name: "Administration" });
    expect(nav).toHaveClass("overflow-x-auto", "overflow-y-hidden", "no-scrollbar");
    for (const tab of within(nav).getAllByRole("link")) expect(tab).not.toHaveClass("-mb-px");
  });

  it("Audio et vidéo: one column of sections, in this order (redesign)", async () => {
    server.use(
      http.get("*/api/admin/tts", () =>
        HttpResponse.json({ enabled: false, base_url: "", api_key_last4: null, model: "tts-1", voice: "alloy", speed: 1 }),
      ),
    );
    renderAppAt("/admin/audio");
    const tts = await screen.findByRole("region", { name: "Lecture à voix haute" });
    const column = tts.parentElement as HTMLElement;
    expect(column).toHaveClass("max-w-3xl", "space-y-6");
    expect(column).not.toHaveClass("grid");
    await screen.findByRole("region", { name: "Images, sons et vidéos joints" });
    expect(within(column).getAllByRole("region").map((r) => r.getAttribute("aria-labelledby"))).toEqual([
      "tts-title",
      "transcription-title",
      "video-title",
    ]);
    // Same footer everywhere: one « Enregistrer » per section.
    for (const region of within(column).getAllByRole("region"))
      expect(within(region).getByRole("button", { name: "Enregistrer" })).toBeInTheDocument();
  });
});

/** Step 65: dictation — the microphone button, the recording bar, and where the text goes. */
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Composer from "../src/chat/Composer.tsx";
import { MAX_DURATION } from "../src/dictation/useDictation.ts";
import { renderAppAt } from "./render.tsx";
import { server } from "./server.ts";

/** Stand-in for the browser's recorder: gives four bytes when it stops. */
class FakeRecorder {
  state = "inactive";
  mimeType = "audio/webm;codecs=opus";
  ondataavailable: ((event: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  start() {
    this.state = "recording";
  }
  stop() {
    this.state = "inactive";
    this.ondataavailable?.({ data: new Blob(["lama"]) });
    this.onstop?.();
  }
}

const track = { stop: vi.fn() };
const microphone = vi.fn();
const setMicrophone = (value: unknown) =>
  Object.defineProperty(navigator, "mediaDevices", { value, configurable: true });

beforeEach(() => {
  track.stop.mockClear();
  microphone.mockReset().mockResolvedValue({ getTracks: () => [track] });
  setMicrophone({ getUserMedia: microphone });
  vi.stubGlobal("MediaRecorder", FakeRecorder);
});
afterEach(() => {
  setMicrophone(undefined);
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function whisper(text = "Bonjour le lama.") {
  const sent: string[] = [];
  server.use(
    http.post("*/api/stt", async ({ request }) => {
      sent.push(((await request.json()) as { data_base64: string }).data_base64);
      return HttpResponse.json({ text });
    }),
  );
  return sent;
}

function open(status = { enabled: true, auto_send: false }, props = {}) {
  const user = userEvent.setup();
  const onSend = vi.fn();
  const view = render(<Composer onSend={onSend} dictationStatus={status} {...props} />);
  return { user, onSend, view, field: screen.getByRole("textbox", { name: "Message" }) };
}
const press = (name: string) => screen.findByRole("button", { name }).then((b) => b.click());
const dictate = async () => {
  await act(() => press("Dicter"));
  await act(() => press("Terminer la dictée"));
};

describe("the microphone button", () => {
  it("records, transcribes, then writes the text without sending it", async () => {
    let answer: (response: Response) => void = () => undefined;
    server.use(http.post("*/api/stt", () => new Promise<Response>((resolve) => (answer = resolve))));
    const { user, onSend, field } = open();
    await user.click(screen.getByRole("button", { name: "Dicter" }));
    expect(await screen.findByText("Je t'écoute")).toBeInTheDocument();
    expect(screen.getByRole("meter", { name: "Niveau sonore" })).toBeInTheDocument();
    expect(track.stop).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Terminer la dictée" }));
    expect(await screen.findByRole("button", { name: "Transcription en cours…" })).toBeDisabled();
    expect(screen.queryByText("Je t'écoute")).not.toBeInTheDocument();
    expect(track.stop).toHaveBeenCalled(); // the microphone is released at once
    await waitFor(() => {
      answer(HttpResponse.json({ text: "Bonjour le lama." }));
      expect(field).toHaveValue("Bonjour le lama.");
    });
    expect(screen.getByRole("button", { name: "Dicter" })).toBeEnabled();
    expect(onSend).not.toHaveBeenCalled();
  });

  it("sends the recording itself and puts the words where the cursor is", async () => {
    const sent = whisper("beau");
    const { user, field } = open();
    await user.type(field, "Un lama");
    (field as HTMLTextAreaElement).setSelectionRange(2, 2);
    await dictate();
    await waitFor(() => expect(field).toHaveValue("Un beau lama"));
    expect(sent).toHaveLength(1);
    expect(atob(sent[0].split(",")[1])).toBe("lama");
  });

  it("is not there when the server cannot transcribe", () => {
    open({ enabled: false, auto_send: false });
    expect(screen.queryByRole("button", { name: "Dicter" })).not.toBeInTheDocument();
  });

  it("forgets the recording when the dictation is cancelled or the page is left", async () => {
    const sent = whisper();
    const { user, view, field } = open();
    await user.click(screen.getByRole("button", { name: "Dicter" }));
    await user.click(await screen.findByRole("button", { name: "Annuler la dictée" }));
    expect(track.stop).toHaveBeenCalledTimes(1);
    expect(field).toHaveValue("");
    await user.click(screen.getByRole("button", { name: "Dicter" }));
    await screen.findByText("Je t'écoute");
    view.unmount();
    expect(track.stop).toHaveBeenCalledTimes(2);
    expect(sent).toEqual([]);
  });

  it("releases a microphone granted after the page was left", async () => {
    let grant: (stream: unknown) => void = () => undefined;
    microphone.mockReturnValue(new Promise((resolve) => (grant = resolve)));
    const { user, view } = open();
    await user.click(screen.getByRole("button", { name: "Dicter" }));
    expect(screen.getByRole("button", { name: "En attente du micro…" })).toBeDisabled();
    view.unmount();
    grant({ getTracks: () => [track] });
    await waitFor(() => expect(track.stop).toHaveBeenCalled());
  });

  it("ends by itself after ten minutes", async () => {
    whisper();
    const { field } = open();
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await act(() => press("Dicter"));
    await act(() => vi.advanceTimersByTimeAsync(MAX_DURATION + 100));
    await waitFor(() => expect(field).toHaveValue("Bonjour le lama."));
  });
});

describe("sending at once", () => {
  it("sends the whole message when the user chose so", async () => {
    whisper("le lama");
    const { user, onSend, field } = open({ enabled: true, auto_send: true });
    await user.type(field, "Dessine");
    await dictate();
    await waitFor(() => expect(onSend).toHaveBeenCalledWith("Dessine le lama", []));
    expect(field).toHaveValue("");
  });

  it("keeps the text in the input while an answer is being written", async () => {
    whisper();
    const { onSend, field } = open({ enabled: true, auto_send: true }, { streaming: true });
    await dictate();
    await waitFor(() => expect(field).toHaveValue("Bonjour le lama."));
    expect(onSend).not.toHaveBeenCalled();
  });

  it("is chosen in « Mon compte »", async () => {
    const saved: unknown[] = [];
    server.use(
      http.get("*/api/stt", () => HttpResponse.json({ enabled: true, auto_send: false })),
      http.put("*/api/preferences", async ({ request }) => {
        saved.push(await request.json());
        return HttpResponse.json({});
      }),
    );
    const user = userEvent.setup();
    renderAppAt("/account");
    const choice = await screen.findByRole("switch", { name: /dès la fin de la dictée/ });
    await waitFor(() => expect(choice).toBeEnabled());
    await user.click(choice);
    expect(choice).toBeChecked();
    await waitFor(() => expect(saved).toEqual([{ dictation_send: true }]));
  });
});

describe("what goes wrong is explained", () => {
  it.each([
    ["NotAllowedError", /refuse l'accès au micro/],
    ["NotFoundError", /Aucun micro/],
    ["NotReadableError", /autre application/],
  ])("%s", async (name, message) => {
    microphone.mockRejectedValue(new DOMException("", name));
    const { user } = open();
    await user.click(screen.getByRole("button", { name: "Dicter" }));
    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Dicter" })).toBeEnabled();
  });

  it("a page opened without HTTPS", async () => {
    setMicrophone(undefined);
    const { user } = open();
    await user.click(screen.getByRole("button", { name: "Dicter" }));
    expect(await screen.findByText(/HTTPS ou sur localhost/)).toBeInTheDocument();
  });

  it("silence, and a server that fails", async () => {
    whisper("");
    const { field } = open();
    await dictate();
    expect(await screen.findByText("Aucune parole n'a été reconnue.")).toBeInTheDocument();
    server.use(
      http.post("*/api/stt", () => HttpResponse.json({ detail: "Whisper dort." }, { status: 502 })),
    );
    await dictate();
    expect(screen.queryByText("Aucune parole n'a été reconnue.")).not.toBeInTheDocument();
    expect(await screen.findByText("Whisper dort.")).toBeInTheDocument();
    expect(field).toHaveValue("");
  });
});

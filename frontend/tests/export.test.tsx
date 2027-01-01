import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderAppAt } from "./render.tsx";
import { server } from "./server.ts";

const NOW = new Date().toISOString();

type Download = { href: string; name: string; text: string };
let downloads: Download[] = [];
const blobs = new Map<string, Blob>();

beforeEach(() => {
  downloads = [];
  let n = 0;
  // jsdom has no object URLs and does not download: record what would be saved.
  URL.createObjectURL = (blob: Blob) => {
    const url = `blob:llamatch/${++n}`;
    blobs.set(url, blob);
    return url;
  };
  URL.revokeObjectURL = () => {};
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
    const blob = blobs.get(this.href);
    downloads.push({ href: this.href, name: this.download, text: "" });
    void blob?.text().then((text) => (downloads[downloads.length - 1].text = text));
  });
});

const original = { create: URL.createObjectURL, revoke: URL.revokeObjectURL };

afterEach(() => {
  vi.restoreAllMocks();
  URL.createObjectURL = original.create;
  URL.revokeObjectURL = original.revoke;
  blobs.clear();
});

function backend() {
  const requested: string[] = [];
  server.use(
    http.get("*/api/conversations", () =>
      HttpResponse.json([{ id: 7, title: "Compter", created_at: NOW, updated_at: NOW }]),
    ),
    http.get("*/api/conversations/7/export", ({ request }) => {
      const format = new URL(request.url).searchParams.get("format");
      requested.push(format ?? "");
      return format === "md"
        ? new HttpResponse("# Compter\n", {
            headers: {
              "Content-Type": "text/markdown; charset=utf-8",
              "Content-Disposition": 'attachment; filename="llamatch-compter.md"',
            },
          })
        : HttpResponse.json(
            { llamatch_export_version: 1, messages: [{ content: "deux" }, { content: "DEUX" }] },
            { headers: { "Content-Disposition": 'attachment; filename="llamatch-compter.json"' } },
          );
    }),
  );
  return requested;
}

async function exportAs(user: ReturnType<typeof userEvent.setup>, label: RegExp) {
  await user.click(await screen.findByRole("button", { name: "Actions pour « Compter »" }));
  await user.click(await screen.findByRole("menuitem", { name: "Exporter…" }));
  const dialog = await screen.findByRole("dialog", { name: "Exporter la conversation" });
  await user.click(within(dialog).getByRole("button", { name: label }));
}

describe("exporting from the conversation menu", () => {
  it("JSON: downloads the file named by the server", async () => {
    const user = userEvent.setup();
    const requested = backend();
    renderAppAt("/");
    await exportAs(user, /^JSON/);
    await waitFor(() => expect(downloads).toHaveLength(1));
    expect(requested).toEqual(["json"]);
    expect(downloads[0].name).toBe("llamatch-compter.json");
    await waitFor(() => expect(downloads[0].text).toContain('"DEUX"'));
    expect(await screen.findByText("Export téléchargé")).toBeInTheDocument();
    expect(screen.getByText("llamatch-compter.json")).toBeInTheDocument();
  });

  it("Markdown: downloads the readable file", async () => {
    const user = userEvent.setup();
    const requested = backend();
    renderAppAt("/");
    await exportAs(user, /^Markdown/);
    await waitFor(() => expect(downloads).toHaveLength(1));
    expect(requested).toEqual(["md"]);
    expect(downloads[0].name).toBe("llamatch-compter.md");
    await waitFor(() => expect(downloads[0].text).toBe("# Compter\n"));
  });

  it("a refused export is reported, nothing is downloaded", async () => {
    const user = userEvent.setup();
    backend();
    server.use(
      http.get("*/api/conversations/7/export", () =>
        HttpResponse.json({ detail: "Conversation introuvable." }, { status: 404 }),
      ),
    );
    renderAppAt("/");
    await exportAs(user, /^JSON/);
    expect(await screen.findByText("L'export n'a pas pu être téléchargé")).toBeInTheDocument();
    expect(screen.getByText("Conversation introuvable.")).toBeInTheDocument();
    expect(downloads).toEqual([]);
  });
});

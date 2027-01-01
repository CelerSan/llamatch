import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import type { Conversation, Message } from "../src/api/conversations.ts";
import { detectOs } from "../src/api/chat.ts";
import type { DefaultSettings } from "../src/api/modelSettings.ts";
import ToolCallsBlock from "../src/chat/ToolCallsBlock.tsx";
import ToolChecklist from "../src/chat/ToolChecklist.tsx";
import { HEADER_MENU, PLUS, renderAppAt } from "./render.tsx";
import { server } from "./server.ts";

const NOW = "2026-11-20T10:00:00Z";

function sse(event: string, data: object) {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

function gate() {
  let open!: () => void;
  const promise = new Promise<void>((resolve) => (open = resolve));
  return { promise, open };
}

function streamed(parts: (string | Promise<void>)[]) {
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      for (const part of parts) {
        if (typeof part === "string") controller.enqueue(encoder.encode(part));
        else await part;
      }
      controller.close();
    },
  });
  return new HttpResponse(body, {
    headers: { "Content-Type": "text/event-stream" },
  });
}

function message(
  fields: Partial<Message> & Pick<Message, "id" | "role" | "content">,
): Message {
  return {
    parent_id: null,
    reasoning: null,
    provider_id: 3,
    provider_name: "Faux LLM",
    model: "fake-tools",
    status: "complete",
    metadata: {},
    created_at: NOW,
    updated_at: NOW,
    sibling_count: 1,
    sibling_position: 1,
    sibling_ids: [],
    attachments: [],
    ...fields,
  };
}

function conversation(messages: Message[]) {
  server.use(
    http.get("*/api/conversations/7", () =>
      HttpResponse.json({
        id: "7",
        title: "Outils",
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

describe("tools called by an answer (step 32a)", () => {
  it("a saved answer shows its tools folded, results as plain text", async () => {
    const user = userEvent.setup();
    conversation([
      message({ id: 1, role: "user", content: "Combien font 6 * 7 ?" }),
      message({
        id: 2,
        role: "assistant",
        parent_id: 1,
        content: "Ça fait **42**.",
        metadata: {
          tool_rounds: [
            {
              content: "Je calcule.",
              calls: [
                {
                  id: "c1",
                  name: "calculator",
                  arguments: '{"expression": "6 * 7"}',
                  status: "success",
                  result: "<img src=x onerror=alert(1)> 6 * 7 = 42",
                  duration_ms: 12,
                },
              ],
            },
          ],
        },
      }),
    ]);
    renderAppAt("/c/7");
    const toggle = await screen.findByRole("button", {
      name: /^Outil calculator réussi 0 s$/,
    });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByText("Je calcule.")).toBeInTheDocument();
    expect(screen.getByText("42").tagName).toBe("STRONG"); // the answer itself is Markdown
    await user.click(toggle);
    // Untrusted result: plain text, never HTML.
    const result = screen.getByText("<img src=x onerror=alert(1)> 6 * 7 = 42");
    expect(result.tagName).toBe("PRE");
    expect(document.querySelector("article img")).toBeNull();
    expect(screen.getByText(/"expression": "6 \* 7"/)).toBeInTheDocument(); // indented JSON
  });

  it("while streaming: the tool runs, then the answer starts afresh after it", async () => {
    const user = userEvent.setup();
    conversation([]);
    const done = gate();
    const end = gate();
    server.use(
      http.post("*/api/conversations/7/messages", () =>
        streamed([
          sse("user_message", { id: 10, parent_id: null }),
          sse("assistant_start", {
            id: 11,
            parent_id: 10,
            provider_id: 3,
            model: "fake-tools",
          }),
          sse("content_delta", { text: "Je regarde l'heure." }),
          sse("tool_call_start", {
            round: 0,
            content: "Je regarde l'heure.",
            id: "c1",
            name: "get_current_time",
            arguments: "{}",
            status: "running",
          }),
          done.promise,
          sse("tool_call_end", {
            round: 0,
            id: "c1",
            name: "get_current_time",
            arguments: "{}",
            status: "success",
            result: "2026-11-20T10:00:00+00:00",
            duration_ms: 3,
          }),
          sse("content_delta", { text: "Il est 10 h." }),
          end.promise,
          sse("assistant_end", { id: 11, status: "complete", metadata: {} }),
        ]),
      ),
    );
    renderAppAt("/c/7");
    await screen.findByRole("button", { name: /^Modèle : / });
    await user.type(
      screen.getByRole("textbox", { name: "Message" }),
      "Quelle heure ?{Enter}",
    );
    expect(
      await screen.findByRole("button", {
        name: /^Outil get_current_time en cours/,
      }),
    ).toBeInTheDocument();
    expect(screen.getAllByText("Je regarde l'heure.")).toHaveLength(1); // not repeated
    done.open();
    expect(
      await screen.findByRole("button", {
        name: /^Outil get_current_time réussi/,
      }),
    ).toBeInTheDocument();
    expect(await screen.findByText("Il est 10 h.")).toBeInTheDocument();
    expect(screen.getAllByText("Je regarde l'heure.")).toHaveLength(1);
    end.open();
  });

  it("several calls, a failure and an interrupted call", async () => {
    const user = userEvent.setup();
    render(
      <ToolCallsBlock
        calls={[
          {
            id: "a",
            name: "calculator",
            arguments: "{oups",
            status: "error",
            result: "Erreur : JSON",
          },
          {
            id: "b",
            name: "get_current_time",
            arguments: "{}",
            status: "interrupted",
          },
        ]}
      />,
    );
    // One action block per call.
    expect(within(screen.getByRole("list", { name: "Actions du modèle" })).getAllByRole("listitem")).toHaveLength(2);
    expect(screen.getByRole("button", { name: /^Outil get_current_time interrompu/ })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /^Outil calculator échoué/ }));
    expect(screen.getByText("{oups")).toBeInTheDocument(); // invalid JSON shown as written
  });
});

describe("tree", () => {
  it("an answer that used tools shows how many", async () => {
    const user = userEvent.setup();
    conversation([
      message({ id: 1, role: "user", content: "1 + 2" }),
      message({ id: 2, role: "assistant", parent_id: 1, content: "3" }),
    ]);
    server.use(
      http.get("*/api/conversations/7/tree", () =>
        HttpResponse.json({
          current_leaf_id: 2,
          roots: [
            {
              id: 1,
              role: "user",
              excerpt: "1 + 2",
              model: null,
              status: "complete",
              tool_calls: 0,
              children: [
                {
                  id: 2,
                  role: "assistant",
                  excerpt: "3",
                  model: "fake-tools",
                  status: "complete",
                  tool_calls: 2,
                  children: [],
                },
              ],
            },
          ],
        }),
      ),
    );
    renderAppAt("/c/7");
    await user.click(await screen.findByRole("button", { name: HEADER_MENU }));
    await user.click(await screen.findByRole("menuitem", { name: "Voir l'arbre" }));
    expect(
      await screen.findByRole("button", {
        name: "Réponse (fake-tools), 2 outils : 3",
      }),
    ).toBeInTheDocument();
  });
});

describe("Administration > Modèles: tools option", () => {
  const EMPTY: DefaultSettings = {
    temperature: null,
    top_p: null,
    max_context: null,
    max_tokens: null,
    system_prompt: null,
    include_reasoning: null,
    supports_vision: null,
    supports_video: null,
    supports_audio: null,
    transcription: null,
    media_history: null,
    thinking_budget: null,
    tools_enabled: null,
    excluded_tools: null,
  };

  function backend(type: string) {
    const saved: unknown[] = [];
    server.use(
      http.get("*/api/admin/model-settings", () => HttpResponse.json([])),
      http.put("*/api/admin/model-settings", async ({ request }) => {
        const body = await request.json();
        saved.push(body);
        return HttpResponse.json(body);
      }),
      http.get("*/api/admin/models", () =>
        HttpResponse.json([
          {
            id: 4,
            name: "Serveur",
            type,
            enabled: true,
            error: null,
            models: [
              {
                provider_id: 4,
                provider_name: "Serveur",
                model_id: "m",
                supports_vision: false,
                supports_video: false,
                supports_audio: false,
                context_length: null,
                detected: {
                  vision: null,
                  video: null,
                  audio: null,
                  context_length: null,
                },
                hidden: false,
                favorite: false,
                manual: false,
                visibility: "all",
                roles: [],
                missing: false,
              },
            ],
          },
        ]),
      ),
    );
    return saved;
  }

  it("off by default; turned on for an OpenAI-compatible server", async () => {
    const user = userEvent.setup();
    const saved = backend("openai_compatible");
    renderAppAt("/admin/models?model=4%3A%3Am");
    const option = await screen.findByRole("switch", {
      name: "Outils (appels de fonctions)",
    });
    expect(option).not.toBeChecked();
    expect(
      screen.getByText(/lance llama-server avec --jinja/),
    ).toBeInTheDocument();
    await user.click(option);
    await user.click(screen.getByRole("button", { name: "Enregistrer" }));
    await waitFor(() => expect(saved).toHaveLength(1));
    expect(saved[0]).toEqual({
      provider_id: 4,
      model_id: "m",
      ...EMPTY,
      tools_enabled: true,
    });
  });

  it("tools attributed by default: unchecking one; a forbidden one cannot be checked", async () => {
    const user = userEvent.setup();
    const saved = backend("openai_compatible");
    server.use(
      http.get("*/api/admin/tools", () =>
        HttpResponse.json([
          { name: "get_current_time", description: "Heure.", category: "browser", mode: "confirm" },
          { name: "calculator", description: "Calcule.", category: "demo", mode: "auto" },
          { name: "mcp_test_echo", description: "Écho.", category: "mcp", mode: "forbidden" },
        ]),
      ),
    );
    renderAppAt("/admin/models?model=4%3A%3Am");
    await user.click(await screen.findByRole("switch", { name: "Outils (appels de fonctions)" }));
    const list = await screen.findByRole("group", { name: "Outils attribués par défaut" });
    const calculator = within(list).getByRole("checkbox", { name: /^calculator/ });
    expect(calculator).toBeChecked(); // every tool by default
    expect(within(list).getByRole("checkbox", { name: /^mcp_test_echo/ })).toBeDisabled();
    expect(within(list).getByText("(interdit dans Outils)")).toBeInTheDocument();
    await user.click(calculator);
    await user.click(screen.getByRole("button", { name: "Enregistrer" }));
    await waitFor(() => expect(saved).toHaveLength(1));
    expect(saved[0]).toMatchObject({ tools_enabled: true, excluded_tools: ["calculator"] });
  });

  it("not available for Anthropic or Google (said in the page)", async () => {
    backend("anthropic");
    renderAppAt("/admin/models?model=4%3A%3Am");
    const sheet = await screen.findByRole("complementary", {
      name: "Fiche de m",
    });
    expect(
      within(sheet).getByRole("switch", {
        name: "Outils (appels de fonctions)",
      }),
    ).toBeDisabled();
    expect(
      within(sheet).getByText(/serveurs compatibles OpenAI seulement/),
    ).toBeInTheDocument();
  });
});

describe("browser tools (step 32a)", () => {
  it("each answer request carries the browser's time zone and system, nothing else", async () => {
    const user = userEvent.setup();
    conversation([]);
    let sent: Record<string, unknown> = {};
    server.use(
      http.post("*/api/conversations/7/messages", async ({ request }) => {
        sent = (await request.json()) as Record<string, unknown>;
        return streamed([
          sse("user_message", { id: 10, parent_id: null }),
          sse("assistant_start", {
            id: 11,
            parent_id: 10,
            provider_id: 3,
            model: "fake-echo",
          }),
          sse("assistant_end", { id: 11, status: "complete", metadata: {} }),
        ]);
      }),
    );
    renderAppAt("/c/7");
    await screen.findByRole("button", { name: /^Modèle : / });
    await user.type(
      screen.getByRole("textbox", { name: "Message" }),
      "Bonjour{Enter}",
    );
    await waitFor(() => expect(sent.client).toBeDefined());
    const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    expect(sent.client).toEqual({
      timezone,
      os: detectOs(navigator.userAgent),
    });
  });

  it("recognises the usual systems", () => {
    const ua = (s: string) => `Mozilla/5.0 (${s}) AppleWebKit/537.36`;
    expect(detectOs(ua("X11; Linux x86_64"))).toBe("Linux");
    expect(detectOs(ua("Windows NT 10.0; Win64; x64"))).toBe("Windows");
    expect(detectOs(ua("Macintosh; Intel Mac OS X 14_5"))).toBe("macOS");
    expect(detectOs(ua("Linux; Android 15; Pixel 9"))).toBe("Android");
    expect(detectOs(ua("iPhone; CPU iPhone OS 18_0 like Mac OS X"))).toBe(
      "iOS",
    );
    expect(detectOs(ua("X11; CrOS x86_64 16002.0.0"))).toBe("ChromeOS");
    expect(detectOs("", "Linux")).toBe("Linux");
    expect(detectOs("curl/8.0")).toBeNull();
  });
});

describe("approval of a tool call (step 32b)", () => {
  function waitingAnswer() {
    const decided = gate();
    const decisions: unknown[] = [];
    server.use(
      http.post("*/api/tool-calls/:id/decision", async ({ request, params }) => {
        decisions.push({ id: params.id, ...((await request.json()) as object) });
        decided.open();
        return new HttpResponse(null, { status: 204 });
      }),
      http.post("*/api/conversations/7/messages", () =>
        streamed([
          sse("user_message", { id: 10, parent_id: null }),
          sse("assistant_start", { id: 11, parent_id: 10, provider_id: 3, model: "fake-tools" }),
          sse("tool_call_start", {
            round: 0,
            content: "",
            id: "c1",
            name: "calculator",
            arguments: '{"expression": "6 * 7"}',
            status: "pending",
            approval_id: "abc",
          }),
          sse("tool_approval_required", { round: 0, id: "c1", approval_id: "abc", name: "calculator" }),
          ": waiting for the user's decision\n\n",
          decided.promise,
          sse("tool_approval_decided", { round: 0, id: "c1", decision: "deny" }),
          sse("tool_call_end", {
            round: 0,
            id: "c1",
            name: "calculator",
            arguments: '{"expression": "6 * 7"}',
            status: "refused",
            result: "Refusé par l'utilisateur : l'outil n'a pas été lancé.",
            duration_ms: 0,
          }),
          sse("content_delta", { text: "D'accord, je ne calcule pas." }),
          sse("assistant_end", { id: 11, status: "complete", metadata: {} }),
        ]),
      ),
    );
    return decisions;
  }

  it("the block opens with Autoriser / Refuser; refusing is sent and shown", async () => {
    const user = userEvent.setup();
    conversation([]);
    const decisions = waitingAnswer();
    renderAppAt("/c/7");
    await screen.findByRole("button", { name: /^Modèle : / });
    await user.type(screen.getByRole("textbox", { name: "Message" }), "6 * 7 ?{Enter}");
    const block = await screen.findByRole("button", {
      name: /^Outil calculator autorisation demandée/,
    });
    expect(block).toHaveAttribute("aria-expanded", "true"); // open while it waits
    const group = screen.getByRole("group", { name: "Autoriser l'outil calculator ?" });
    expect(within(group).getByRole("button", { name: "Autoriser" })).toBeEnabled();
    expect(
      within(group).getByRole("button", { name: "Toujours autoriser dans cette conversation" }),
    ).toBeEnabled();
    expect(screen.getByText(/"expression": "6 \* 7"/)).toBeInTheDocument(); // arguments first
    await user.click(within(group).getByRole("button", { name: "Refuser" }));
    expect(decisions).toEqual([{ id: "abc", decision: "deny" }]);
    expect(await screen.findByText("D'accord, je ne calcule pas.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Outil calculator refusé/ })).toBeInTheDocument();
    expect(screen.queryByRole("group", { name: /Autoriser l'outil/ })).not.toBeInTheDocument();
  });

  it("buttons are disabled once clicked; a failed decision can be sent again", async () => {
    const user = userEvent.setup();
    server.use(
      http.post("*/api/tool-calls/:id/decision", () =>
        HttpResponse.json({ detail: "Demande d'autorisation introuvable." }, { status: 404 }),
      ),
    );
    render(
      <ToolCallsBlock
        calls={[
          { id: "c", name: "calculator", arguments: "{}", status: "pending", approval_id: "x" },
        ]}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Autoriser" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Demande d'autorisation introuvable.");
    expect(screen.getByRole("button", { name: "Autoriser" })).toBeEnabled();
  });

  it("a call allowed runs: the block shows it in progress", async () => {
    render(
      <ToolCallsBlock
        calls={[{ id: "c", name: "calculator", arguments: "{}", status: "running" }]}
      />,
    );
    expect(screen.getByRole("button", { name: /^Outil calculator en cours/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Autoriser" })).not.toBeInTheDocument();
  });
});

describe("Administration > Outils (step 32b)", () => {
  it("lists the tools with their mode and changes one", async () => {
    const user = userEvent.setup();
    const saved: unknown[] = [];
    let tools = [
      { name: "get_current_time", description: "Donne l'heure.", category: "browser", mode: "confirm" },
      { name: "calculator", description: "Calcule.", category: "demo", mode: "confirm" },
    ];
    server.use(
      http.get("*/api/admin/tools", () => HttpResponse.json(tools)),
      http.put("*/api/admin/tools/:name", async ({ request, params }) => {
        const body = (await request.json()) as { mode: string };
        saved.push({ name: params.name, ...body });
        tools = tools.map((t) => (t.name === params.name ? { ...t, mode: body.mode } : t));
        return HttpResponse.json(tools.find((t) => t.name === params.name));
      }),
    );
    renderAppAt("/admin/tools");
    const tabs = within(await screen.findByRole("navigation", { name: "Outils" }));
    expect(tabs.getByRole("link", { name: "Outils" })).toHaveAttribute("aria-current", "page");
    // A segmented control (radio group) per tool, named like the former select.
    const mode = await screen.findByRole("radiogroup", { name: "Mode de get_current_time" });
    expect(within(mode).getByRole("radio", { name: "Sur confirmation" })).toBeChecked();
    // The chosen look follows aria-checked (a tooltip on the segment rewrites data-state).
    expect(within(mode).getByRole("radio", { name: "Sur confirmation" }).className).toContain(
      "aria-checked:bg-accent-soft",
    );
    expect(screen.getByRole("heading", { name: "Navigateur" })).toBeInTheDocument();
    await user.click(within(mode).getByRole("radio", { name: "Automatique" }));
    await waitFor(() => expect(saved).toEqual([{ name: "get_current_time", mode: "auto" }]));
    await waitFor(() => expect(within(mode).getByRole("radio", { name: "Automatique" })).toBeChecked());
    const other = screen.getByRole("radiogroup", { name: "Mode de calculator" });
    expect(within(other).getByRole("radio", { name: "Sur confirmation" })).toBeChecked();
  });

  it("searches, filters by mode and folds a group", async () => {
    const user = userEvent.setup();
    server.use(
      http.get("*/api/admin/tools", () =>
        HttpResponse.json([
          { name: "get_current_time", description: "Donne l'heure.", category: "browser", group: "Navigateur", mode: "confirm" },
          { name: "calculator", description: "Calcule.", category: "demo", group: "Démonstration", mode: "auto" },
          { name: "dice", description: "Lance un dé.", category: "demo", group: "Démonstration", mode: "forbidden" },
        ]),
      ),
    );
    renderAppAt("/admin/tools");
    const search = await screen.findByRole("searchbox", { name: "Rechercher un outil" });
    await user.type(search, "heure");
    expect(screen.getByRole("radiogroup", { name: "Mode de get_current_time" })).toBeInTheDocument();
    expect(screen.queryByRole("radiogroup", { name: "Mode de calculator" })).not.toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Démonstration" })).not.toBeInTheDocument();
    await user.clear(search);
    await user.type(search, "introuvable");
    expect(screen.getByText("Aucun outil ne correspond.")).toBeInTheDocument();
    await user.clear(search);

    const filter = screen.getByRole("radiogroup", { name: "Filtrer par mode" });
    await user.click(within(filter).getByRole("radio", { name: "Interdits" }));
    expect(screen.getByRole("radiogroup", { name: "Mode de dice" })).toBeInTheDocument();
    expect(screen.queryByRole("radiogroup", { name: "Mode de calculator" })).not.toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Navigateur" })).not.toBeInTheDocument();
    await user.click(within(filter).getByRole("radio", { name: "Tous" }));

    const fold = screen.getByRole("button", { name: "Démonstration" });
    expect(fold).toHaveAttribute("aria-expanded", "true");
    await user.click(fold);
    expect(fold).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("radiogroup", { name: "Mode de calculator" })).not.toBeInTheDocument();
    expect(screen.getByRole("radiogroup", { name: "Mode de get_current_time" })).toBeInTheDocument();
  });

  it("applies a mode to a whole group, tool by tool (same API)", async () => {
    const user = userEvent.setup();
    const saved: unknown[] = [];
    let tools = [
      { name: "get_current_time", description: "Donne l'heure.", category: "browser", group: "Navigateur", mode: "confirm" },
      { name: "calculator", description: "Calcule.", category: "demo", group: "Démonstration", mode: "auto" },
      { name: "dice", description: "Lance un dé.", category: "demo", group: "Démonstration", mode: "confirm" },
    ];
    server.use(
      http.get("*/api/admin/tools", () => HttpResponse.json(tools)),
      http.put("*/api/admin/tools/:name", async ({ request, params }) => {
        const body = (await request.json()) as { mode: string };
        saved.push({ name: params.name, ...body });
        tools = tools.map((t) => (t.name === params.name ? { ...t, mode: body.mode } : t));
        return HttpResponse.json(tools.find((t) => t.name === params.name));
      }),
    );
    renderAppAt("/admin/tools");
    await user.click(
      await screen.findByRole("button", { name: "Appliquer un mode à tout le groupe Démonstration" }),
    );
    await user.click(await screen.findByRole("menuitem", { name: "Tout en « Interdit »" }));
    await waitFor(() =>
      expect(saved).toEqual([
        { name: "calculator", mode: "forbidden" },
        { name: "dice", mode: "forbidden" },
      ]),
    );
    const dice = screen.getByRole("radiogroup", { name: "Mode de dice" });
    await waitFor(() => expect(within(dice).getByRole("radio", { name: "Interdit" })).toBeChecked());
    expect(await screen.findByText("Démonstration : 2 outils en « Interdit »")).toBeInTheDocument();
    // The other group is untouched.
    const time = screen.getByRole("radiogroup", { name: "Mode de get_current_time" });
    expect(within(time).getByRole("radio", { name: "Sur confirmation" })).toBeChecked();
  });
});

describe("a message typed while the previous answer ends", () => {
  it("waits in the field (never lost) until the connection is over", async () => {
    const user = userEvent.setup();
    conversation([]);
    const title = gate();
    const posted: string[] = [];
    server.use(
      http.post("*/api/conversations/7/messages", async ({ request }) => {
        posted.push(((await request.json()) as { content: string }).content);
        return streamed([
          sse("user_message", { id: 10 + posted.length * 2, parent_id: null }),
          sse("assistant_start", { id: 11 + posted.length * 2, parent_id: 10, provider_id: 3, model: "fake-echo" }),
          sse("content_delta", { text: "Fini." }),
          sse("assistant_end", { id: 11 + posted.length * 2, status: "complete", metadata: {} }),
          title.promise, // the title is still being written
          sse("conversation_title", { id: "7", title: "Titre" }),
        ]);
      }),
    );
    renderAppAt("/c/7");
    await screen.findByRole("button", { name: /^Modèle : / });
    const field = screen.getByRole("textbox", { name: "Message" });
    await user.type(field, "Un{Enter}");
    expect(await screen.findByText("Fini.")).toBeInTheDocument();
    await user.type(field, "Deux{Enter}");
    expect(field).toHaveValue("Deux"); // kept
    expect(screen.getByRole("button", { name: "Envoyer" })).toBeDisabled();
    expect(posted).toEqual(["Un"]);
    title.open();
    await waitFor(() => expect(screen.getByRole("button", { name: "Envoyer" })).toBeEnabled());
    await user.type(field, "{Enter}");
    await waitFor(() => expect(posted).toEqual(["Un", "Deux"]));
  });
});

describe("quick settings: the user's own tools for a model", () => {
  const DEFAULTS = {
    temperature: 0.5,
    top_p: null,
    max_context: null,
    max_tokens: null,
    system_prompt: null,
    include_reasoning: null,
    supports_vision: null,
    supports_video: null,
    supports_audio: null,
    transcription: null,
    media_history: null,
    thinking_budget: null,
    tools_enabled: true,
    excluded_tools: ["calculator"],
  };

  it("menu « + »: one line per group, a group taken away entirely is hidden, saved at once", async () => {
    const user = userEvent.setup();
    const puts: unknown[] = [];
    let mine: Record<string, unknown> = { temperature: 0.7, system_prompt: "Bref.", excluded_tools: null };
    server.use(
      http.get("*/api/model-settings", () => HttpResponse.json({ defaults: DEFAULTS, mine })),
      http.put("*/api/model-settings", async ({ request }) => {
        const body = (await request.json()) as Record<string, unknown>;
        puts.push(body);
        mine = body;
        return HttpResponse.json({ defaults: DEFAULTS, mine });
      }),
      http.get("*/api/tools", () =>
        HttpResponse.json([
          { name: "get_current_time", description: "Heure.", category: "browser", group: "Navigateur" },
          { name: "get_runtime_info", description: "Environnement.", category: "browser", group: "Navigateur" },
          { name: "calculator", description: "Calcule.", category: "demo", group: "Démonstration" },
        ]),
      ),
    );
    renderAppAt("/");
    await screen.findByRole("button", { name: /^Modèle : / });
    // The settings panel only has the temperature and the system prompt now.
    await user.click(screen.getByRole("button", { name: /^Modèle : / }));
    await user.click(await screen.findByRole("button", { name: /^Personnaliser fake-echo…/ }));
    const settings = await screen.findByRole("dialog", { name: "Personnaliser fake-echo" });
    expect(await within(settings).findByLabelText("Température")).toBeInTheDocument();
    expect(within(settings).queryByRole("checkbox")).not.toBeInTheDocument();
    await user.keyboard("{Escape}");

    const pill = await screen.findByRole("button", { name: PLUS });
    expect(pill).toHaveAccessibleName("Ajouter"); // nothing changed by the user
    await user.click(pill);
    const panel = await screen.findByRole("dialog", { name: "Ajouts et outils" });
    const list = await within(panel).findByRole("list", { name: "Outils attribués" });
    // Démonstration (its only tool taken away by the administrator, 0/0) is not shown.
    expect(within(list).queryByText("Démonstration")).not.toBeInTheDocument();
    expect(within(list).getByText("2/2")).toBeInTheDocument();
    // Tool by tool, after unfolding the group; descriptions on one line, full text in title.
    await user.click(within(list).getByRole("button", { name: "Détail : Navigateur" }));
    expect(within(list).getByText("Environnement.")).toHaveAttribute("title", "Environnement.");
    await user.click(within(list).getByRole("checkbox", { name: /^get_runtime_info/ }));
    await waitFor(() =>
      expect(puts[0]).toEqual({
        provider_id: 3,
        model_id: "fake-echo",
        temperature: 0.7,
        system_prompt: "Bref.",
        excluded_tools: ["get_runtime_info"],
      }),
    );
    expect(await within(list).findByText("1/2")).toBeInTheDocument();
    // The group's switch takes the whole group away.
    await user.click(within(list).getByRole("switch", { name: "Outils du groupe Navigateur" }));
    await waitFor(() =>
      expect(puts[1]).toMatchObject({ excluded_tools: ["get_current_time", "get_runtime_info"] }),
    );
    await waitFor(() => expect(pill).toHaveAccessibleName("Ajouter, outils modifiés"));
  });

  it("the model has no tools and no MCP server is set up: only the « Artefacts » switch", async () => {
    // Until step 34 the « Outils » pill was hidden here; it now holds the « Artefacts » switch.
    const user = userEvent.setup();
    renderAppAt("/");
    await screen.findByRole("button", { name: /^Modèle : / });
    await user.click(await screen.findByRole("button", { name: PLUS }));
    expect(await screen.findByRole("switch", { name: "Artefacts" })).toBeChecked();
    expect(screen.queryByRole("switch", { name: "Outils MCP" })).not.toBeInTheDocument();
    expect(screen.queryByRole("list", { name: "Outils attribués" })).not.toBeInTheDocument();
  });
});

describe("tool checklist grouped by kind (step 32d)", () => {
  it("one card per group with a counter; « Tout décocher » takes the whole group away", async () => {
    const user = userEvent.setup();
    let excluded = new Set<string>();
    const tools = [
      { name: "get_current_time", label: "get_current_time", description: "Heure.", category: "browser", group: "Navigateur" },
      { name: "mcp_test_add", label: "add", description: "Additionne.", category: "mcp", group: "MCP · test" },
      { name: "mcp_test_echo", label: "echo", description: "Écho.", category: "mcp", group: "MCP · test" },
      { name: "calculator", label: "calculator", description: "Calcule.", category: "demo", group: "Démonstration" },
    ];
    const { rerender } = render(
      <ToolChecklist legend="Outils" hint="…" tools={tools} excluded={excluded} onChange={(next) => (excluded = next)} />,
    );
    const mcp = screen.getByRole("region", { name: "MCP · test" });
    expect(within(mcp).getByText("2/2")).toBeInTheDocument();
    expect(within(mcp).getByRole("checkbox", { name: /^add/ })).toBeChecked();
    expect(within(mcp).getByText("mcp_test_add")).toBeInTheDocument(); // full name, small
    expect(screen.getByRole("region", { name: "Navigateur" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Démonstration" })).toBeInTheDocument();
    await user.click(within(mcp).getByRole("button", { name: "Tout décocher : MCP · test" }));
    expect([...excluded].sort()).toEqual(["mcp_test_add", "mcp_test_echo"]);
    rerender(
      <ToolChecklist legend="Outils" hint="…" tools={tools} excluded={excluded} onChange={(next) => (excluded = next)} />,
    );
    expect(within(mcp).getByText("0/2")).toBeInTheDocument();
    expect(within(mcp).getByRole("button", { name: "Tout cocher : MCP · test" })).toBeInTheDocument();
  });
});

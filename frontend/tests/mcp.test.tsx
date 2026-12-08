import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import type { Conversation } from "../src/api/conversations.ts";
import type { McpServer } from "../src/api/mcp.ts";
import { renderAppAt } from "./render.tsx";
import { server } from "./server.ts";

const NOW = "2026-11-21T10:00:00Z";

function mcpServer(fields: Partial<McpServer> = {}): McpServer {
  return {
    id: 1,
    name: "test",
    kind: "http",
    transport: "auto",
    url: "http://localhost:9997",
    command: null,
    args: [],
    header_names: [],
    env_names: [],
    enabled: true,
    detected_transport: null,
    detected_path: null,
    tools: [],
    errors: [],
    tools_updated_at: null,
    ...fields,
  };
}

const TOOLS = [
  { name: "add", model_name: "mcp_test_add", description: "Additionne.", enabled: true },
  { name: "echo", model_name: "mcp_test_echo", description: "Renvoie le texte.", enabled: true },
];

describe("Administration > MCP (step 32c)", () => {
  it("adds a server with an encrypted header, tests it, turns a tool off", async () => {
    const user = userEvent.setup();
    let servers: McpServer[] = [];
    const sent: { method: string; path: string; body?: unknown }[] = [];
    server.use(
      http.get("*/api/admin/mcp", () => HttpResponse.json(servers)),
      http.post("*/api/admin/mcp", async ({ request }) => {
        const body = (await request.json()) as { headers: Record<string, string> };
        sent.push({ method: "POST", path: "/admin/mcp", body });
        servers = [mcpServer({ header_names: Object.keys(body.headers) })];
        return HttpResponse.json(servers[0], { status: 201 });
      }),
      http.post("*/api/admin/mcp/1/test", () => {
        servers = [
          mcpServer({
            header_names: ["Authorization"],
            detected_transport: "streamable_http",
            detected_path: "/mcp",
            tools: TOOLS,
          }),
        ];
        return HttpResponse.json({
          ok: true,
          message: "Connecté : Streamable HTTP sur /mcp, 2 outils.",
          server: servers[0],
        });
      }),
      http.put("*/api/admin/mcp/1/tools/:name", async ({ request, params }) => {
        const body = (await request.json()) as { enabled: boolean };
        sent.push({ method: "PUT", path: `tools/${String(params.name)}`, body });
        servers = [{ ...servers[0], tools: TOOLS.map((t) => (t.name === params.name ? { ...t, enabled: body.enabled } : t)) }];
        return HttpResponse.json(servers[0]);
      }),
    );
    renderAppAt("/admin/mcp");
    expect(await screen.findByRole("link", { name: "MCP" })).toHaveAttribute("aria-current", "page");
    expect(await screen.findByText(/Aucun serveur MCP/)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Ajouter" }));
    const form = screen.getByRole("form", { name: "Nouveau serveur MCP" });
    await user.type(within(form).getByLabelText("Nom"), "test");
    await user.type(within(form).getByLabelText("Adresse"), "http://localhost:9997");
    expect(within(form).getByLabelText("Transport")).toHaveValue("auto");
    await user.click(within(form).getByRole("button", { name: "Ajouter un en-tête" }));
    await user.type(within(form).getByLabelText("Nom de l'en-tête"), "Authorization");
    const value = within(form).getByLabelText("Valeur");
    expect(value).toHaveAttribute("type", "password");
    await user.type(value, "Bearer secret");
    await user.click(within(form).getByRole("button", { name: "Enregistrer" }));
    await waitFor(() =>
      expect(sent[0]).toEqual({
        method: "POST",
        path: "/admin/mcp",
        body: {
          name: "test",
          transport: "auto",
          url: "http://localhost:9997",
          headers: { Authorization: "Bearer secret" },
          enabled: true,
        },
      }),
    );

    const card = await screen.findByRole("region", { name: "Serveur test" });
    expect(within(card).getByText("pas encore testé")).toBeInTheDocument();
    expect(card).not.toHaveTextContent("Bearer secret");
    await user.click(within(card).getByRole("button", { name: "Tester" }));
    expect(await within(card).findByRole("status")).toHaveTextContent(
      "Connecté : Streamable HTTP sur /mcp, 2 outils.",
    );
    expect(await within(card).findByText("détecté : Streamable HTTP sur /mcp")).toBeInTheDocument();
    expect(within(card).getByRole("button", { name: "Redétecter" })).toBeInTheDocument();
    await user.click(within(card).getByRole("switch", { name: "Outil echo activé" }));
    await waitFor(() =>
      expect(sent[1]).toEqual({ method: "PUT", path: "tools/echo", body: { enabled: false } }),
    );
  });

  it("a failed test lists what was tried; a local (stdio) server waits for step 59", async () => {
    const user = userEvent.setup();
    server.use(
      http.get("*/api/admin/mcp", () =>
        HttpResponse.json([
          mcpServer(),
          mcpServer({ id: 2, name: "fichiers", kind: "stdio", url: null, command: "npx", args: ["-y", "fs"], env_names: ["TOKEN"] }),
        ]),
      ),
      http.post("*/api/admin/mcp/1/test", () =>
        HttpResponse.json({
          ok: false,
          message: "Aucun serveur MCP trouvé. Essais : Streamable HTTP sur / : connexion impossible.",
          server: mcpServer({ errors: [{ at: NOW, message: "Aucun serveur MCP trouvé." }] }),
        }),
      ),
    );
    renderAppAt("/admin/mcp");
    const card = await screen.findByRole("region", { name: "Serveur test" });
    await user.click(within(card).getByRole("button", { name: "Tester" }));
    expect(await within(card).findByRole("status")).toHaveTextContent("Essais : Streamable HTTP sur /");
    const local = screen.getByRole("region", { name: "Serveur fichiers" });
    expect(within(local).getByText("Local (stdio) : disponible à l'étape 59")).toBeInTheDocument();
    expect(within(local).queryByRole("button", { name: "Tester" })).not.toBeInTheDocument();
    expect(within(local).getByText("npx -y fs")).toBeInTheDocument();
  });

  it("card: recent errors stand out, tools fold, their mode is read from « Outils »", async () => {
    const user = userEvent.setup();
    server.use(
      http.get("*/api/admin/mcp", () =>
        HttpResponse.json([
          mcpServer({
            detected_transport: "streamable_http",
            detected_path: "/mcp",
            tools_updated_at: "2026-11-21T09:00:00Z",
            tools: [...TOOLS, { name: "off", model_name: "mcp_test_off", description: "", enabled: false }],
            errors: [
              { at: "2026-11-21T09:30:00Z", message: "Délai dépassé." },
              { at: NOW, message: "Connexion refusée." },
            ],
          }),
        ]),
      ),
      http.get("*/api/admin/tools", () =>
        HttpResponse.json([
          { name: "mcp_test_add", description: "", category: "mcp", group: "MCP · test", label: "add", mode: "auto" },
          { name: "mcp_test_echo", description: "", category: "mcp", group: "MCP · test", label: "echo", mode: "confirm" },
        ]),
      ),
    );
    renderAppAt("/admin/mcp");
    const card = await screen.findByRole("region", { name: "Serveur test" });
    // An error newer than the last detection: the state says so.
    expect(within(card).getByText("erreur")).toBeInTheDocument();
    const errors = within(card).getByRole("group", { name: "Erreurs récentes" });
    expect(errors).toHaveTextContent("2 erreurs récentes");
    expect(errors).toHaveTextContent("Connexion refusée.");
    expect(errors).not.toHaveTextContent("Délai dépassé.");
    await user.click(within(errors).getByRole("button", { name: "tout voir" }));
    expect(errors).toHaveTextContent("Délai dépassé.");

    // Enabling here, the mode there (read-only, with a link).
    expect(await within(card).findByText("Mode : automatique")).toBeInTheDocument();
    expect(within(card).getByText("Mode : sur confirmation")).toBeInTheDocument();
    expect(within(card).getByRole("link", { name: "Outils" })).toHaveAttribute("href", "/admin/tools");
    const fold = within(card).getByRole("button", { name: /^Disponibles pour Llamatch/ });
    expect(fold).toHaveTextContent("· 2 / 3");
    await user.click(fold);
    expect(within(card).queryByRole("switch", { name: "Outil echo activé" })).not.toBeInTheDocument();

    // Edit and delete are in the « ⋯ » menu.
    await user.click(within(card).getByRole("button", { name: "Plus d'actions pour test" }));
    expect(await screen.findByRole("menuitem", { name: "Modifier" })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: "Supprimer" })).toBeInTheDocument();
  });

  it("imports a mcpServers configuration", async () => {
    const user = userEvent.setup();
    let posted: unknown = null;
    server.use(
      http.get("*/api/admin/mcp", () => HttpResponse.json([])),
      http.post("*/api/admin/mcp/import", async ({ request }) => {
        posted = await request.json();
        return HttpResponse.json({ created: ["distant", "fichiers"], skipped: [], stdio: ["fichiers"] });
      }),
    );
    renderAppAt("/admin/mcp");
    await user.click(await screen.findByRole("button", { name: "Importer" }));
    const form = screen.getByRole("form", { name: "Importer une configuration" });
    const config = '{"mcpServers": {"distant": {"url": "http://x/mcp"}}}';
    await user.click(within(form).getByRole("textbox"));
    await user.paste(config);
    await user.click(within(form).getByRole("button", { name: "Importer" }));
    await waitFor(() => expect(posted).toEqual({ config }));
    expect(await screen.findByText(/ajoutés : distant, fichiers/)).toBeInTheDocument();
  });
});

describe("« Outils MCP » switch in the composer (step 32c)", () => {
  function conversation(mcp_enabled: boolean) {
    server.use(
      http.get("*/api/conversations/7", () =>
        HttpResponse.json({
          id: "7",
          title: "MCP",
          created_at: NOW,
          updated_at: NOW,
          current_leaf_id: null,
          last_provider_id: 3,
          last_model: "fake-echo",
          mcp_enabled,
          messages: [],
        } satisfies Conversation),
      ),
    );
  }

  function capture() {
    const bodies: Record<string, unknown>[] = [];
    server.use(
      http.post("*/api/conversations/7/messages", async ({ request }) => {
        bodies.push((await request.json()) as Record<string, unknown>);
        return new HttpResponse(
          'event: user_message\ndata: {"id": 10, "parent_id": null}\n\nevent: assistant_start\ndata: {"id": 11, "parent_id": 10, "provider_id": 3, "model": "fake-echo"}\n\nevent: assistant_end\ndata: {"id": 11, "status": "complete", "metadata": {}}\n\n',
          { headers: { "Content-Type": "text/event-stream" } },
        );
      }),
    );
    return bodies;
  }

  it("hidden when no MCP server is set up; nothing extra is sent", async () => {
    const user = userEvent.setup();
    conversation(false);
    const bodies = capture();
    renderAppAt("/c/7");
    await screen.findByRole("button", { name: /^Modèle : / });
    // No MCP server: the « Outils » panel (always there since step 34, for the « Artefacts »
    // switch) has no « Outils MCP » switch.
    await user.click(await screen.findByRole("button", { name: "Outils" }));
    await screen.findByRole("switch", { name: "Artefacts" });
    expect(screen.queryByRole("switch", { name: "Outils MCP" })).not.toBeInTheDocument();
    await user.keyboard("{Escape}");
    await user.type(screen.getByRole("textbox", { name: "Message" }), "Bonjour{Enter}");
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).not.toHaveProperty("mcp_tools");
  });

  it("shows the conversation's choice and sends it with the message", async () => {
    const user = userEvent.setup();
    server.use(http.get("*/api/mcp/available", () => HttpResponse.json({ available: true })));
    conversation(true);
    const bodies = capture();
    renderAppAt("/c/7");
    await screen.findByRole("button", { name: /^Modèle : / });
    await screen.findByRole("button", { name: "Outils" });
    await user.type(screen.getByRole("textbox", { name: "Message" }), "Bonjour{Enter}");
    await waitFor(() => expect(bodies[0]).toMatchObject({ mcp_tools: true }));
    // The switch is in the « Outils » panel.
    await user.click(await screen.findByRole("button", { name: "Outils" }));
    const toggle = await screen.findByRole("switch", { name: "Outils MCP" });
    expect(toggle).toBeChecked();
    await user.click(toggle);
    expect(toggle).not.toBeChecked();
  });

  it("on by default in a new conversation; turning it off is sent", async () => {
    const user = userEvent.setup();
    server.use(http.get("*/api/mcp/available", () => HttpResponse.json({ available: true })));
    const bodies: Record<string, unknown>[] = [];
    server.use(
      http.post("*/api/conversations", () =>
        HttpResponse.json({ id: 7, title: "Bonjour", created_at: NOW, updated_at: NOW }, { status: 201 }),
      ),
      http.post("*/api/conversations/7/messages", async ({ request }) => {
        bodies.push((await request.json()) as Record<string, unknown>);
        return new HttpResponse("", { headers: { "Content-Type": "text/event-stream" } });
      }),
    );
    conversation(false);
    renderAppAt("/");
    await user.click(await screen.findByRole("button", { name: "Outils" }));
    const toggle = await screen.findByRole("switch", { name: "Outils MCP" });
    expect(toggle).toBeChecked();
    await user.click(toggle);
    expect(toggle).not.toBeChecked();
    await user.keyboard("{Escape}");
    await user.type(screen.getByRole("textbox", { name: "Message" }), "Bonjour{Enter}");
    await waitFor(() => expect(bodies[0]).toMatchObject({ content: "Bonjour", mcp_tools: false }));
  });
});

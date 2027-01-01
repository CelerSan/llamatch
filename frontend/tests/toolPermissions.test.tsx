/** Step 60: the tools a workspace and a persona allow, and what « Outils » then shows. */
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it } from "vitest";
import type { Persona, PersonaInput } from "../src/api/personas.ts";
import { isOffered } from "../src/api/tools.ts";
import type { Workspace, WorkspaceChanges } from "../src/api/workspaces.ts";
import { renderAppAt, PLUS } from "./render.tsx";
import { PERSONAL, server } from "./server.ts";

const tool = (name: string, group: string, category: string, mode = "confirm") => ({
  name: category === "mcp" ? `mcp_test_${name}` : name,
  description: `Description de ${name}`,
  category,
  group,
  label: name,
  mode,
});
const TOOLS = [
  tool("calculator", "Démonstration", "demo"),
  tool("search", "MCP · test", "mcp"),
  tool("fetch", "MCP · test", "mcp", "auto"),
];
const PROF: Persona = {
  id: "ProfDeMaths1",
  name: "Prof",
  avatar_url: null,
  provider_id: 2,
  provider_name: "Local",
  model: "Qwen3.6-35B-A3B",
  system_prompt: null,
  temperature: null,
  top_p: null,
  max_tokens: null,
  workspace_id: null,
  allowed_tools: null,
  tool_modes: {},
  available: true,
  created_at: PERSONAL.created_at,
  updated_at: PERSONAL.created_at,
};

let workspace: Workspace;
let patches: WorkspaceChanges[];

beforeEach(() => {
  workspace = PERSONAL;
  patches = [];
  server.use(
    http.get("*/api/tools", () => HttpResponse.json(TOOLS)),
    http.get("*/api/workspaces", () => HttpResponse.json([workspace])),
    http.patch("*/api/workspaces/:id", async ({ request }) => {
      const changes = (await request.json()) as WorkspaceChanges;
      patches.push(changes);
      workspace = { ...workspace, ...changes } as Workspace;
      return HttpResponse.json(workspace);
    }),
  );
});

describe("isOffered", () => {
  it("needs the workspace and the persona to allow the tool", () => {
    const all = { allowed_tools: null, tool_modes: {} };
    const only = { allowed_tools: ["a"], tool_modes: {} };
    expect(isOffered("a", [undefined, null, all, only])).toBe(true);
    expect(isOffered("b", [all, only])).toBe(false);
    expect(isOffered("a", [{ allowed_tools: [], tool_modes: {} }, only])).toBe(false);
    expect(isOffered("a", [{ allowed_tools: null, tool_modes: { a: "forbidden" } }])).toBe(false);
  });
});

describe("in the settings of a workspace", () => {
  it("only the checked tools are allowed; saved at once", async () => {
    const user = userEvent.setup();
    renderAppAt(`/w/${PERSONAL.id}/settings`);
    const region = await screen.findByRole("region", { name: "Autorisation des outils" });
    const choice = within(region).getByLabelText("Outils proposés");
    expect(await within(region).findAllByRole("combobox", { name: /^Autorisation de/ })).toHaveLength(3);
    expect(within(region).queryByRole("checkbox")).not.toBeInTheDocument();

    await user.selectOptions(choice, "Seulement ceux que je coche");
    expect(await within(region).findByText(/Aucun outil coché/)).toBeInTheDocument();
    const search = within(region).getByRole("checkbox", { name: "search" });
    await waitFor(() => expect(search).toBeEnabled());
    // How a tool runs only matters once it is offered.
    expect(within(region).queryByLabelText("Autorisation de search")).not.toBeInTheDocument();
    await user.click(search);
    expect(await within(region).findByLabelText("Autorisation de search")).toBeInTheDocument();
    await waitFor(() => expect(search).toBeEnabled());
    await user.click(within(region).getByRole("button", { name: "Tout cocher : MCP · test" }));
    await waitFor(() => expect(patches).toHaveLength(3));
    await waitFor(() => expect(choice).toBeEnabled());
    await user.selectOptions(choice, "Tous les outils");
    await waitFor(() =>
      expect(patches).toEqual([
        { allowed_tools: [] },
        { allowed_tools: ["mcp_test_search"] },
        { allowed_tools: ["mcp_test_fetch", "mcp_test_search"] },
        { allowed_tools: null },
      ]),
    );
  });
});

describe("in a persona", () => {
  it("keeps its tools and its own modes", async () => {
    const sent: PersonaInput[] = [];
    server.use(
      http.get("*/api/personas", () =>
        HttpResponse.json([{ ...PROF, tool_modes: { calculator: "confirm" } }]),
      ),
      http.put("*/api/personas/:id", async ({ request }) => {
        sent.push((await request.json()) as PersonaInput);
        return HttpResponse.json(PROF);
      }),
    );
    const user = userEvent.setup();
    renderAppAt("/settings/personas");
    await user.click(await screen.findByRole("button", { name: "Modifier « Prof »" }));
    const dialog = await screen.findByRole("dialog");
    await user.selectOptions(
      within(dialog).getByLabelText("Outils proposés"),
      "Seulement ceux que je coche",
    );
    await user.click(await within(dialog).findByRole("checkbox", { name: "search" }));
    const mode = within(dialog).getByLabelText("Autorisation de search");
    expect(mode).toHaveDisplayValue("Comme dans le workspace");
    await user.selectOptions(mode, "Automatique");
    await user.click(within(dialog).getByRole("checkbox", { name: "calculator" }));
    const calculator = within(dialog).getByLabelText("Autorisation de calculator");
    expect(calculator).toHaveDisplayValue("Sur confirmation");
    await user.selectOptions(calculator, "Comme dans le workspace");
    await waitFor(() => expect(within(dialog).getByRole("button", { name: "Enregistrer" })).toBeEnabled());
    await user.click(within(dialog).getByRole("button", { name: "Enregistrer" }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({
      allowed_tools: ["calculator", "mcp_test_search"],
      tool_modes: { mcp_test_search: "auto" },
    });
  });
});

describe("the « Outils » panel", () => {
  it("shows only what the workspace and the persona allow", async () => {
    workspace = {
      ...PERSONAL,
      allowed_tools: ["calculator", "mcp_test_search"],
      default_persona_id: PROF.id,
    };
    server.use(
      http.get("*/api/personas", () =>
        HttpResponse.json([{ ...PROF, tool_modes: { calculator: "forbidden" } }]),
      ),
      http.get("*/api/model-settings", () =>
        HttpResponse.json({
          defaults: { temperature: null, system_prompt: null, tools_enabled: true, excluded_tools: null },
          mine: { temperature: null, system_prompt: null, excluded_tools: null },
        }),
      ),
    );
    const user = userEvent.setup();
    renderAppAt(`/w/${PERSONAL.id}`);
    await screen.findByRole("button", { name: /^Persona : Prof/ });
    await user.click(screen.getByRole("button", { name: PLUS }));
    const list = await screen.findByRole("list", { name: /outils/i });
    expect(within(list).getAllByRole("switch")).toHaveLength(1);
    await user.click(within(list).getByRole("button", { name: /MCP · test/ }));
    expect(within(list).getAllByRole("checkbox")).toHaveLength(1);
    expect(within(list).getByRole("checkbox", { name: /search/ })).toBeInTheDocument();
  });
});

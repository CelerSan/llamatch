import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MOBILE } from "../src/layout/useMediaQuery.ts";
import type { AdminUser, Role } from "../src/api/admin.ts";
import { renderAppAt, USER_MENU } from "./render.tsx";
import { ALICE, server } from "./server.ts";

const NOW = "2026-11-19T10:00:00Z";

function adminUser(
  overrides: Partial<AdminUser> & Pick<AdminUser, "id" | "username" | "display_name" | "role">,
): AdminUser {
  return {
    email: null,
    is_active: true,
    must_change_password: false,
    created_at: NOW,
    last_login_at: null,
    ...overrides,
  };
}

/** A small in-memory admin backend. */
function adminBackend() {
  const users = [
    adminUser({ id: "1", username: "admin", display_name: "Camille", role: "admin" }),
    adminUser({ id: "2", username: "bob", display_name: "Bob", role: "pending" }),
  ];
  const calls: string[] = [];
  server.use(
    http.get("*/api/admin/users", ({ request }) => {
      const q = new URL(request.url).searchParams.get("q")?.toLowerCase() ?? "";
      return HttpResponse.json(users.filter((u) => String(u.username).includes(q)));
    }),
    http.post("*/api/admin/users", async ({ request }) => {
      const body = (await request.json()) as { username: string; display_name: string; role: Role };
      const user = adminUser({ id: String(users.length + 1), ...body, must_change_password: true });
      users.push(user);
      calls.push(`create ${body.username}`);
      return HttpResponse.json(
        { user, temporary_password: "kq7m-x2pd-9fvh" },
        { status: 201 },
      );
    }),
    http.patch("*/api/admin/users/:id", async ({ params, request }) => {
      const body = (await request.json()) as Partial<AdminUser>;
      const user = users.find((u) => u.id === params.id)!;
      if (user.username === "admin" && body.role === "user") {
        return HttpResponse.json(
          { detail: "Impossible : c'est le dernier administrateur actif." },
          { status: 409 },
        );
      }
      Object.assign(user, body);
      calls.push(`patch ${user.username} ${JSON.stringify(body)}`);
      return HttpResponse.json(user);
    }),
    http.delete("*/api/admin/users/:id", ({ params }) => {
      const index = users.findIndex((u) => u.id === params.id);
      calls.push(`delete ${users[index].username}`);
      users.splice(index, 1);
      return new HttpResponse(null, { status: 204 });
    }),
    http.post("*/api/admin/users/:id/reset-password", () =>
      HttpResponse.json({ temporary_password: "abcd-efgh-jkmn" }),
    ),
  );
  return calls;
}

describe("administration access", () => {
  it("shows Administration in the account menu to admins", async () => {
    renderAppAt("/");
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: USER_MENU }));
    expect(await screen.findByRole("menuitem", { name: "Administration" })).toHaveAttribute("href", "/admin");
  });

  it("hides the link and refuses /admin to a simple user", async () => {
    server.use(http.get("*/api/auth/me", () => HttpResponse.json(ALICE)));
    renderAppAt("/admin/users");
    expect(
      await screen.findByRole("heading", { name: "Accès réservé aux administrateurs" }),
    ).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole("button", { name: USER_MENU }));
    expect(await screen.findByRole("menuitem", { name: "Paramètres" })).toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: "Administration" })).not.toBeInTheDocument();
  });
});

describe("users page", () => {
  it("creates an account and shows its temporary password once", async () => {
    const calls = adminBackend();
    renderAppAt("/admin/users");
    const form = await screen.findByRole("form", { name: "Créer un compte" });
    fireEvent.change(within(form).getByLabelText("Identifiant"), { target: { value: "alice" } });
    fireEvent.change(within(form).getByLabelText("Nom affiché"), { target: { value: "Alice" } });
    fireEvent.click(within(form).getByRole("button", { name: "Créer le compte" }));

    expect(await screen.findByTestId("temporary-password")).toHaveTextContent("kq7m-x2pd-9fvh");
    expect(await screen.findByTestId("user-alice")).toBeInTheDocument();
    expect(calls).toContain("create alice");
    fireEvent.click(screen.getByRole("button", { name: "J'ai noté le mot de passe" }));
    expect(screen.queryByTestId("temporary-password")).not.toBeInTheDocument();
  });

  it("approves a pending account", async () => {
    const calls = adminBackend();
    renderAppAt("/admin/users");
    const row = await screen.findByTestId("user-bob");
    fireEvent.click(within(row).getByRole("button", { name: "Valider" }));
    await waitFor(() => expect(calls).toContain('patch bob {"role":"user"}'));
  });

  it("shows the last-administrator guard message", async () => {
    adminBackend();
    renderAppAt("/admin/users");
    const row = await screen.findByTestId("user-admin");
    fireEvent.change(within(row).getByLabelText("Rôle de admin"), { target: { value: "user" } });
    fireEvent.click(await screen.findByRole("button", { name: "Retirer les droits" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("dernier administrateur");
  });

  it("asks for confirmation before deleting, and never offers to delete oneself", async () => {
    const calls = adminBackend();
    renderAppAt("/admin/users");
    const me = await screen.findByTestId("user-admin");
    expect(within(me).queryByRole("button", { name: "Supprimer" })).not.toBeInTheDocument();

    const bob = screen.getByTestId("user-bob");
    fireEvent.click(within(bob).getByRole("button", { name: "Supprimer" }));
    expect(calls).not.toContain("delete bob");
    const question = await screen.findByRole("dialog", { name: "Supprimer le compte de bob ?" });
    fireEvent.click(within(question).getByRole("button", { name: "Oui, supprimer" }));
    await waitFor(() => expect(calls).toContain("delete bob"));
    await waitFor(() => expect(screen.queryByTestId("user-bob")).not.toBeInTheDocument());
  });

  it("resets a password and shows the temporary one", async () => {
    adminBackend();
    renderAppAt("/admin/users");
    const bob = await screen.findByTestId("user-bob");
    fireEvent.click(within(bob).getByRole("button", { name: "Réinitialiser le mot de passe" }));
    const question = await screen.findByRole("dialog", { name: "Réinitialiser le mot de passe de bob ?" });
    expect(screen.queryByTestId("temporary-password")).not.toBeInTheDocument();
    fireEvent.click(within(question).getByRole("button", { name: "Réinitialiser" }));
    expect(await screen.findByTestId("temporary-password")).toHaveTextContent("abcd-efgh-jkmn");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("says what a sensitive change does, and does nothing without a yes (U14)", async () => {
    const calls = adminBackend();
    renderAppAt("/admin/users");
    const bob = await screen.findByTestId("user-bob");
    const role = within(bob).getByLabelText("Rôle de bob");
    const before = (role as HTMLSelectElement).value;

    // An administrator: asked; « Annuler » keeps the role shown.
    fireEvent.change(role, { target: { value: "admin" } });
    let question = await screen.findByRole("dialog", { name: "Donner les droits d'administrateur à bob ?" });
    expect(question).toHaveTextContent("les clés API");
    fireEvent.click(within(question).getByRole("button", { name: "Annuler" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(role).toHaveValue(before);
    expect(calls.filter((c) => c.startsWith("patch"))).toEqual([]);

    fireEvent.change(role, { target: { value: "admin" } });
    fireEvent.click(await screen.findByRole("button", { name: "Nommer administrateur" }));
    await waitFor(() => expect(calls).toContain('patch bob {"role":"admin"}'));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());

    // Cutting an account off: asked too.
    fireEvent.click(within(screen.getByTestId("user-bob")).getByRole("button", { name: "Désactiver" }));
    question = await screen.findByRole("dialog", { name: "Désactiver le compte de bob ?" });
    expect(calls).not.toContain('patch bob {"is_active":false}');
    fireEvent.click(within(question).getByRole("button", { name: "Désactiver" }));
    await waitFor(() => expect(calls).toContain('patch bob {"is_active":false}'));
  });
});

describe("users page on a phone (U33)", () => {
  afterEach(() => vi.restoreAllMocks());

  it("shows one card per account, its actions in a menu", async () => {
    vi.spyOn(window, "matchMedia").mockImplementation(
      (query: string) =>
        ({ matches: query === MOBILE, media: query, addEventListener: () => {}, removeEventListener: () => {} }) as unknown as MediaQueryList,
    );
    const scrolled = vi.spyOn(Element.prototype, "scrollIntoView");
    const calls = adminBackend();
    const user = userEvent.setup();
    renderAppAt("/admin/users");
    const list = await screen.findByRole("list", { name: "Comptes" });
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    const [me, bob] = within(list).getAllByRole("listitem");
    expect(bob).toHaveTextContent("Bob@bob");

    // Oneself cannot be deleted.
    await user.click(within(me).getByRole("button", { name: "Actions pour admin" }));
    const entries = () => screen.getAllByRole("menuitem").map((entry) => entry.textContent);
    expect(entries()).toEqual(["Désactiver", "Réinitialiser le mot de passe"]);
    await user.keyboard("{Escape}");

    await user.click(within(bob).getByRole("button", { name: "Actions pour bob" }));
    expect(entries()).toEqual(["Désactiver", "Réinitialiser le mot de passe", "Supprimer"]);
    await user.click(screen.getByRole("menuitem", { name: "Réinitialiser le mot de passe" }));
    scrolled.mockClear();
    await user.click(await screen.findByRole("button", { name: "Réinitialiser" }));
    // Shown once, at the top of the page: brought into view.
    expect(await screen.findByTestId("temporary-password")).toBeInTheDocument();
    expect(scrolled).toHaveBeenCalled();

    // What a waiting account needs stays in sight.
    await user.click(within(screen.getByTestId("user-bob")).getByRole("button", { name: "Valider" }));
    await waitFor(() => expect(calls).toContain('patch bob {"role":"user"}'));
  });
});

describe("registration settings", () => {
  it("changes the registration mode", async () => {
    let saved: { registration_mode: string } | null = null;
    server.use(
      http.get("*/api/admin/settings", () => HttpResponse.json({ registration_mode: "closed" })),
      http.patch("*/api/admin/settings", async ({ request }) => {
        saved = (await request.json()) as { registration_mode: string };
        return HttpResponse.json(saved);
      }),
    );
    renderAppAt("/admin/settings");
    fireEvent.click(await screen.findByRole("radio", { name: /Sur validation/ }));
    expect(await screen.findByText("Réglage enregistré.")).toBeInTheDocument();
    expect(saved).toEqual({ registration_mode: "approval" });
  });
});

describe("self-registration and restricted accounts", () => {
  it("offers 'Créer un compte' only when registration is not closed", async () => {
    server.use(
      http.get("*/api/auth/me", () => HttpResponse.json({ detail: "x" }, { status: 401 })),
    );
    const { unmount } = renderAppAt("/login");
    await screen.findByRole("heading", { name: "Connexion à Llamatch" });
    expect(screen.queryByRole("link", { name: "Créer un compte" })).not.toBeInTheDocument();
    unmount();

    server.use(http.get("*/api/auth/registration", () => HttpResponse.json({ mode: "approval" })));
    renderAppAt("/login");
    expect(await screen.findByRole("link", { name: "Créer un compte" })).toBeInTheDocument();
  });

  it("shows no form when registration is closed (U34)", async () => {
    server.use(
      http.get("*/api/auth/me", () => HttpResponse.json({ detail: "x" }, { status: 401 })),
      http.get("*/api/auth/registration", () => HttpResponse.json({ mode: "closed" })),
    );
    const { unmount } = renderAppAt("/register");
    expect(await screen.findByRole("heading", { name: "Les inscriptions sont fermées" })).toBeInTheDocument();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "J'ai déjà un compte" })).toHaveAttribute("href", "/login");
    unmount();

    // Unknown: the form, and the server decides.
    server.use(http.get("*/api/auth/registration", () => HttpResponse.json({ detail: "x" }, { status: 500 })));
    renderAppAt("/register");
    expect(await screen.findByLabelText("Identifiant")).toBeInTheDocument();
  });

  it("registers, waits for approval, then reaches the home page", async () => {
    let me: Record<string, unknown> | null = null;
    server.use(
      http.get("*/api/auth/registration", () => HttpResponse.json({ mode: "approval" })),
      http.get("*/api/auth/me", () =>
        me ? HttpResponse.json(me) : HttpResponse.json({ detail: "x" }, { status: 401 }),
      ),
      http.post("*/api/auth/register", async ({ request }) => {
        const body = (await request.json()) as Record<string, string>;
        me = { ...ALICE, username: body.username, display_name: body.display_name, role: "pending" };
        return HttpResponse.json(me, { status: 201 });
      }),
    );
    renderAppAt("/register");
    await screen.findByRole("heading", { name: "Créer un compte" });
    fireEvent.change(screen.getByLabelText("Identifiant"), { target: { value: "bob" } });
    fireEvent.change(screen.getByLabelText("Nom affiché"), { target: { value: "Bob" } });
    fireEvent.change(screen.getByLabelText("Mot de passe"), { target: { value: "bob-password-1" } });
    fireEvent.change(screen.getByLabelText("Confirmation du mot de passe"), {
      target: { value: "bob-password-1" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Créer mon compte" }));

    expect(await screen.findByRole("heading", { name: "En attente de validation" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Vérifier à nouveau" }));
    expect(await screen.findByText("Ton compte n'est pas encore validé.")).toBeInTheDocument();

    me = { ...me!, role: "user" }; // an administrator approved the account
    fireEvent.click(screen.getByRole("button", { name: "Vérifier à nouveau" }));
    expect(await screen.findByTestId("splash")).toBeInTheDocument();
  });

  it("forces a password change after an admin reset", async () => {
    let me = { ...ALICE, must_change_password: true };
    let sent: unknown = null;
    server.use(
      http.get("*/api/auth/me", () => HttpResponse.json(me)),
      http.post("*/api/auth/me/password", async ({ request }) => {
        sent = await request.json();
        me = { ...me, must_change_password: false };
        return new HttpResponse(null, { status: 204 });
      }),
    );
    renderAppAt("/account");
    await screen.findByRole("heading", { name: "Choisis ton mot de passe" });
    fireEvent.change(screen.getByLabelText("Mot de passe temporaire"), {
      target: { value: "kq7m-x2pd-9fvh" },
    });
    fireEvent.change(screen.getByLabelText("Nouveau mot de passe"), {
      target: { value: "alice-password-1" },
    });
    fireEvent.change(screen.getByLabelText("Confirmation du nouveau mot de passe"), {
      target: { value: "alice-password-1" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Enregistrer et continuer" }));

    expect(await screen.findByRole("heading", { name: "Mon compte" })).toBeInTheDocument();
    expect(sent).toEqual({ current_password: "kq7m-x2pd-9fvh", new_password: "alice-password-1" });
  });
});

describe("audit page", () => {
  it("a journal that cannot be read is not shown as empty; « Réessayer » reads it again (U36)", async () => {
    let broken = true;
    server.use(
      http.get("*/api/admin/audit", () =>
        broken ? HttpResponse.json({ detail: "Base occupée." }, { status: 500 }) : HttpResponse.json([]),
      ),
    );
    renderAppAt("/admin/audit");
    expect(await screen.findByRole("alert")).toHaveTextContent("Le journal n'a pas pu être lu. Base occupée.");
    expect(screen.queryByText("Aucune action enregistrée.")).not.toBeInTheDocument();
    broken = false;
    fireEvent.click(screen.getByRole("button", { name: "Réessayer" }));
    expect(await screen.findByText("Aucune action enregistrée.")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("describes account and provider actions", async () => {
    server.use(
      http.get("*/api/admin/audit", () =>
        HttpResponse.json([
          {
            id: 2,
            created_at: NOW,
            actor_username: "admin",
            action: "provider.created",
            target_username: null,
            details: { provider: "Qwen 35B" },
          },
          {
            id: 1,
            created_at: NOW,
            actor_username: "admin",
            action: "user.created",
            target_username: "alice",
            details: { role: "user" },
          },
        ]),
      ),
    );
    renderAppAt("/admin/audit");
    expect(await screen.findByText("admin a ajouté le fournisseur Qwen 35B")).toBeInTheDocument();
    expect(screen.getByText("admin a créé le compte alice")).toBeInTheDocument();
  });
});

import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Copy } from "lucide-react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import Logo from "../src/components/Logo.tsx";
import Avatar from "../src/components/ui/Avatar.tsx";
import { initials } from "../src/components/ui/avatarInitials.ts";
import Badge from "../src/components/ui/Badge.tsx";
import Button from "../src/components/ui/Button.tsx";
import Collapsible from "../src/components/ui/Collapsible.tsx";
import Dialog from "../src/components/ui/Dialog.tsx";
import DropdownMenu from "../src/components/ui/DropdownMenu.tsx";
import IconButton from "../src/components/ui/IconButton.tsx";
import Select from "../src/components/ui/Select.tsx";
import Switch from "../src/components/ui/Switch.tsx";
import TextArea from "../src/components/ui/TextArea.tsx";
import TextField from "../src/components/ui/TextField.tsx";
import { useToast } from "../src/components/ui/toastContext.ts";
import ToastProvider from "../src/components/ui/ToastProvider.tsx";
import Tooltip from "../src/components/ui/Tooltip.tsx";

describe("Button", () => {
  it("is reached with Tab and activated with Enter and Space", async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    render(<Button onClick={onClick}>Envoyer</Button>);
    await user.tab();
    expect(screen.getByRole("button", { name: "Envoyer" })).toHaveFocus();
    await user.keyboard("{Enter}");
    await user.keyboard(" ");
    expect(onClick).toHaveBeenCalledTimes(2);
  });

  it("does nothing when disabled or loading, and is skipped by Tab", async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    render(
      <>
        <Button disabled onClick={onClick}>
          Désactivé
        </Button>
        <Button loading onClick={onClick}>
          Envoi
        </Button>
      </>,
    );
    expect(screen.getByRole("button", { name: "Désactivé" })).toBeDisabled();
    const loading = screen.getByRole("button", { name: "Envoi" });
    expect(loading).toBeDisabled();
    expect(loading).toHaveAttribute("aria-busy", "true");
    await user.tab();
    expect(document.body).toHaveFocus();
    await user.click(loading);
    expect(onClick).not.toHaveBeenCalled();
  });

  it("is a plain button by default (never submits a form by accident)", () => {
    render(<Button>Ok</Button>);
    expect(screen.getByRole("button")).toHaveAttribute("type", "button");
  });
});

describe("IconButton and Tooltip", () => {
  it("has an accessible name and shows its tooltip on keyboard focus; Escape hides it", async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    render(<IconButton label="Copier" icon={<Copy aria-hidden />} onClick={onClick} />);
    await user.tab();
    const button = screen.getByRole("button", { name: "Copier" });
    expect(button).toHaveFocus();
    expect(await screen.findByRole("tooltip")).toHaveTextContent("Copier");
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("tooltip")).not.toBeInTheDocument());
    await user.keyboard("{Enter}");
    expect(onClick).toHaveBeenCalledOnce();
  });

  it("no tooltip stays when a window closed by a tap gives the focus back", async () => {
    const user = userEvent.setup();
    render(
      <Dialog title="Fenêtre" trigger={<IconButton label="Ouvrir" icon={<Copy aria-hidden />} />}>
        <button type="button">Dedans</button>
      </Dialog>,
    );
    const tap = (target: Element) => user.pointer({ keys: "[TouchA]", target });
    await tap(screen.getByRole("button", { name: "Ouvrir" }));
    await tap(await screen.findByRole("button", { name: "Fermer" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    await waitFor(() => expect(screen.getByRole("button", { name: "Ouvrir" })).toHaveFocus());
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
    // With the keyboard, it is still shown.
    await user.tab();
    await user.tab({ shift: true });
    expect(await screen.findByRole("tooltip")).toHaveTextContent("Ouvrir");
  });

  it("can be disabled", () => {
    render(<IconButton label="Supprimer" icon={<Copy aria-hidden />} disabled />);
    expect(screen.getByRole("button", { name: "Supprimer" })).toBeDisabled();
  });

  it("Tooltip describes any focusable element", async () => {
    const user = userEvent.setup();
    render(
      <Tooltip content="Aide">
        <button type="button">?</button>
      </Tooltip>,
    );
    await user.tab();
    expect(await screen.findByRole("tooltip")).toHaveTextContent("Aide");
  });
});

describe("text fields", () => {
  it("TextField: label, hint, error and typing", async () => {
    const user = userEvent.setup();
    render(
      <>
        <TextField label="Nom" hint="Visible par tous" />
        <TextField label="Adresse" error="Adresse invalide." />
      </>,
    );
    const name = screen.getByLabelText("Nom");
    expect(name).toHaveAccessibleDescription("Visible par tous");
    await user.tab();
    expect(name).toHaveFocus();
    await user.keyboard("Ada");
    expect(name).toHaveValue("Ada");
    const address = screen.getByLabelText("Adresse");
    expect(address).toHaveAttribute("aria-invalid", "true");
    expect(address).toHaveAccessibleDescription("Adresse invalide.");
  });

  it("TextArea accepts several lines and can be disabled", async () => {
    const user = userEvent.setup();
    render(
      <>
        <TextArea label="Message" />
        <TextArea label="Bloqué" disabled />
      </>,
    );
    await user.type(screen.getByLabelText("Message"), "ligne 1{Enter}ligne 2");
    expect(screen.getByLabelText("Message")).toHaveValue("ligne 1\nligne 2");
    expect(screen.getByLabelText("Bloqué")).toBeDisabled();
  });

  it("Select is chosen with the keyboard and can be disabled", async () => {
    const user = userEvent.setup();
    render(
      <>
        <Select label="Modèle" defaultValue="a">
          <option value="a">Alpha</option>
          <option value="b">Bêta</option>
        </Select>
        <Select label="Figé" disabled>
          <option>x</option>
        </Select>
      </>,
    );
    const select = screen.getByLabelText("Modèle");
    await user.tab();
    expect(select).toHaveFocus();
    await user.selectOptions(select, "b");
    expect(select).toHaveValue("b");
    expect(screen.getByLabelText("Figé")).toBeDisabled();
  });
});

describe("Switch", () => {
  it("toggles with Space and Enter, and is labelled", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Switch label="Réflexions" onCheckedChange={onChange} />);
    const toggle = screen.getByRole("switch", { name: "Réflexions" });
    expect(toggle).not.toBeChecked();
    await user.tab();
    await user.keyboard(" ");
    expect(toggle).toBeChecked();
    await user.keyboard("{Enter}");
    expect(toggle).not.toBeChecked();
    expect(onChange).toHaveBeenCalledTimes(2);
  });

  it("cannot be toggled when disabled", async () => {
    const user = userEvent.setup();
    render(<Switch label="Bloqué" disabled />);
    const toggle = screen.getByRole("switch", { name: "Bloqué" });
    expect(toggle).toBeDisabled();
    await user.click(toggle);
    expect(toggle).not.toBeChecked();
  });
});

describe("DropdownMenu", () => {
  function Menu({ onRename = vi.fn(), onDelete = vi.fn() }) {
    return (
      <DropdownMenu
        label="Actions"
        trigger={<Button>Actions</Button>}
        items={[
          { label: "Renommer", onSelect: onRename },
          "separator",
          { label: "Archiver", onSelect: vi.fn(), disabled: true },
          { label: "Supprimer", onSelect: onDelete, danger: true },
        ]}
      />
    );
  }

  it("opens with Enter, moves with the arrows, selects with Enter", async () => {
    const user = userEvent.setup();
    const onDelete = vi.fn();
    render(<Menu onDelete={onDelete} />);
    await user.tab();
    await user.keyboard("{Enter}");
    const menu = await screen.findByRole("menu");
    expect(screen.getByRole("menuitem", { name: "Renommer" })).toHaveFocus();
    expect(screen.getByRole("menuitem", { name: "Archiver" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    await user.keyboard("{ArrowDown}"); // the disabled item is skipped
    expect(screen.getByRole("menuitem", { name: "Supprimer" })).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(onDelete).toHaveBeenCalledOnce();
    expect(menu).not.toBeInTheDocument();
  });

  it("closes with Escape and gives the focus back to its button", async () => {
    const user = userEvent.setup();
    const onRename = vi.fn();
    render(<Menu onRename={onRename} />);
    await user.tab();
    await user.keyboard("{Enter}");
    await screen.findByRole("menu");
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("menu")).not.toBeInTheDocument());
    expect(screen.getByRole("button", { name: "Actions" })).toHaveFocus();
    expect(onRename).not.toHaveBeenCalled();
  });
});

describe("Dialog", () => {
  function Confirm({ onConfirm }: { onConfirm: () => void }) {
    const [open, setOpen] = useState(false);
    return (
      <Dialog
        title="Supprimer ?"
        description="Action définitive."
        open={open}
        onOpenChange={setOpen}
        trigger={<Button>Ouvrir</Button>}
        footer={
          <Button
            onClick={() => {
              onConfirm();
              setOpen(false);
            }}
          >
            Confirmer
          </Button>
        }
      />
    );
  }

  it("opens with Enter, keeps the focus inside, closes with Escape", async () => {
    const user = userEvent.setup();
    render(<Confirm onConfirm={vi.fn()} />);
    await user.tab();
    await user.keyboard("{Enter}");
    const dialog = await screen.findByRole("dialog", { name: "Supprimer ?" });
    expect(dialog).toHaveAccessibleDescription("Action définitive.");
    expect(dialog).toContainElement(document.activeElement as HTMLElement);
    for (let i = 0; i < 4; i++) {
      await user.tab();
      expect(dialog).toContainElement(document.activeElement as HTMLElement);
    }
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(screen.getByRole("button", { name: "Ouvrir" })).toHaveFocus();
  });

  it("runs the footer action and can be closed with its close button", async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn();
    render(<Confirm onConfirm={onConfirm} />);
    await user.click(screen.getByRole("button", { name: "Ouvrir" }));
    await user.click(await screen.findByRole("button", { name: "Confirmer" }));
    expect(onConfirm).toHaveBeenCalledOnce();
    await user.click(screen.getByRole("button", { name: "Ouvrir" }));
    await user.click(await screen.findByRole("button", { name: "Fermer" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });
});

describe("Notifications", () => {
  function Notifier() {
    const notify = useToast();
    return (
      <Button onClick={() => notify({ title: "Enregistré", description: "C'est fait.", tone: "success" })}>
        Notifier
      </Button>
    );
  }

  it("shows a notification that can be closed with its button", async () => {
    const user = userEvent.setup();
    render(
      <ToastProvider>
        <Notifier />
      </ToastProvider>,
    );
    await user.click(screen.getByRole("button", { name: "Notifier" }));
    expect(await screen.findByText("Enregistré")).toBeInTheDocument();
    expect(screen.getByText("C'est fait.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Fermer la notification" }));
    await waitFor(() => expect(screen.queryByText("Enregistré")).not.toBeInTheDocument());
  });

  it("closes with Escape once focused (F8)", async () => {
    const user = userEvent.setup();
    render(
      <ToastProvider>
        <Notifier />
      </ToastProvider>,
    );
    await user.click(screen.getByRole("button", { name: "Notifier" }));
    await screen.findByText("Enregistré");
    await user.keyboard("{F8}");
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByText("Enregistré")).not.toBeInTheDocument());
  });

  it("useToast outside the provider is a programming error", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(() => render(<Notifier />)).toThrow(/ToastProvider/);
  });
});

describe("Collapsible", () => {
  it("opens and closes with Enter, and can be disabled", async () => {
    const user = userEvent.setup();
    render(
      <>
        <Collapsible title="Réflexion">Je réfléchis.</Collapsible>
        <Collapsible title="Bloqué" disabled>
          Caché
        </Collapsible>
      </>,
    );
    const trigger = screen.getByRole("button", { name: "Réflexion" });
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("Je réfléchis.")).not.toBeInTheDocument();
    await user.tab();
    await user.keyboard("{Enter}");
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("Je réfléchis.")).toBeVisible();
    await user.keyboard("{Enter}");
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByRole("button", { name: "Bloqué" })).toBeDisabled();
  });
});

describe("small components", () => {
  it("Badge shows its text", () => {
    render(<Badge tone="success">Connecté</Badge>);
    expect(screen.getByText("Connecté")).toBeInTheDocument();
  });

  it("Avatar shows initials when there is no picture", () => {
    render(<Avatar name="Ada Lovelace" />);
    expect(screen.getByRole("img", { name: "Ada Lovelace" })).toHaveTextContent("AL");
    expect(initials("admin")).toBe("AD");
    expect(initials("  ")).toBe("?");
  });

  it("Logo: named image alone, decorative next to the name", () => {
    const { rerender } = render(<Logo withName={false} />);
    expect(screen.getByRole("img", { name: "Llamatch" })).toBeInTheDocument();
    rerender(<Logo />);
    expect(screen.queryByRole("img")).not.toBeInTheDocument();
    expect(screen.getByText("Llamatch")).toBeInTheDocument();
  });
});

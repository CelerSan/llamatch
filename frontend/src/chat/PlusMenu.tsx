import { Globe, Paperclip, Plus, SquareSlash } from "lucide-react";
import { type ReactNode, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { AvailableModel } from "../api/chat.ts";
import type { ToolRules } from "../api/tools.ts";
import { cn } from "../components/ui/cn.ts";
import IconButton from "../components/ui/IconButton.tsx";
import Switch from "../components/ui/Switch.tsx";
import { useToast } from "../components/ui/toastContext.ts";
import AddPageForm from "../documents/AddPageForm.tsx";
import ComposerPanel from "./ComposerPanel.tsx";
import type { ConversationSwitch, Switches } from "./switches.ts";
import ToolGroupRow from "./ToolGroupRow.tsx";
import { useModelTools } from "./useModelTools.ts";

/** What the message input lets its menu do. */
export type ComposerActions = {
  disabled: boolean;
  /** Undefined: no more file can be added. */
  onAttach?: () => void;
  /** Opens the list of commands, as "/" does. Undefined: the user has none. */
  onCommand?: () => void;
};

type PlusMenuProps = ComposerActions & {
  model: AvailableModel | null;
  /** Of the workspace, and of the persona that answers (step 60). */
  rules: (ToolRules | null | undefined)[];
  /** Where a web page is added (its documents). */
  workspaceId?: string;
  switches: Switches;
  /** The values « Rétablir » puts back (the workspace's). */
  defaults: Switches;
  onSwitch: (name: ConversationSwitch, on: boolean) => void;
  mcpAvailable: boolean;
  /** The workspace has documents (step 48). */
  documentsAvailable: boolean;
};

function Entry({ icon, label, note, disabled, onClick }: {
  icon: ReactNode;
  label: string;
  /** Why it cannot be used. */
  note?: string;
  disabled?: boolean;
  onClick?: () => void;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={cn(
        "flex min-h-10 w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left text-sm text-fg max-md:min-h-11",
        "hover:bg-surface-hover disabled:pointer-events-none disabled:text-fg-muted",
      )}
    >
      <span className="shrink-0 text-fg-muted [&_svg]:size-4">{icon}</span>
      <span className="min-w-0">
        {label}
        {note && <span className="block text-xs">{note}</span>}
      </span>
    </button>
  );
}

const Line = () => <div role="separator" className="mx-2.5 my-1.5 h-px bg-border" />;

/**
 * The button « + » of the message input and its menu: what can be added to the message, then
 * the tools. Two scopes, as their titles say: the switches are the conversation's (saved with
 * its next message); the tools one by one are the user's for this model, everywhere (saved at
 * once). A dot on the button, and its name, tell when something is not as usual;
 * « Rétablir » puts everything back.
 */
export default function PlusMenu({
  disabled,
  onAttach,
  onCommand,
  model,
  rules,
  workspaceId,
  switches,
  defaults,
  onSwitch,
  mcpAvailable,
  documentsAvailable,
}: PlusMenuProps) {
  const { t } = useTranslation(["chat", "common", "documents"]);
  const notify = useToast();
  const [open, setOpen] = useState(false);
  const [addingPage, setAddingPage] = useState(false);
  // Done once the menu is closed, so that it does not take the focus back afterwards.
  const next = useRef<"command" | "page" | null>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const tools = useModelTools(model, rules);

  const shown: ConversationSwitch[] = [
    "artifacts",
    ...(switches.artifacts ? (["autofix"] as const) : []),
    "visuals",
    "cards",
    ...(documentsAvailable ? (["documents"] as const) : []),
    ...(mcpAvailable ? (["mcp"] as const) : []),
  ];
  const flipped = shown.filter((name) => switches[name] !== defaults[name]);
  const changed = flipped.length > 0 || tools.removed.length > 0;

  function close(then: typeof next.current) {
    next.current = then;
    setOpen(false);
  }

  function reset() {
    for (const name of flipped) onSwitch(name, defaults[name]);
    // Hidden by the line above when « Artefacts » was off: put back with it.
    if (!switches.artifacts && switches.autofix !== defaults.autofix) onSwitch("autofix", defaults.autofix);
    if (tools.removed.length > 0) tools.change(tools.removed, true);
    titleRef.current?.focus(); // « Rétablir » goes away
  }

  return (
    <>
      <ComposerPanel
        title={t("plus.title")}
        open={open}
        onOpenChange={setOpen}
        onCloseAutoFocus={(event) => {
          const then = next.current;
          next.current = null;
          if (then === "command") {
            event.preventDefault();
            onCommand?.();
          } else if (then === "page") {
            // After the button got the focus back: the window will return it there.
            setTimeout(() => setAddingPage(true), 0);
          }
        }}
        trigger={
          <IconButton
            label={changed ? t("plus.open_changed") : t("plus.open")}
            disabled={disabled}
            className="relative data-[state=open]:bg-surface-hover data-[state=open]:text-fg"
            icon={
              <>
                <Plus size={22} aria-hidden />
                {changed && (
                  <span
                    aria-hidden
                    data-testid="tools-changed"
                    className="absolute top-1.5 right-1.5 size-2 rounded-full bg-accent ring-2 ring-surface"
                  />
                )}
              </>
            }
          />
        }
      >
        <Entry
          icon={<Paperclip aria-hidden />}
          label={t("composer.attach")}
          disabled={!onAttach}
          onClick={() => {
            onAttach?.();
            close(null);
          }}
        />
        {workspaceId && (
          <Entry icon={<Globe aria-hidden />} label={t("plus.page")} onClick={() => close("page")} />
        )}
        <Entry
          icon={<SquareSlash aria-hidden />}
          label={t("plus.command")}
          note={onCommand ? undefined : t("plus.no_command")}
          disabled={!onCommand}
          onClick={() => close("command")}
        />
        <Line />
        <section aria-labelledby="plus-tools">
          <div className="flex min-h-8 items-center gap-2 px-2.5">
            <h3
              id="plus-tools"
              ref={titleRef}
              tabIndex={-1}
              className="flex-1 text-xs font-medium text-fg-muted outline-none"
            >
              {t("plus.tools")}
            </h3>
            <span role="status" className="sr-only">
              {changed && t("plus.tools_changed")}
            </span>
            {changed && (
              <button
                type="button"
                disabled={tools.saving}
                onClick={reset}
                className="-mr-2 inline-flex min-h-8 items-center rounded-md px-2 text-sm font-medium text-accent hover:bg-surface-hover disabled:opacity-50 max-md:min-h-11"
              >
                {t("plus.reset")}
              </button>
            )}
          </div>
          {tools.removed.length > 0 && (
            <p className="px-2.5 pb-1.5 text-xs text-fg-muted">{t("plus.reset_note")}</p>
          )}
          <ul>
            {shown.map((name) => (
              <li key={name} title={t(`tools.${name}_scope`)}>
                <Switch
                  label={t(`tools.${name}`)}
                  description={t(`tools.${name}_scope`)}
                  checked={switches[name]}
                  onCheckedChange={(on) => onSwitch(name, on)}
                  className={cn(
                    "min-h-10 flex-row-reverse rounded-md pr-2.5 pl-2.5 hover:bg-surface-hover max-md:min-h-11",
                    "[&>label]:flex-1 [&>label]:cursor-pointer [&>label]:py-2",
                    name === "autofix" && "pl-7",
                  )}
                />
              </li>
            ))}
          </ul>
        </section>
        {model && (
          <>
            <Line />
            <section aria-labelledby="plus-model-tools">
              <h3 id="plus-model-tools" className="px-2.5 py-1.5 text-xs font-medium text-fg-muted">
                {t("plus.model_tools", { model: model.model_id })}
              </h3>
              {!tools.enabled && tools.known && (
                <p className="px-2.5 pb-1.5 text-xs text-fg-muted">{t("tools.model_without_tools")}</p>
              )}
              {tools.loading && <p className="px-2.5 pb-1.5 text-sm text-fg-muted">{t("common:loading")}</p>}
              {tools.loaded && tools.groups.length === 0 && (
                <p className="px-2.5 pb-1.5 text-sm text-fg-muted">{t("tools.none")}</p>
              )}
              {tools.groups.length > 0 && (
                <ul aria-label={t("tools.assigned")} className="space-y-0.5">
                  {tools.groups.map((group) => (
                    <ToolGroupRow
                      key={group.name}
                      group={group}
                      excluded={tools.excluded}
                      muted={group.category === "mcp" && !switches.mcp}
                      disabled={tools.saving}
                      onChange={tools.change}
                    />
                  ))}
                </ul>
              )}
            </section>
          </>
        )}
      </ComposerPanel>
      {addingPage && workspaceId && (
        <AddPageForm
          workspaceId={workspaceId}
          onClose={() => setAddingPage(false)}
          onAdded={() =>
            notify({ title: t("plus.page_added"), description: t("plus.page_added_text"), tone: "success" })
          }
        />
      )}
    </>
  );
}

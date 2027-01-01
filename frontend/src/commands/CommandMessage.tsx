import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import type { Command } from "../api/commands.ts";

/** A question sent with a command: "/name", which unfolds the instructions used, then the text
 * typed after it. */
export default function CommandMessage({
  command,
  content,
}: {
  command: Pick<Command, "name" | "instructions">;
  content: string;
}) {
  const { t } = useTranslation("commands");
  const [open, setOpen] = useState(false);
  const id = useId();
  const typed = content.trimStart();
  return (
    <>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        aria-label={t("message.show", { name: command.name })}
        title={t("message.show", { name: command.name })}
        onClick={() => setOpen((v) => !v)}
        className="rounded-md bg-accent-soft px-1.5 font-medium text-accent hover:underline"
      >
        /{command.name}
      </button>
      {typed.slice(command.name.length + 1)}
      {open && (
        <span
          id={id}
          className="mt-2 block border-t border-border-strong pt-2 text-sm text-fg-muted"
        >
          {command.instructions}
        </span>
      )}
    </>
  );
}

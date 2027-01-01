import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  type Command,
  type CommandInput,
  COMMANDS_KEY,
  deleteCommand,
  listCommands,
} from "../api/commands.ts";
import CommandDialog from "../commands/CommandDialog.tsx";
import Button from "../components/ui/Button.tsx";
import Dialog from "../components/ui/Dialog.tsx";
import IconButton from "../components/ui/IconButton.tsx";
import Spinner from "../components/ui/Spinner.tsx";
import { useToast } from "../components/ui/toastContext.ts";

const EMPTY: CommandInput = { name: "", description: "", instructions: "" };
const EXAMPLE_NAME = "search";

/** The user's commands (/settings/commands, step 62): create, change, delete. An example is
 * offered, never created by itself. */
export default function CommandsPage() {
  const { t } = useTranslation(["commands", "common"]);
  const queryClient = useQueryClient();
  const notify = useToast();
  const commands = useQuery({ queryKey: COMMANDS_KEY, queryFn: listCommands });
  const [form, setForm] = useState<{
    open: boolean;
    command: Command | null;
    initial: CommandInput;
  }>({ open: false, command: null, initial: EMPTY });
  const [deleting, setDeleting] = useState<Command | null>(null);

  const remove = useMutation({
    mutationFn: (command: Command) => deleteCommand(command.id),
    onSuccess: () => {
      setDeleting(null);
      notify({ title: t("deleted"), tone: "success" });
      void queryClient.invalidateQueries({ queryKey: COMMANDS_KEY });
    },
    onError: (error: Error) =>
      notify({ title: t("delete_failed"), description: error.message, tone: "error" }),
  });
  const create = (initial: CommandInput) => setForm({ open: true, command: null, initial });
  const example: CommandInput = {
    name: EXAMPLE_NAME,
    description: t("example.description"),
    instructions: t("example.instructions"),
  };

  return (
    <div className="max-w-3xl space-y-6 pt-4 xl:pt-8">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1 basis-72 space-y-1">
          <h1 className="text-3xl font-semibold tracking-tight">{t("title")}</h1>
          <p className="text-fg-muted">{t("text")}</p>
        </div>
        <Button onClick={() => create(EMPTY)}>
          <Plus size={16} aria-hidden />
          {t("new")}
        </Button>
      </div>
      {commands.isPending && (
        <div className="flex justify-center py-10">
          <Spinner size={32} />
        </div>
      )}
      {commands.isError && (
        <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
          {commands.error.message}
        </p>
      )}
      {commands.data?.length === 0 && (
        <p className="rounded-xl bg-surface px-4 py-10 text-center text-fg-muted ring-1 ring-border">
          {t("none")}
        </p>
      )}
      {!!commands.data?.length && (
        <ul className="divide-y divide-border rounded-xl bg-surface ring-1 ring-border">
          {commands.data.map((command) => (
            <li key={command.id} className="flex items-center gap-3 p-4">
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium">/{command.name}</p>
                {command.description && <p className="truncate text-sm">{command.description}</p>}
                <p className="truncate text-sm text-fg-muted">{command.instructions}</p>
              </div>
              <IconButton
                label={t("edit_named", { name: command.name })}
                icon={<Pencil size={16} aria-hidden />}
                size="sm"
                onClick={() => setForm({ open: true, command, initial: EMPTY })}
              />
              <IconButton
                label={t("delete_named", { name: command.name })}
                icon={<Trash2 size={16} aria-hidden />}
                size="sm"
                onClick={() => setDeleting(command)}
              />
            </li>
          ))}
        </ul>
      )}
      {commands.data && !commands.data.some((c) => c.name === EXAMPLE_NAME) && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-dashed border-border-strong p-4">
          <div className="min-w-0 flex-1 basis-64">
            <p className="font-medium">{t("example.title", { name: EXAMPLE_NAME })}</p>
            <p className="text-sm text-fg-muted">{example.instructions}</p>
          </div>
          <Button variant="secondary" size="sm" onClick={() => create(example)}>
            {t("example.use")}
          </Button>
        </div>
      )}
      <CommandDialog
        command={form.command}
        initial={form.initial}
        open={form.open}
        onOpenChange={(open) => setForm((f) => ({ ...f, open }))}
      />
      <Dialog
        title={t("delete_title", { name: deleting?.name })}
        description={t("delete_text")}
        open={deleting !== null}
        onOpenChange={(open) => !open && setDeleting(null)}
        footer={
          <>
            <Button variant="secondary" onClick={() => setDeleting(null)}>
              {t("common:actions.cancel")}
            </Button>
            <Button
              variant="danger"
              loading={remove.isPending}
              onClick={() => deleting && remove.mutate(deleting)}
            >
              {t("common:actions.delete")}
            </Button>
          </>
        }
      />
    </div>
  );
}

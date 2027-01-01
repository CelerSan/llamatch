import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  type Command,
  type CommandInput,
  COMMANDS_KEY,
  createCommand,
  updateCommand,
} from "../api/commands.ts";
import Button from "../components/ui/Button.tsx";
import Dialog from "../components/ui/Dialog.tsx";
import TextArea from "../components/ui/TextArea.tsx";
import TextField from "../components/ui/TextField.tsx";
import { useToast } from "../components/ui/toastContext.ts";
import { useConfirmLeave, useUnsavedChanges } from "../unsaved/unsavedContext.ts";

// Same limits as the server.
const NAME = /^[a-z0-9][a-z0-9-]{0,39}$/;
const MAX_DESCRIPTION = 200;
const MAX_INSTRUCTIONS = 20_000;

/** Creates a command (starting from `initial`), or changes `command`. */
export default function CommandDialog({
  command,
  initial,
  open,
  onOpenChange,
}: {
  command: Command | null;
  initial: CommandInput;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation("commands");
  return (
    <Dialog
      title={command ? t("form.edit_title", { name: command.name }) : t("form.new_title")}
      open={open}
      onOpenChange={onOpenChange}
      keepsInput
    >
      {open && (
        <CommandForm
          command={command}
          initial={command ?? initial}
          onDone={() => onOpenChange(false)}
        />
      )}
    </Dialog>
  );
}

function CommandForm({
  command,
  initial,
  onDone,
}: {
  command: Command | null;
  initial: CommandInput;
  onDone: () => void;
}) {
  const { t } = useTranslation(["commands", "common"]);
  const queryClient = useQueryClient();
  const notify = useToast();
  const [name, setName] = useState(initial.name);
  const [description, setDescription] = useState(initial.description);
  const [instructions, setInstructions] = useState(initial.instructions);
  const invalid = name !== "" && !NAME.test(name);

  const save = useMutation({
    mutationFn: (input: CommandInput) =>
      command ? updateCommand(command.id, input) : createCommand(input),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: COMMANDS_KEY });
      notify({ title: command ? t("saved") : t("created"), tone: "success" });
      onDone();
    },
  });

  const ready = NAME.test(name) && instructions.trim() !== "";
  const input = { name, description: description.trim(), instructions: instructions.trim() };
  const confirmLeave = useConfirmLeave();
  useUnsavedChanges(
    name !== initial.name || description !== initial.description || instructions !== initial.instructions,
    ready
      ? () =>
          save.mutateAsync(input).then(
            () => true,
            () => false, // the reason is shown in the form
          )
      : undefined,
  );

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (ready) save.mutate(input);
  }

  return (
    <form onSubmit={onSubmit} className="space-y-4">
      <TextField
        label={t("form.name")}
        hint={t("form.name_hint")}
        error={invalid ? t("form.name_error") : undefined}
        value={name}
        maxLength={41}
        autoComplete="off"
        autoCapitalize="none"
        spellCheck={false}
        // "/Search" typed as in the chat is understood.
        onChange={(event) => setName(event.target.value.toLowerCase().replace(/^\//, ""))}
      />
      <TextField
        label={t("form.description")}
        hint={t("form.description_hint")}
        value={description}
        maxLength={MAX_DESCRIPTION}
        autoComplete="off"
        onChange={(event) => setDescription(event.target.value)}
      />
      <TextArea
        label={t("form.instructions")}
        hint={t("form.instructions_hint")}
        rows={6}
        maxLength={MAX_INSTRUCTIONS}
        value={instructions}
        onChange={(event) => setInstructions(event.target.value)}
      />
      {save.isError && (
        <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
          {save.error.message}
        </p>
      )}
      <div className="flex justify-end gap-2 pt-1">
        <Button variant="secondary" onClick={() => confirmLeave(onDone)}>
          {t("common:actions.cancel")}
        </Button>
        <Button
          type="submit"
          loading={save.isPending}
          disabled={!ready}
        >
          {t("common:actions.save")}
        </Button>
      </div>
    </form>
  );
}

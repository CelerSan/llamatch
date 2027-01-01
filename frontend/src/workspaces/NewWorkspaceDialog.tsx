import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import { createWorkspace, type Workspace, WORKSPACES_KEY } from "../api/workspaces.ts";
import Button from "../components/ui/Button.tsx";
import Dialog from "../components/ui/Dialog.tsx";
import TextField from "../components/ui/TextField.tsx";
import IconPicker from "./IconPicker.tsx";
import { DEFAULT_ICON } from "./icons.ts";

/** Name and icon of a new workspace; the rest is set on its settings page, opened next. */
export default function NewWorkspaceDialog({
  open,
  onOpenChange,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: (workspace: Workspace) => void;
}) {
  const { t } = useTranslation("workspaces");
  return (
    <Dialog
      title={t("new.title")}
      description={t("new.description")}
      open={open}
      onOpenChange={onOpenChange}
    >
      {open && <NewWorkspaceForm onCancel={() => onOpenChange(false)} onCreated={onCreated} />}
    </Dialog>
  );
}

function NewWorkspaceForm({
  onCancel,
  onCreated,
}: {
  onCancel: () => void;
  onCreated: (workspace: Workspace) => void;
}) {
  const { t } = useTranslation(["workspaces", "common"]);
  const queryClient = useQueryClient();
  const [name, setName] = useState("");
  const [icon, setIcon] = useState<string>(DEFAULT_ICON);
  const create = useMutation({
    mutationFn: () => createWorkspace(name.trim(), icon),
    onSuccess: (workspace) => {
      queryClient.setQueryData<Workspace[]>(WORKSPACES_KEY, (list) => [...(list ?? []), workspace]);
      onCreated(workspace);
    },
  });

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (name.trim()) create.mutate();
  }

  return (
    <form onSubmit={onSubmit} className="space-y-4">
      <TextField
        label={t("fields.name")}
        value={name}
        maxLength={100}
        autoFocus
        autoComplete="off"
        onChange={(event) => setName(event.target.value)}
        error={create.error?.message}
      />
      <IconPicker value={icon} onChange={setIcon} />
      <div className="flex justify-end gap-2 pt-2">
        <Button variant="secondary" onClick={onCancel}>
          {t("common:actions.cancel")}
        </Button>
        <Button type="submit" loading={create.isPending} disabled={!name.trim()}>
          {t("new.create")}
        </Button>
      </div>
    </form>
  );
}

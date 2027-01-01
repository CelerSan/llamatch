import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { deletePersona, listPersonas, type Persona, PERSONAS_KEY } from "../api/personas.ts";
import { WORKSPACES_KEY } from "../api/workspaces.ts";
import Avatar from "../components/ui/Avatar.tsx";
import Badge from "../components/ui/Badge.tsx";
import Button from "../components/ui/Button.tsx";
import Dialog from "../components/ui/Dialog.tsx";
import IconButton from "../components/ui/IconButton.tsx";
import Spinner from "../components/ui/Spinner.tsx";
import { useToast } from "../components/ui/toastContext.ts";
import PersonaDialog from "../personas/PersonaDialog.tsx";
import { useWorkspaces } from "../workspaces/workspacesContext.ts";

/** The user's personas (/settings/personas, step 42): create, change, delete. */
export default function PersonasPage() {
  const { t } = useTranslation(["personas", "common"]);
  const queryClient = useQueryClient();
  const notify = useToast();
  const { workspaces } = useWorkspaces();
  const personas = useQuery({ queryKey: PERSONAS_KEY, queryFn: listPersonas });
  const [form, setForm] = useState<{ open: boolean; persona: Persona | null }>({
    open: false,
    persona: null,
  });
  const [deleting, setDeleting] = useState<Persona | null>(null);

  const remove = useMutation({
    mutationFn: (persona: Persona) => deletePersona(persona.id),
    onSuccess: () => {
      setDeleting(null);
      notify({ title: t("deleted"), tone: "success" });
      void queryClient.invalidateQueries({ queryKey: PERSONAS_KEY });
      void queryClient.invalidateQueries({ queryKey: WORKSPACES_KEY });
    },
    onError: (error: Error) =>
      notify({ title: t("delete_failed"), description: error.message, tone: "error" }),
  });

  return (
    <div className="max-w-3xl space-y-6 pt-4 xl:pt-8">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1 basis-72 space-y-1">
          <h1 className="text-3xl font-semibold tracking-tight">{t("title")}</h1>
          <p className="text-fg-muted">{t("text")}</p>
        </div>
        <Button onClick={() => setForm({ open: true, persona: null })}>
          <Plus size={16} aria-hidden />
          {t("new")}
        </Button>
      </div>
      {personas.isPending && (
        <div className="flex justify-center py-10">
          <Spinner size={32} />
        </div>
      )}
      {personas.isError && (
        <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
          {personas.error.message}
        </p>
      )}
      {personas.data?.length === 0 && (
        <p className="rounded-xl bg-surface px-4 py-10 text-center text-fg-muted ring-1 ring-border">
          {t("none")}
        </p>
      )}
      {!!personas.data?.length && (
        <ul className="divide-y divide-border rounded-xl bg-surface ring-1 ring-border">
          {personas.data.map((persona) => {
            const workspace = workspaces.find((w) => w.id === persona.workspace_id);
            return (
              <li key={persona.id} className="flex items-center gap-3 p-4">
                <Avatar name={persona.name} src={persona.avatar_url ?? undefined} size={44} />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="truncate font-medium">{persona.name}</span>
                    {workspace && <Badge>{workspace.name}</Badge>}
                    {!persona.available && <Badge tone="warning">{t("unavailable")}</Badge>}
                  </div>
                  <p className="truncate text-xs text-fg-muted">{persona.model}</p>
                  {persona.system_prompt && (
                    <p className="truncate text-sm text-fg-muted">{persona.system_prompt}</p>
                  )}
                </div>
                <IconButton
                  label={t("edit_named", { name: persona.name })}
                  icon={<Pencil size={16} aria-hidden />}
                  size="sm"
                  onClick={() => setForm({ open: true, persona })}
                />
                <IconButton
                  label={t("delete_named", { name: persona.name })}
                  icon={<Trash2 size={16} aria-hidden />}
                  size="sm"
                  onClick={() => setDeleting(persona)}
                />
              </li>
            );
          })}
        </ul>
      )}
      <PersonaDialog
        persona={form.persona}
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

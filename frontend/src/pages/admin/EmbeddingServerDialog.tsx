import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  addServer,
  changeServer,
  type EmbeddingServer,
  embeddingsKey,
} from "../../api/embeddings.ts";
import Button from "../../components/ui/Button.tsx";
import Dialog from "../../components/ui/Dialog.tsx";
import Switch from "../../components/ui/Switch.tsx";
import TextField from "../../components/ui/TextField.tsx";
import { useToast } from "../../components/ui/toastContext.ts";

/** Adds or changes an embeddings server; Llamatch tries it before saving. */
export default function EmbeddingServerDialog({
  server,
  onClose,
}: {
  server: EmbeddingServer | null;
  onClose: () => void;
}) {
  const { t } = useTranslation(["admin", "common"]);
  const formId = useId();
  const queryClient = useQueryClient();
  const notify = useToast();
  const [name, setName] = useState(server?.name ?? "");
  const [address, setAddress] = useState(server?.base_url ?? "");
  const [model, setModel] = useState(server?.model ?? "");
  const [key, setKey] = useState("");
  const [removeKey, setRemoveKey] = useState(false);
  const save = useMutation({
    mutationFn: () => {
      const input = {
        name: name.trim(),
        base_url: address.trim(),
        ...(removeKey ? { api_key: "" } : key.trim() ? { api_key: key.trim() } : {}),
      };
      return server
        ? changeServer(server.id, input)
        : addServer({ ...input, model: model.trim() });
    },
    onSuccess: async () => {
      notify({ title: t("embeddings.server_saved"), tone: "success" });
      await queryClient.invalidateQueries({ queryKey: embeddingsKey });
      onClose();
    },
  });

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    save.mutate();
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={server ? server.name : t("embeddings.add_server")}
      description={t("embeddings.server_help")}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t("common:actions.cancel")}
          </Button>
          <Button type="submit" form={formId} loading={save.isPending}>
            {t("embeddings.test_and_save")}
          </Button>
        </>
      }
    >
      <form id={formId} onSubmit={onSubmit} className="space-y-4">
        <TextField
          label={t("embeddings.server_name")}
          value={name}
          required
          maxLength={100}
          onChange={(event) => setName(event.target.value)}
        />
        <TextField
          label={t("embeddings.address")}
          placeholder="http://localhost:11434/v1"
          value={address}
          required
          onChange={(event) => setAddress(event.target.value)}
        />
        <TextField
          label={t("embeddings.model")}
          hint={server ? t("embeddings.model_fixed") : t("embeddings.model_hint")}
          value={model}
          required
          disabled={server !== null}
          onChange={(event) => setModel(event.target.value)}
        />
        <TextField
          label={t("embeddings.key")}
          type="password"
          autoComplete="off"
          hint={
            server?.api_key_last4
              ? t("keys.saved", { last4: server.api_key_last4 })
              : t("keys.optional_hint")
          }
          value={key}
          disabled={removeKey}
          onChange={(event) => setKey(event.target.value)}
        />
        {server?.api_key_last4 && (
          <Switch
            label={t("embeddings.remove_key")}
            checked={removeKey}
            onCheckedChange={(on) => {
              setRemoveKey(on);
              setKey("");
            }}
          />
        )}
        {save.isError && (
          <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
            {save.error.message}
          </p>
        )}
      </form>
    </Dialog>
  );
}

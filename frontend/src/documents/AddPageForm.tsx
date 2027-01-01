import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { addPage, documentsKey } from "../api/documents.ts";
import Button from "../components/ui/Button.tsx";
import Dialog from "../components/ui/Dialog.tsx";
import TextField from "../components/ui/TextField.tsx";

/** Adds a web page by its address. */
export default function AddPageForm({
  workspaceId,
  onClose,
  onAdded,
}: {
  workspaceId: string;
  onClose: () => void;
  onAdded?: () => void;
}) {
  const { t } = useTranslation(["documents", "common"]);
  const queryClient = useQueryClient();
  const [url, setUrl] = useState("");
  const add = useMutation({
    mutationFn: () => addPage(workspaceId, url.trim()),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: documentsKey(workspaceId) });
      onClose();
      onAdded?.();
    },
  });
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()} title={t("add_page")}>
      <form
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (url.trim()) add.mutate();
        }}
      >
        <TextField
          label={t("page_label")}
          placeholder={t("page_placeholder")}
          inputMode="url"
          autoComplete="off"
          autoFocus
          value={url}
          error={add.error?.message}
          onChange={(event) => {
            setUrl(event.target.value);
            add.reset();
          }}
        />
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            {t("common:actions.cancel")}
          </Button>
          <Button type="submit" loading={add.isPending} disabled={!url.trim()}>
            {t("page_submit")}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { FolderUp, Globe, Plus } from "lucide-react";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, Navigate, useParams } from "react-router";
import {
  deleteDocument,
  DOCUMENT_ACCEPT,
  documentsKey,
  type FoundPassage,
  getIndexSettings,
  indexSettingsKey,
  isIndexing,
  listDocuments,
  type WorkspaceDocument,
} from "../api/documents.ts";
import type { Workspace } from "../api/workspaces.ts";
import DropZone from "../chat/DropZone.tsx";
import Button from "../components/ui/Button.tsx";
import Dialog from "../components/ui/Dialog.tsx";
import Spinner from "../components/ui/Spinner.tsx";
import { useToast } from "../components/ui/toastContext.ts";
import AddPageForm from "../documents/AddPageForm.tsx";
import DocumentPreview from "../documents/DocumentPreview.tsx";
import DocumentRow from "../documents/DocumentRow.tsx";
import { type FolderContent, readFolder } from "../documents/folder.ts";
import DocumentSearch from "../documents/DocumentSearch.tsx";
import FolderDialog from "../documents/FolderDialog.tsx";
import UploadSummary from "../documents/UploadSummary.tsx";
import { useUploads } from "../documents/useUploads.ts";
import { workspaceSettingsPath } from "../workspaces/paths.ts";
import { useWorkspaces } from "../workspaces/workspacesContext.ts";

const REFRESH_MS = 1000; // while documents are being read

/** Documents of a workspace (/w/:workspaceId/documents, step 44). */
export default function DocumentsPage() {
  const { workspaceId } = useParams();
  const { workspaces, isLoading } = useWorkspaces();
  if (isLoading) {
    return (
      <div className="flex justify-center py-10">
        <Spinner size={32} />
      </div>
    );
  }
  const workspace = workspaces.find((w) => w.id === workspaceId);
  if (!workspace) return <Navigate to="/" replace />;
  return <Documents key={workspace.id} workspace={workspace} />;
}

function Documents({ workspace }: { workspace: Workspace }) {
  const { t } = useTranslation(["documents", "common"]);
  const queryClient = useQueryClient();
  const notify = useToast();
  const files = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);
  const { uploads, add, clear } = useUploads(workspace.id);
  const [folder, setFolder] = useState<FolderContent | null>(null);
  const [addingPage, setAddingPage] = useState(false);
  const [openedId, setOpenedId] = useState<string | null>(null);
  const [passage, setPassage] = useState<FoundPassage | null>(null);
  const [deleting, setDeleting] = useState<WorkspaceDocument | null>(null);

  const documents = useQuery({
    queryKey: documentsKey(workspace.id),
    queryFn: () => listDocuments(workspace.id),
    refetchInterval: (query) =>
      query.state.data?.some((d) => d.status === "pending") ? REFRESH_MS : false,
  });
  const settings = useQuery({
    queryKey: indexSettingsKey(workspace.id),
    queryFn: () => getIndexSettings(workspace.id),
  });
  const notIndexed = !!settings.data && !isIndexing(settings.data);
  const opened = documents.data?.find((d) => d.id === openedId);

  const remove = useMutation({
    mutationFn: (document: WorkspaceDocument) => deleteDocument(document.id),
    onSuccess: () => {
      setDeleting(null);
      void queryClient.invalidateQueries({ queryKey: documentsKey(workspace.id) });
    },
    onError: (error: Error) =>
      notify({ title: t("delete_failed"), description: error.message, tone: "error" }),
  });

  return (
    <DropZone onFiles={add} hint={t("drop_hint")} className="min-h-full">
      <main className="mx-auto max-w-3xl space-y-6 px-4 py-8 sm:px-6">
        <div className="space-y-1">
          <h1 className="text-3xl font-semibold tracking-tight">{t("title")}</h1>
          <p className="text-fg-muted">{t("text", { workspace: workspace.name })}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => files.current?.click()}>
            <Plus size={16} aria-hidden />
            {t("add_files")}
          </Button>
          <Button variant="secondary" onClick={() => folderInput.current?.click()}>
            <FolderUp size={16} aria-hidden />
            {t("add_folder")}
          </Button>
          <Button variant="secondary" onClick={() => setAddingPage(true)}>
            <Globe size={16} aria-hidden />
            {t("add_page")}
          </Button>
          <input
            ref={files}
            type="file"
            multiple
            hidden
            accept={DOCUMENT_ACCEPT}
            data-testid="files-input"
            onChange={(event) => {
              add(Array.from(event.target.files ?? []));
              event.target.value = "";
            }}
          />
          <input
            ref={folderInput}
            type="file"
            multiple
            hidden
            data-testid="folder-input"
            {...{ webkitdirectory: "" }}
            onChange={(event) => {
              const chosen = Array.from(event.target.files ?? []);
              if (chosen.length) setFolder(readFolder(chosen));
              event.target.value = "";
            }}
          />
        </div>
        {notIndexed && (
          <p className="rounded-lg bg-warning-soft px-3 py-2 text-sm text-warning">
            {t("index.off")}{" "}
            <Link to={workspaceSettingsPath(workspace.id)} className="font-medium underline">
              {t("index.open_settings")}
            </Link>
          </p>
        )}
        <UploadSummary uploads={uploads} onHide={clear} />
        {!notIndexed && documents.data?.some((d) => d.passages > 0) && (
          <DocumentSearch workspaceId={workspace.id} onOpen={setPassage} />
        )}
        {documents.isPending && (
          <div className="flex justify-center py-10">
            <Spinner size={32} />
          </div>
        )}
        {documents.isError && (
          <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
            {documents.error.message}
          </p>
        )}
        {documents.data?.length === 0 && (
          <p className="rounded-xl border border-dashed border-border-strong px-4 py-12 text-center text-fg-muted">
            {t("none")}
          </p>
        )}
        {!!documents.data?.length && (
          <ul
            aria-label={t("title")}
            className="divide-y divide-border rounded-xl bg-surface ring-1 ring-border"
          >
            {documents.data.map((document) => (
              <DocumentRow
                key={document.id}
                document={document}
                workspaceId={workspace.id}
                notIndexed={notIndexed}
                onOpen={() => setOpenedId(document.id)}
                onDelete={() => setDeleting(document)}
              />
            ))}
          </ul>
        )}
      </main>
      {folder && (
        <FolderDialog
          folder={folder}
          onClose={() => setFolder(null)}
          onImport={(chosen) => {
            setFolder(null);
            add(chosen);
          }}
        />
      )}
      {addingPage && <AddPageForm workspaceId={workspace.id} onClose={() => setAddingPage(false)} />}
      {opened && <DocumentPreview document={opened} onClose={() => setOpenedId(null)} />}
      {passage && (
        <DocumentPreview
          document={{ id: passage.document_id, name: passage.name }}
          passage={passage}
          onClose={() => setPassage(null)}
        />
      )}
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
    </DropZone>
  );
}

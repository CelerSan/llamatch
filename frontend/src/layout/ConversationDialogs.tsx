import { Braces, FileText, Globe } from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { ExportFormat } from "../api/conversations.ts";
import Button from "../components/ui/Button.tsx";
import Dialog from "../components/ui/Dialog.tsx";
import MoveDialog from "../workspaces/MoveDialog.tsx";
import type { ConversationActions } from "./useConversationActions.ts";

// Names: layout:conversations.formats.<format> and …formats.<format>_hint.
const FORMATS: { format: ExportFormat | "html"; icon: ReactNode }[] = [
  { format: "html", icon: <Globe aria-hidden /> },
  { format: "md", icon: <FileText aria-hidden /> },
  { format: "json", icon: <Braces aria-hidden /> },
];

/** The windows opened by the actions of a conversation: move, export, delete. */
export default function ConversationDialogs({ actions }: { actions: ConversationActions }) {
  const { t } = useTranslation(["layout", "common"]);
  const { dialog, close } = actions;
  const shown = (kind: string) => (dialog?.kind === kind ? dialog.conversation : null);
  const toExport = shown("export");
  const toDelete = shown("delete");
  return (
    <>
      <MoveDialog conversation={shown("move")} onClose={close} />
      <Dialog
        title={t("conversations.export_title")}
        description={toExport?.title}
        open={toExport !== null}
        onOpenChange={(open) => !open && close()}
      >
        <ul className="-mx-3 space-y-0.5">
          {FORMATS.map(({ format, icon }) => (
            <li key={format}>
              <button
                type="button"
                onClick={() => toExport && void actions.exportAs(toExport, format)}
                className="flex min-h-11 w-full items-center gap-3 rounded-md px-3 py-2 text-left text-sm text-fg hover:bg-surface-hover"
              >
                <span className="shrink-0 text-fg-muted [&_svg]:size-[18px]">{icon}</span>
                <span className="min-w-0">
                  {t(`conversations.formats.${format}`)}{" "}
                  <span className="block text-xs text-fg-muted">
                    {t(`conversations.formats.${format}_hint`)}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      </Dialog>
      <Dialog
        title={t("conversations.delete_title")}
        description={toDelete ? t("conversations.delete_text", { title: toDelete.title }) : undefined}
        open={toDelete !== null}
        onOpenChange={(open) => !open && close()}
        footer={
          <>
            <Button variant="secondary" onClick={close}>
              {t("common:actions.cancel")}
            </Button>
            <Button
              variant="danger"
              loading={actions.removing}
              onClick={() => toDelete && actions.remove(toDelete)}
            >
              {t("common:actions.delete")}
            </Button>
          </>
        }
      />
    </>
  );
}

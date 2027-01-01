import { useState } from "react";
import { useTranslation } from "react-i18next";
import Button from "./Button.tsx";
import Dialog from "./Dialog.tsx";

/** A sensitive action waiting for a yes. */
export type Question = {
  title: string;
  /** What will happen, in one or two sentences. */
  text: string;
  /** The button that does it: names the action, never just « OK ». */
  yes: string;
  danger?: boolean;
  /** Shows its own errors. */
  action: () => void | Promise<unknown>;
};

/** Asks before a sensitive action, and says what it changes. Closed while `question` is null. */
export default function ConfirmDialog({ question, onClose }: { question: Question | null; onClose: () => void }) {
  const { t } = useTranslation();
  const [running, setRunning] = useState(false);

  async function run() {
    if (!question) return;
    setRunning(true);
    try {
      await question.action();
    } finally {
      setRunning(false);
      onClose();
    }
  }

  return (
    <Dialog
      title={question?.title}
      description={question?.text}
      open={question !== null}
      onOpenChange={(open) => !open && !running && onClose()}
      footer={
        <>
          <Button variant="secondary" disabled={running} onClick={onClose}>
            {t("actions.cancel")}
          </Button>
          <Button variant={question?.danger ? "danger" : "primary"} loading={running} onClick={() => void run()}>
            {question?.yes}
          </Button>
        </>
      }
    />
  );
}

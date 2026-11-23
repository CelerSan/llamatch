import i18n from "../i18n/index.ts";
import { formatNumber } from "../i18n/format.ts";

import { Trans, useTranslation } from "react-i18next";
import { useState } from "react";
import { Wrench } from "lucide-react";
import type { ToolCallRecord } from "../api/chat.ts";
import { ApiError } from "../api/client.ts";
import { decideToolCall, type ToolDecision } from "../api/tools.ts";
import Badge, { type BadgeTone } from "../components/ui/Badge.tsx";
import Button from "../components/ui/Button.tsx";
import CollapsibleBlock from "../components/ui/CollapsibleBlock.tsx";

// Names: chat:calls.status.<status>.
const STATUS: Record<ToolCallRecord["status"], { tone: BadgeTone }> = {
  pending: { tone: "warning" },
  running: { tone: "neutral" },
  success: { tone: "success" },
  error: { tone: "danger" },
  refused: { tone: "neutral" },
  interrupted: { tone: "warning" },
};

/** Arguments as the model wrote them, indented when they are valid JSON. */
function readableArguments(text: string): string {
  try {
    return JSON.stringify(JSON.parse(text), null, 2);
  } catch {
    return text;
  }
}

function seconds(ms: number) {
  return i18n.t("common:units.seconds", { value: formatNumber(ms / 1000, { maximumFractionDigits: 1 }) });
}

/** « Autoriser / Refuser / Toujours autoriser dans cette conversation » (step 32b). */
function ApprovalButtons({ approvalId, tool }: { approvalId: string; tool: string }) {
  const { t } = useTranslation("chat");
  const [sent, setSent] = useState<ToolDecision | null>(null);
  const [error, setError] = useState<string | null>(null);
  async function decide(decision: ToolDecision) {
    setSent(decision);
    setError(null);
    try {
      await decideToolCall(approvalId, decision);
    } catch (err) {
      setSent(null);
      setError(err instanceof ApiError ? err.message : t("calls.decision_failed"));
    }
  }
  return (
    <div role="group" aria-label={t("calls.ask", { tool })} className="space-y-2">
      <p className="text-sm text-fg">
        <Trans t={t} i18nKey="calls.ask_text" values={{ tool }} components={{ code: <span className="font-mono" /> }} />
      </p>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" onClick={() => void decide("allow")} disabled={sent !== null}>
          {t("calls.allow")}
        </Button>
        <Button
          size="sm"
          variant="secondary"
          onClick={() => void decide("deny")}
          disabled={sent !== null}
        >
          {t("calls.deny")}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          onClick={() => void decide("allow_conversation")}
          disabled={sent !== null}
        >
          {t("calls.allow_conversation")}
        </Button>
      </div>
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
    </div>
  );
}

/**
 * One action of the model (a tool call), in a folding block (step 32b): name, status, duration,
 * then arguments and result. Open while it waits for the user's approval. Arguments and results
 * are untrusted data: shown as plain text, never as Markdown or HTML.
 */
function ActionBlock({ call }: { call: ToolCallRecord }) {
  const { t } = useTranslation("chat");
  const status = STATUS[call.status] ?? STATUS.error;
  const waiting = call.status === "pending" && !!call.approval_id;
  const [chosen, setChosen] = useState<boolean | null>(null);
  const title = (
    <span className="inline-flex flex-wrap items-center gap-2">
      <span>
        <Trans t={t} i18nKey="calls.tool" values={{ tool: call.name }} components={{ code: <span className="font-mono text-fg" /> }} />
      </span>{" "}
      <Badge tone={status.tone}>{waiting ? t("calls.approval_asked") : t(`calls.status.${STATUS[call.status] ? call.status : "error"}`)}</Badge>
      {call.duration_ms != null && call.status !== "refused" && (
        <>
          {" "}
          <span className="text-xs">{seconds(call.duration_ms)}</span>
        </>
      )}
    </span>
  );
  return (
    <CollapsibleBlock
      title={title}
      icon={<Wrench size={16} aria-hidden />}
      busy={call.status === "running"}
      open={chosen ?? waiting}
      onOpenChange={setChosen}
    >
      <div className="space-y-1.5 text-sm">
        {waiting && call.approval_id && (
          <ApprovalButtons approvalId={call.approval_id} tool={call.name} />
        )}
        <p className="text-xs">{t("calls.arguments")}</p>
        <pre className="max-h-48 overflow-auto rounded-md bg-surface-muted p-2 text-xs break-words whitespace-pre-wrap">
          {readableArguments(call.arguments)}
        </pre>
        {call.result !== undefined && (
          <>
            <p className="text-xs">{t("calls.result")}</p>
            <pre className="max-h-64 overflow-auto rounded-md bg-surface-muted p-2 text-xs break-words whitespace-pre-wrap">
              {call.result}
            </pre>
          </>
        )}
      </div>
    </CollapsibleBlock>
  );
}

/** The tools called in one round of an answer: one action block each. */
export default function ToolCallsBlock({ calls }: { calls: ToolCallRecord[] }) {
  const { t } = useTranslation("chat");
  return (
    <ul aria-label={t("calls.list")} className="space-y-1">
      {calls.map((call) => (
        <li key={call.id}>
          <ActionBlock call={call} />
        </li>
      ))}
    </ul>
  );
}

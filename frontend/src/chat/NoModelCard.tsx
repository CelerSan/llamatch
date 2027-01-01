import { useQuery } from "@tanstack/react-query";
import { Bot, RefreshCw } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { listProviders, PROVIDERS_KEY } from "../api/providers.ts";
import { useAuth } from "../auth/AuthContext.ts";
import Button from "../components/ui/Button.tsx";
import { cn } from "../components/ui/cn.ts";

type NoModelCardProps = {
  onRetry: () => void;
  retrying: boolean;
  className?: string;
};

/** In place of the message input when no model can answer: why, and what to do. */
export default function NoModelCard({ onRetry, retrying, className }: NoModelCardProps) {
  const { t } = useTranslation(["chat", "common"]);
  const admin = useAuth().user?.role === "admin";
  const providers = useQuery({ queryKey: PROVIDERS_KEY, queryFn: listProviders, enabled: admin });
  if (admin && providers.isPending) return null;
  // No provider, or one that gives no model (stopped, or its models are hidden): the server
  // does not tell which, the providers' page does.
  const first = admin && !!providers.data && !providers.data.some((p) => p.enabled);
  const kind = !admin ? "user" : first ? "first" : "check";

  return (
    <section
      aria-labelledby="no-model"
      className={cn("w-full rounded-xl border border-border bg-surface px-5 py-5 text-center", className)}
    >
      <Bot size={24} aria-hidden className="mx-auto text-accent" />
      <h2 id="no-model" className="mt-2 font-semibold">{t(`no_model.${kind}_title`)}</h2>
      <p className="mt-1 text-sm text-fg-muted">{t(`no_model.${kind}_text`)}</p>
      <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
        {admin && (
          <Link
            to="/admin/providers"
            className="inline-flex h-10 items-center rounded-md bg-accent px-4 text-sm font-medium text-accent-fg hover:bg-accent-hover max-md:h-11"
          >
            {t(`no_model.${kind}_action`)}
          </Link>
        )}
        {kind !== "first" && (
          <Button variant="secondary" icon={<RefreshCw size={16} aria-hidden />} loading={retrying} onClick={onRetry}>
            {t("common:actions.retry")}
          </Button>
        )}
      </div>
    </section>
  );
}

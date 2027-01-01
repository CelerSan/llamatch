import { useTranslation } from "react-i18next";
import { useEffect, useState } from "react";
import { getHealth } from "../api/client.ts";
import { useServerDown } from "../api/serverLink.ts";

type Status = "loading" | "connected" | "unreachable";

const DOT_COLORS: Record<Status, string> = {
  loading: "bg-border-strong",
  connected: "bg-success",
  unreachable: "bg-danger",
};

export default function ServerStatus() {
  const { t } = useTranslation();
  const [status, setStatus] = useState<Status>("loading");

  const down = useServerDown();

  // Read again when the server goes away or comes back.
  useEffect(() => {
    let cancelled = false;
    getHealth()
      .then((health) => {
        if (!cancelled) setStatus(health.status === "ok" ? "connected" : "unreachable");
      })
      .catch(() => {
        if (!cancelled) setStatus("unreachable");
      });
    return () => {
      cancelled = true;
    };
  }, [down]);

  return (
    <div
      role="status"
      data-status={status}
      className="flex items-center gap-2 rounded-full bg-surface px-4 py-2 text-sm shadow-card"
    >
      <span aria-hidden="true" className={`h-2.5 w-2.5 rounded-full ${DOT_COLORS[status]}`} />
      {t(`server.${status}`)}
    </div>
  );
}

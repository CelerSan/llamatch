import { useTranslation } from "react-i18next";
import { useServerDown } from "../api/serverLink.ts";
import Spinner from "../components/ui/Spinner.tsx";

/** Shown while the server does not answer; goes away by itself. */
export default function ServerDownBanner() {
  const { t } = useTranslation();
  if (!useServerDown()) return null;
  return (
    <div
      role="alert"
      className="flex shrink-0 items-center justify-center gap-2 bg-warning-soft px-4 py-2 text-sm text-warning"
    >
      <Spinner size={16} label={null} />
      {t("server.down")}
    </div>
  );
}

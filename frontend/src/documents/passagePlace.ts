import type { TFunction } from "i18next";

/** Where a passage is in its document: « Page 3 · Guide > Arrosage ». */
export function passagePlace(
  { page, heading }: { page: number | null; heading: string },
  t: TFunction<"documents">,
): string {
  return [page !== null && t("search.page", { page }), heading].filter(Boolean).join(" · ");
}

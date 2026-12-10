import { useTranslation } from "react-i18next";
import { Check, X } from "lucide-react";
import { attributeNames, type ComparisonData } from "./cardData.ts";

function Value({ value }: { value: string | boolean }) {
  const { t } = useTranslation("chat");
  if (value === true)
    return (
      <span className="inline-flex items-center gap-1 text-success">
        <Check size={16} aria-hidden />
        {t("card.yes")}
      </span>
    );
  if (value === false)
    return (
      <span className="inline-flex items-center gap-1 text-fg-muted">
        <X size={16} aria-hidden />
        {t("card.no")}
      </span>
    );
  return <>{value}</>;
}

/** A comparison card (step 39b): a table on a wide screen; on a phone, one block per item
 * with its attributes one below the other. */
export default function ComparisonCard({ data }: { data: ComparisonData }) {
  const names = attributeNames(data);
  return (
    <>
      <div className="hidden overflow-x-auto sm:block">
        <table className="w-full border-collapse text-left text-sm text-fg">
          <thead>
            <tr>
              <td className="border-b border-border p-2" />
              {data.items.map((item) => (
                <th key={item.name} scope="col" className="border-b border-border p-2 font-medium">
                  {item.name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {names.map((name) => (
              <tr key={name}>
                <th scope="row" className="border-b border-border p-2 font-normal text-fg-muted">
                  {name}
                </th>
                {data.items.map((item) => (
                  <td key={item.name} className="border-b border-border p-2 align-top">
                    <Value value={item.attributes[name]} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex flex-col gap-3 sm:hidden">
        {data.items.map((item) => (
          <section key={item.name} className="rounded-lg bg-surface-muted p-3">
            <h4 className="mb-1 font-medium text-fg">{item.name}</h4>
            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
              {names.map((name) => (
                <div key={name} className="contents">
                  <dt className="text-fg-muted">{name}</dt>
                  <dd className="text-fg">
                    <Value value={item.attributes[name]} />
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>
    </>
  );
}

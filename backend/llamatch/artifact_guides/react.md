## Rules for react artifacts
- One React component in JSX (TypeScript allowed), exported with `export default`. It is shown alone, without props.
- Imports: only `react` (hooks: useState, useEffect, useMemo…), `react-dom` and `lucide-react` (icons, e.g. `import { Plus, Trash2 } from "lucide-react"`). Nothing else exists: no recharts, no shadcn/ui, no axios, no CSS file import.
- Styles: Tailwind classes work (layout, spacing, sizes, rounded corners). For colours use Llamatch's CSS variables so the component follows the light or dark theme: `bg-[var(--surface)]`, `text-[var(--fg)]`, `text-[var(--fg-muted)]`, `border-[var(--border)]`, and the palette `bg-[var(--c-teal-soft)] text-[var(--c-teal-text)]` (also blue, amber, red, purple, green, gray). Do not use fixed colours such as bg-white or text-black.
- Nothing from the internet (no fetch, no image or font from a URL), no localStorage, no alert(), confirm() or prompt(): keep the state in React and show messages in the component.
- It must work from 320 px wide (phone) to 1200 px. Every control has a visible label.

Complete example:
<artifact id="art_count1" type="react" title="Compteur de couverts">
import { useState } from "react";
import { Minus, Plus } from "lucide-react";

export default function Counter() {
  const [count, setCount] = useState(0);
  return (
    <div className="flex flex-col items-center gap-4 p-6">
      <p className="text-sm text-[var(--fg-muted)]">Couverts ce soir</p>
      <p className="text-5xl font-semibold text-[var(--fg)]">{count}</p>
      <div className="flex gap-3">
        <button type="button" aria-label="Retirer un couvert" onClick={() => setCount(Math.max(0, count - 1))}
          className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-2 text-[var(--fg)]">
          <Minus size={20} />
        </button>
        <button type="button" aria-label="Ajouter un couvert" onClick={() => setCount(count + 1)}
          className="rounded-lg bg-[var(--c-teal-soft)] p-2 text-[var(--c-teal-text)]">
          <Plus size={20} />
        </button>
      </div>
    </div>
  );
}
</artifact>

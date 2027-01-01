import type { TextPart } from "../api/search.ts";

/** A text with the words searched for highlighted. */
export default function MarkedText({ parts }: { parts: TextPart[] }) {
  return parts.map((part, index) =>
    part.match ? (
      <mark key={index} className="rounded-sm bg-accent-soft font-medium text-accent-strong">
        {part.text}
      </mark>
    ) : (
      part.text
    ),
  );
}

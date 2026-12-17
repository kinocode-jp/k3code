import type { ProviderAdapterV2TurnInput } from "@t3tools/provider-core/server/ProviderAdapter";

// Accepting a suggestion inserts only text, so repeating this prompt drops its attachments.
export function repeatsAttachmentPrompt(
  turn: Pick<ProviderAdapterV2TurnInput, "message" | "inlineContextLength">,
  suggestion: string,
): boolean {
  return (
    turn.message.attachments.length > 0 &&
    turn.message.text.slice(turn.inlineContextLength).trim().toLowerCase() ===
      suggestion.toLowerCase()
  );
}

const marker = "<k3-suggestions>";
const closing = "</k3-suggestions>";

export const inlineSuggestionInstruction = (count: 1 | 2 | 3) =>
  "\n\n[K3: When useful, end your final answer with a separate line " +
  marker +
  JSON.stringify(Array.from({ length: count }, () => "…")) +
  closing +
  " containing up to " +
  count +
  " short next message(s) in the user's language and voice as a JSON array. Omit for strict output formats or if no clear next step. Never use tools for suggestions.]";

// Providers publish cumulative snapshots. Hide even a partial opening tag while streaming.
export function splitInlineSuggestions(
  text: string,
  streaming: boolean,
  count: 1 | 2 | 3,
  excluded?: string,
) {
  const start = text.lastIndexOf("\n" + marker) + 1;
  if (start === 0 && !text.startsWith(marker)) {
    const tail = text.slice(-marker.length).split("\n").at(-1);
    return {
      text: streaming && tail && marker.startsWith(tail) ? text.slice(0, -tail.length) : text,
      suggestions: [],
    };
  }
  const suffix = text.slice(start + marker.length).trimEnd();
  if (
    (!streaming && !suffix.endsWith(closing)) ||
    (suffix.trimStart() && !suffix.trimStart().startsWith("["))
  )
    return { text, suggestions: [] };
  if (suffix.includes(closing) && !suffix.endsWith(closing)) return { text, suggestions: [] };
  const body = text.slice(0, start).trimEnd();
  const suggestions: string[] = [];
  if (!streaming && suffix.endsWith(closing)) {
    try {
      const items: unknown = JSON.parse(suffix.slice(0, -closing.length));
      if (Array.isArray(items)) {
        for (const item of items) {
          if (typeof item !== "string") continue;
          const value = item.trim();
          if (
            value &&
            value.length <= 240 &&
            !value.startsWith("Delegated task") &&
            value.toLowerCase() !== excluded &&
            !/[\r\n]/u.test(value) &&
            !suggestions.includes(value)
          )
            suggestions.push(value);
          if (suggestions.length === count) break;
        }
      }
    } catch {
      return { text, suggestions: [] };
    }
  }
  return { text: body, suggestions };
}

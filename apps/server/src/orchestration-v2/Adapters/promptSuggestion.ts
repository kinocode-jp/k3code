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
    // 確定後は、ただの "<" を消さないように "<k3" まで書かれた場合だけ除く。
    const cut = tail && (streaming || tail.startsWith("<k3")) && marker.startsWith(tail);
    return {
      text: cut ? text.slice(0, -tail.length) : text,
      suggestions: [],
    };
  }
  const suffix = text.slice(start + marker.length).trimEnd();
  // 中断で閉じタグまで届かなかった候補は、本文に残さない。
  const partial = !suffix || (suffix.trimStart().startsWith("[") && !suffix.includes("\n"));
  if (
    (!streaming && !suffix.endsWith(closing) && !partial) ||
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
        suggestions.push(...filterSuggestions(items, count, excluded));
      }
    } catch {
      return { text, suggestions: [] };
    }
  }
  return { text: body, suggestions };
}

function filterSuggestions(items: unknown[], count: 1 | 2 | 3, excluded?: string) {
  const suggestions: string[] = [];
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
  return suggestions;
}

export function geminiSuggestionInstruction(count: 1 | 2 | 3, mac: boolean) {
  const place = mac
    ? "in result.md, immediately BEFORE the final DONE line. Keep DONE alone on the last line"
    : "as the very last line of your reply";
  return (
    "\n\n[K3 response format: After the answer, add one plain text line " +
    place +
    '. Format: K3_NEXT: ["…"]. Replace the example with ' +
    (count === 1 ? "one" : `1 to ${count}`) +
    " short, specific follow-up(s) the user might send next, in their language and voice. " +
    "Use a JSON array of strings, no Markdown. Only include this line once, at completion. " +
    "Omit for strict output formats, secrets, or no useful follow-up. Never use tools to generate suggestions.]"
  );
}

const geminiPrefix = /^(?:K3_NEXT\s*[:：]|<k3-suggestions>)[ \t]*/iu;

// 文字列の中の引用符を変更せず、配列要素を囲む引用符だけを補正する。
function geminiArray(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    const repaired = raw.replace(
      /([[,，]\s*)[“＂]([^“”＂\r\n]*)[”＂](?=\s*[,，\]])/gu,
      (_, start: string, value: string) => start.replace("，", ",") + JSON.stringify(value),
    );
    try {
      return JSON.parse(repaired);
    } catch {
      return null;
    }
  }
}

export function splitGeminiSuggestions(
  text: string,
  streaming: boolean,
  count: 1 | 2 | 3,
  excluded?: string,
) {
  const body: string[] = [];
  let suggestions: string[] = [];
  let detected = false;
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const plain = line
      .trim()
      .replace(/^[`*]+|[`*]+$/gu, "")
      .trim();
    const prefix = geminiPrefix.exec(plain);
    if (!prefix) {
      if (
        streaming &&
        i === lines.length - 1 &&
        plain &&
        ["K3_NEXT:", marker].some((key) => key.startsWith(plain))
      )
        continue;
      body.push(line);
      continue;
    }
    let raw = plain.slice(prefix[0].length);
    if (!raw && lines[i + 1]?.trimStart().startsWith("[")) raw = lines[++i]!.trim();
    if (!raw.startsWith("[") && !(streaming && !raw)) {
      body.push(line);
      continue;
    }
    const close = raw.toLowerCase().indexOf(closing);
    const after = close < 0 ? "" : raw.slice(close + closing.length).trim();
    if (close >= 0) raw = raw.slice(0, close);
    detected = true;
    const fenced = /^```(?:json|text)?\s*$/iu.test(body.at(-1)?.trim() ?? "");
    if (fenced && (lines[i + 1]?.trim() === "```" || (streaming && i === lines.length - 1))) {
      body.pop();
      if (lines[i + 1]?.trim() === "```") i++;
    }
    if (after) body.push(after);
    // 最後の候補だけを採用する。旧形式のタグや壊れたメタデータを本文へ戻さない。
    if (!streaming) {
      const items = geminiArray(raw.trim());
      suggestions = Array.isArray(items) ? filterSuggestions(items, count, excluded) : [];
    }
  }
  const clean = body.join("\n");
  return { text: detected ? clean.trimEnd() : clean, suggestions, detected };
}

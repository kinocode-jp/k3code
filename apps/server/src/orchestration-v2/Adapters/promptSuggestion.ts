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

// 通常のコード例はそのまま残し、末尾の候補だけを囲んだフェンスは外す。
function geminiTrailer(lines: string[], start: number, streaming: boolean, fence?: string) {
  let end = fence ? start + 1 : start;
  const plain = (lines[end] ?? "")
    .trim()
    .replace(/^[`*＊]+|[`*＊]+$/gu, "")
    .trim();
  const prefix = geminiPrefix.exec(plain);
  if (!prefix) {
    if (
      streaming &&
      end === lines.length - 1 &&
      plain &&
      ["K3_NEXT:", marker].some((key) => key.toLowerCase().startsWith(plain.toLowerCase()))
    ) {
      return { end, raw: "" };
    }
    return;
  }
  let raw = plain.slice(prefix[0].length).replace(/^[`*＊]+\s*/u, "");
  if (!raw && lines[end + 1]?.trimStart().startsWith("[")) raw = lines[++end]?.trim() ?? "";
  if (!/^\[\s*(?:["“＂\]]|$)/u.test(raw) && !(streaming && !raw)) return;
  // 文字列中の角括弧で切らず、配列要素や閉じ括弧が続く行だけを読む。
  while (
    !/\]\s*(?:<\/k3-suggestions>|$)/iu.test(raw) &&
    raw.length < 4096 &&
    end + 1 < lines.length
  ) {
    const next = lines[end + 1]?.trim() ?? "";
    if (!/^["“＂\]]/u.test(next)) break;
    raw += "\n" + next;
    end++;
  }
  if (lines[end + 1]?.trim().toLowerCase() === closing) end++;
  if (fence) {
    const next = lines[end + 1]?.trim() ?? "";
    // 中断時は閉じフェンスが途中でも、後続の本文がなければ候補を戻さない。
    if (!fence.startsWith(next)) return;
    if (end + 2 < lines.length && lines.slice(end + 2).some((line) => line.trim())) return;
    end++;
  }
  const tag = raw.lastIndexOf("<");
  if (tag >= 0 && closing.startsWith(raw.slice(tag).toLowerCase())) raw = raw.slice(0, tag);
  // 配列に説明やリンクが続く行は、記法を紹介する本文としてそのまま残す。
  if (/["”＂]\s*\]\s*\S/u.test(raw) && !Array.isArray(geminiArray(raw))) return;
  return { end, raw };
}

export function splitGeminiSuggestions(
  text: string,
  streaming: boolean,
  count: 1 | 2 | 3,
  excluded?: string,
) {
  const body: string[] = [];
  let fence = "";
  let trailer: string | undefined;
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? "";
    if (fence) {
      body.push(line);
      if (line.trim() === fence) fence = "";
      continue;
    }
    const boundary = /^\s*(`{3,}|~{3,})(.*)$/u.exec(line);
    const parsed =
      boundary && !/^(?:json|text)?$/iu.test(boundary[2]?.trim() ?? "")
        ? undefined
        : geminiTrailer(lines, i, streaming, boundary?.[1]);
    if (!parsed) {
      fence = boundary?.[1] ?? "";
      body.push(line);
      continue;
    }
    trailer = parsed.raw;
    i = parsed.end;
  }
  const items = !streaming && trailer ? geminiArray(trailer) : null;
  return {
    text: trailer === undefined ? text : body.join("\n").trimEnd(),
    suggestions: Array.isArray(items) ? filterSuggestions(items, count, excluded) : [],
    detected: trailer !== undefined,
  };
}

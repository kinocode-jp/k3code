// 秘密を含む可能性があるメッセージは一部だけ切り取らず、全文を除く。
const credential =
  /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----|(?:^|[^a-z0-9])(?:sk-(?:proj-|ant-)?[a-z0-9_-]{20,}|gh[pousr]_[a-z0-9]{20,}|github_pat_[a-z0-9_]{20,}|(?:AKIA|ASIA)[A-Z0-9]{16}|xox[baprs]-[a-z0-9-]{12,}|AIza[a-z0-9_-]{35}|eyJ[a-z0-9_-]{8,}\.[a-z0-9_-]{8,}\.[a-z0-9_-]{8,})|(?:bearer|basic)[ \t]+[a-z0-9._+/=-]{12,}|(?:api[_-]?key|secret|password|passwd|token|private[_-]?key)["']?[ \t]{0,12}[:=][ \t]{0,12}["'][^"'\r\n]{8,}|(?:^|[\r\n])[ \t]{0,64}(?:export[ \t]+)?[\w-]{0,64}(?:api[_-]?key|secret|password|passwd|token|private[_-]?key)[ \t]{0,12}[:=][ \t]{0,12}(?!undefined\b|null\b|[a-z_$][\w$]*(?:\.[a-z_$][\w$]*)+[ \t]*(?:\r?\n|$))[a-z0-9_+./=-]{8,}(?=[ \t\r\n#]|$)|[?&](?:access[_-]?token|api[_-]?key|token)=[^&\s#]{8,}|https?:\/\/[^/\s:@]{1,128}:[^/\s@]{1,256}@/iu;

export const handoffText = (text: string) => (credential.test(text) ? "[redacted]" : text);

const sensitiveEntry =
  /(?:^|[\0/])(?:\.env(?!\.(?:example|template|sample)\0)(?:\.[^\0/]{0,255})?|\.ssh|\.aws|\.gnupg|\.npmrc|\.netrc|\.git-credentials|\.pypirc|id_(?:rsa|ecdsa|ed25519|dsa)(?:_sk)?|(?:credentials|service-account|secrets)\.json|[^\0/]{1,255}\.(?:key|pem|p12|pfx|ppk|env))(?=\0|\/)/iu;

export function secretScanner(kind: "files" | "content") {
  let tail = "";
  let blocked = false;
  return {
    accept(chunk: Uint8Array) {
      if (blocked) return;
      const text = tail + Buffer.from(chunk).toString("latin1");
      blocked = kind === "files" ? sensitiveEntry.test(text) : credential.test(text);
      tail = text.slice(-1024);
    },
    blocked: () => blocked,
  };
}

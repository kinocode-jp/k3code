const escapeHtml = (value: string) =>
  value.replace(
    /[&<>"']/gu,
    (character) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]!,
  );

const STYLES = `
  :root { color-scheme: light dark; font-family: ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; padding: 32px 16px; background: #f6f7f9; color: #17191f; }
  main { width: min(100%, 460px); background: #ffffff; border: 1px solid #e2e4ea; border-radius: 14px; padding: 24px; box-sizing: border-box; }
  h1 { margin: 0 0 8px; font-size: 20px; }
  p { margin: 0 0 12px; line-height: 1.5; color: #4b5060; font-size: 14px; }
  dl { margin: 0 0 16px; padding: 12px; border-radius: 10px; background: #f3f4f7; display: grid; gap: 8px; font-size: 13px; }
  dt { color: #5b6171; font-weight: 500; }
  dd { margin: 2px 0 0; font-weight: 600; word-break: break-word; }
  label { display: block; font-size: 13px; font-weight: 600; margin: 12px 0 6px; }
  input[type="text"], select { width: 100%; box-sizing: border-box; padding: 10px 12px; border-radius: 8px; border: 1px solid #cfd4df; background: inherit; color: inherit; font-size: 14px; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
  .hint { font-size: 12px; color: #5b6171; margin-top: 6px; }
  .err { margin: 12px 0; padding: 10px 12px; border-radius: 8px; background: #fdecec; color: #9b1c1c; font-size: 13px; }
  .actions { display: flex; gap: 8px; margin-top: 18px; }
  button { cursor: pointer; border-radius: 8px; padding: 10px 14px; font-size: 14px; font-weight: 600; border: 1px solid transparent; }
  button.primary { background: #17191f; color: #ffffff; flex: 1; }
  button.secondary { background: transparent; border-color: #cfd4df; color: inherit; }
  @media (prefers-color-scheme: dark) {
    body { background: #0f1115; color: #e6e8ee; }
    main { background: #161920; border-color: #262b36; }
    p, dt, .hint { color: #a0a6b4; }
    dl { background: #1d212b; }
    input[type="text"], select { border-color: #323949; }
    .err { background: #3b181b; color: #fca5a5; }
    button.primary { background: #e6e8ee; color: #0f1115; }
    button.secondary { border-color: #323949; }
  }
`;

const shell = (title: string, body: string) => `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="color-scheme" content="light dark" />
    <title>${escapeHtml(title)}</title>
    <style>${STYLES}</style>
  </head>
  <body>
    <main>${body}</main>
  </body>
</html>`;

export function renderErrorPage(description: string): string {
  return shell(
    "Sign-in failed",
    `<h1>This sign-in cannot continue</h1>
    <p>${escapeHtml(description)}</p>
    <p>Close this page and start the sign-in again from your agent.</p>`,
  );
}

const ACCESS_LABELS: Readonly<Record<string, string>> = {
  "full-access": "Full access",
  auto: "Auto",
  "auto-accept-edits": "Auto accept edits",
  "approval-required": "Approval required",
  "read-only": "Read only",
};

export function renderMcpIngressConsentPage(input: {
  readonly actionPath: string;
  readonly clientName: string;
  readonly redirectHost: string;
  readonly hiddenFields: ReadonlyArray<readonly [string, string]>;
  readonly levels: ReadonlyArray<string>;
  readonly selectedAccess: string;
  readonly errorMessage?: string;
}): string {
  const hiddenInputs = input.hiddenFields
    .map(
      ([name, value]) =>
        `<input type="hidden" name="${escapeHtml(name)}" value="${escapeHtml(value)}" />`,
    )
    .join("");
  const options = input.levels
    .map((level) => {
      const label = ACCESS_LABELS[level] ?? level;
      const selected = level === input.selectedAccess ? " selected" : "";
      return `<option value="${escapeHtml(level)}"${selected}>${escapeHtml(label)}</option>`;
    })
    .join("");
  const errorBlock =
    input.errorMessage === undefined
      ? ""
      : `<div class="err" role="alert">${escapeHtml(input.errorMessage)}</div>`;
  return shell(
    `Connect ${input.clientName} to K3 Code`,
    `<h1>Allow ${escapeHtml(input.clientName)}?</h1>
    <p>An external AI client wants to connect to this K3 Code environment via K3 Connect.</p>
    <dl>
      <div><dt>Client</dt><dd>${escapeHtml(input.clientName)}</dd></div>
      <div><dt>Returns token to</dt><dd>${escapeHtml(input.redirectHost)}</dd></div>
    </dl>
    ${errorBlock}
    <form method="post" action="${escapeHtml(input.actionPath)}">
      ${hiddenInputs}
      <label for="mcp-access">Access level</label>
      <select id="mcp-access" name="access">${options}</select>
      <label for="mcp-code">One-time approval code</label>
      <input id="mcp-code" name="code" type="text" autocomplete="one-time-code" autocapitalize="none" spellcheck="false" placeholder="Paste code from K3 Code" />
      <p class="hint">Generate a code in K3 Code (Use in another app → Get code, or Settings → Sharing &amp; access).</p>
      <div class="actions">
        <button class="secondary" type="submit" name="decision" value="deny">Deny</button>
        <button class="primary" type="submit" name="decision" value="approve">Approve</button>
      </div>
    </form>`,
  );
}

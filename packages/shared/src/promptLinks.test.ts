import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  buildNewThreadLink,
  parseNewThreadLink,
  parseThreadLinkPrompt,
  promptLinkAppPath,
  promptLinkDeepLink,
  promptLinkRepositoryName,
  type PromptLinkSourceControl,
  sanitizeLinkedPrompt,
  withoutPromptLinkParams,
} from "./promptLinks.ts";
import { hostedThreadLink } from "./threadLinks.ts";

describe("sanitizeLinkedPrompt", () => {
  it("removes characters a reader cannot see and counts them", () => {
    const tagged = "rate me" + String.fromCodePoint(0xe0041, 0xe0042);
    expect(sanitizeLinkedPrompt(`a\u200Bb\u202Ec\uFEFF${tagged}`)).toEqual({
      text: "abcrate me",
      hiddenCharacters: 5,
    });
    expect(sanitizeLinkedPrompt("a\u2028b\u2029c")).toEqual({
      text: "a\nb\nc",
      hiddenCharacters: 0,
    });
  });

  it("keeps the first line's indentation of a multiline prompt", () => {
    expect(sanitizeLinkedPrompt('\n    if ready:\n        print("go")\n')).toEqual({
      text: '    if ready:\n        print("go")',
      hiddenCharacters: 0,
    });
    expect(sanitizeLinkedPrompt("  Rate me  ").text).toBe("Rate me");
  });
});

const noSourceControl: PromptLinkSourceControl = {
  repository: () => null,
  pullRequest: () => null,
};

describe("parseNewThreadLink", () => {
  it("reads a shared prompt with its optional model", () => {
    expect(
      parseNewThreadLink("?prompt=Rate+me&provider=Codex&model=gpt-5", noSourceControl),
    ).toEqual({
      ok: true,
      value: {
        kind: "new",
        prompt: { text: "Rate me", hiddenCharacters: 0 },
        repository: null,
        provider: "codex",
        model: "gpt-5",
      },
    });
  });

  it("expands GitHub short forms and reads full URLs as written", () => {
    const seen: Array<string> = [];
    const recording: PromptLinkSourceControl = {
      repository: (url) => (seen.push(url), null),
      pullRequest: (url) => (seen.push(url), null),
    };
    for (const search of [
      "?prompt=x&repo=octocat/Hello-World.git",
      "?prompt=x&repo=https://bitbucket.org/a/b",
      "?pr=octocat/Hello-World/4",
      "?pr=octocat/Hello-World%234",
      "?pr=https://bitbucket.org/a/b/pull-requests/4",
    ]) {
      parseNewThreadLink(search, recording);
    }
    expect(seen).toEqual([
      "https://github.com/octocat/Hello-World",
      "https://bitbucket.org/a/b",
      "https://github.com/octocat/Hello-World/pull/4",
      "https://github.com/octocat/Hello-World/pull/4",
      "https://bitbucket.org/a/b/pull-requests/4",
    ]);
  });

  it("refuses links it cannot open safely", () => {
    expect(parseNewThreadLink("?repo=a/b", noSourceControl).ok).toBe(false);
    expect(parseNewThreadLink("?prompt=%E2%80%8B", noSourceControl).ok).toBe(false);
    expect(parseThreadLinkPrompt("?prompt=%E2%80%8B").ok).toBe(false);
    expect(parseNewThreadLink("?prompt=x&repo=a/b", noSourceControl).ok).toBe(false);
    expect(parseNewThreadLink("?pr=a/b/1", noSourceControl).ok).toBe(false);
    expect(parseNewThreadLink(`?prompt=${"x".repeat(8_001)}`, noSourceControl).ok).toBe(false);
  });
});

describe("promptLinkRepositoryName", () => {
  it("names a repository off GitHub with its host", () => {
    const repository = (host: string) => ({ host, path: "a/b", url: `https://${host}/a/b` });
    expect(promptLinkRepositoryName(repository("github.com"))).toBe("a/b");
    expect(promptLinkRepositoryName(repository("bitbucket.org"))).toBe("bitbucket.org/a/b");
  });
});

describe("thread links", () => {
  it("reads the prompt and leaves other parameters in place", () => {
    expect(parseThreadLinkPrompt("?prompt=Fix+it")).toEqual({
      ok: true,
      value: { text: "Fix it", hiddenCharacters: 0 },
    });
    expect(parseThreadLinkPrompt("?panel=diff")).toEqual({ ok: true, value: null });
    expect(withoutPromptLinkParams("?prompt=x&panel=diff")).toBe("?panel=diff");
  });
});

const HOSTED = "https://hosted.example.test";

describe("link round trips", () => {
  const prompt = {
    prompt: "Swear count & rating?",
    repository: {
      host: "bitbucket.org",
      path: "pingdotgg/t3code",
      url: "https://bitbucket.org/pingdotgg/t3code",
    },
    provider: "claudeAgent",
    model: "opus",
  };

  it("builds a hosted link that parses back to the same prompt when a hosted app is configured", () => {
    const link = buildNewThreadLink({ ...prompt, origin: HOSTED });
    expect(new URL(link).origin).toBe(HOSTED);
    const path = promptLinkAppPath(link, HOSTED);
    expect(path).toBe(new URL(link).pathname + new URL(link).search);
    expect(new URL(link).searchParams.get("repo")).toBe("https://bitbucket.org/pingdotgg/t3code");
    const parsed = parseNewThreadLink(new URL(link).search, {
      ...noSourceControl,
      repository: (url) => ({ host: "bitbucket.org", path: "pingdotgg/t3code", url }),
    });
    expect(parsed.ok && parsed.value.kind === "new" && parsed.value.prompt.text).toBe(
      "Swear count & rating?",
    );
  });

  it("builds a k3code link, never a hosted one, when no hosted app is configured", () => {
    for (const origin of [undefined, null, "", "not a url", "http://insecure.example.test"]) {
      const link = buildNewThreadLink({ ...prompt, origin });
      expect(link.startsWith("k3code://new?prompt=")).toBe(true);
      expect(link).not.toContain("t3.codes");
      const path = promptLinkAppPath(link);
      expect(path).toBe(`/new${new URL(link).search}`);
      const parsed = parseNewThreadLink(new URL(link).search, {
        ...noSourceControl,
        repository: (url) => ({ host: "bitbucket.org", path: "pingdotgg/t3code", url }),
      });
      expect(parsed.ok && parsed.value.kind === "new" && parsed.value.prompt.text).toBe(
        "Swear count & rating?",
      );
    }
    expect(buildNewThreadLink({ prompt: "hi", scheme: "k3code-dev" })).toBe(
      "k3code-dev://new?prompt=hi",
    );
  });

  it("opens a copied thread link in the app at that thread", () => {
    const ref = { environmentId: EnvironmentId.make("env-1"), threadId: ThreadId.make("mcp:1") };
    const link = hostedThreadLink(ref, HOSTED);
    const path = promptLinkAppPath(link, HOSTED);
    expect(path).toBe("/env-1/mcp%3A1");
    const deepLink = promptLinkDeepLink(path!);
    expect(deepLink).toBe("k3code://threads/env-1/mcp%3A1");
    expect(promptLinkAppPath(deepLink)).toBe(path);
  });

  it("maps app scheme links to in-app paths without any hosted app", () => {
    expect(promptLinkAppPath("k3code://new?prompt=hi")).toBe("/new?prompt=hi");
    expect(promptLinkAppPath("k3code-dev://threads/env-1/thread-1")).toBe("/env-1/thread-1");
    expect(promptLinkAppPath("k3code://app/index.html")).toBeNull();
    // Without a configured hosted app no web address is a link, the former T3 one included.
    for (const hostedAppUrl of [undefined, null, "", "not a url"]) {
      expect(promptLinkAppPath("https://app.t3.codes/new?prompt=hi", hostedAppUrl)).toBeNull();
      expect(promptLinkAppPath(`${HOSTED}/new?prompt=hi`, hostedAppUrl)).toBeNull();
    }
    expect(promptLinkAppPath("https://app.t3.codes/new?prompt=hi", HOSTED)).toBeNull();
  });

  it("maps hosted links to in-app paths only for the configured hosted app", () => {
    expect(promptLinkAppPath(`${HOSTED}/env-1/thread-1?prompt=go`, HOSTED)).toBe(
      "/env-1/thread-1?prompt=go",
    );
    expect(promptLinkAppPath(`${HOSTED}/threads/env-1/thread-1`, HOSTED)).toBe("/env-1/thread-1");
    expect(promptLinkAppPath(`${HOSTED}/threads/env-1/thread-1?prompt=go`, HOSTED)).toBe(
      "/env-1/thread-1?prompt=go",
    );
    // The web app's own thread route, reloaded, is no link.
    expect(promptLinkAppPath(`${HOSTED}/env-1/thread-1`, HOSTED)).toBeNull();
    expect(promptLinkAppPath(`${HOSTED}/threads/env-1`, HOSTED)).toBeNull();
    expect(promptLinkAppPath(`${HOSTED}/settings/general`, HOSTED)).toBeNull();
    expect(promptLinkAppPath("https://evil.test/new?prompt=hi", HOSTED)).toBeNull();
  });

  it("maps links in browsers without URL.canParse, such as Safari before 17", () => {
    const canParse = URL.canParse;
    Reflect.deleteProperty(URL, "canParse");
    try {
      expect(promptLinkAppPath(`${HOSTED}/new?prompt=hi`, HOSTED)).toBe("/new?prompt=hi");
      expect(promptLinkAppPath(`${HOSTED}/`, HOSTED)).toBeNull();
      expect(promptLinkAppPath("not a url", HOSTED)).toBeNull();
    } finally {
      URL.canParse = canParse;
    }
  });
});

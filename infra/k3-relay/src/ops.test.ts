import * as NodeFS from "node:fs";

import { describe, expect, it } from "vite-plus/test";

const read = (name: string) => NodeFS.readFileSync(new URL(`../${name}`, import.meta.url), "utf8");

describe("deployment files", () => {
  const caddyfile = read("Caddyfile");
  const directives = caddyfile
    .split("\n")
    .map((line) => line.replace(/#.*/u, "").trim())
    .filter((line) => line !== "");

  it("never turns on an access log, and keeps the global log to errors", () => {
    const logLines = directives.filter((line) => /^log\b/u.test(line));
    expect(logLines).toEqual(["log {"]);
    const globalBlock = caddyfile.slice(0, caddyfile.indexOf("{$RELAY_DOMAIN"));
    expect(globalBlock).toContain("level ERROR");
    expect(directives).not.toContain("output file");
  });

  it("drops per-request error records, which would carry webhook tokens and signatures", () => {
    const filters = directives.filter((line) => /^(include|exclude)\b/u.test(line));
    expect(filters).toHaveLength(1);
    const [exclude = ""] = filters;
    expect(exclude.split(/\s+/u)).toEqual(
      expect.arrayContaining(["exclude", "http.log.error", "http.handlers.reverse_proxy"]),
    );
    // 全体のログ（サイトの外）にあること。
    expect(directives.indexOf(exclude)).toBeLessThan(
      directives.findIndex((line) => line.startsWith("{$RELAY_DOMAIN")),
    );
  });

  it("hides /metrics, replaces the forwarded address, and caps request bodies", () => {
    expect(directives).toContain("respond @metrics 404");
    expect(directives).toContain("header_up X-Forwarded-For {remote_host}");
    expect(directives).toContain("max_size 16KB");
  });

  it("lets only webhook and mcp ingresses carry larger bodies than the 16 KB default", () => {
    expect(directives).toContain("@hooks path /h/*");
    expect(directives).toContain("@mcp path /m/*");
    expect(directives).toContain("@nothooks not path /h/* /m/*");
    const block = (matcher: string) => {
      const start = directives.indexOf(`request_body ${matcher} {`);
      expect(start, matcher).toBeGreaterThan(-1);
      return directives[start + 1];
    };
    expect(block("@hooks")).toBe("max_size 1MiB");
    expect(block("@mcp")).toBe("max_size 4MiB");
    expect(block("@nothooks")).toBe("max_size 16KB");
    expect(directives.filter((line) => line.startsWith("request_body"))).toHaveLength(3);
  });

  it("builds a small non-root image from the sources only", () => {
    const dockerfile = read("Dockerfile");
    expect(dockerfile).toMatch(/^USER node$/mu);
    expect(dockerfile).not.toMatch(/COPY \. /u);
    expect(dockerfile).toContain("ws@8.22.0");
  });

  it("keeps the relay unpublished, behind Caddy, with a memory limit", () => {
    const compose = read("docker-compose.example.yml");
    expect(compose).not.toMatch(/- "8080:8080"/u);
    expect(compose).toContain('TRUST_PROXY: "1"');
    expect(compose).toContain("mem_limit: 400m");
  });
});

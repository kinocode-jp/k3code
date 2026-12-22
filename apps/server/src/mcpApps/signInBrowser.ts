// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-fetch, t3code/no-global-process-runtime -- runs as a plain Promise beside Playwright, outside any Effect context
import * as NodeChildProcess from "node:child_process";
import * as NodeFSP from "node:fs/promises";
import * as NodeModule from "node:module";
import * as NodeNet from "node:net";
import * as NodePath from "node:path";
import * as NodeTimersPromises from "node:timers/promises";

const requirePlaywright = NodeModule.createRequire(import.meta.url);

export const NO_SIGN_IN_BROWSER = "Chrome または Edge が必要です。";

function candidates(bundled: string): string[] {
  const env = process.env;
  if (process.platform === "darwin") {
    return [
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
      "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
      bundled,
    ];
  }
  if (process.platform === "win32") {
    const roots = [env["ProgramFiles"], env["ProgramFiles(x86)"], env["LOCALAPPDATA"]];
    return [
      ...["Google\\Chrome\\Application\\chrome.exe", "Microsoft\\Edge\\Application\\msedge.exe"]
        .flatMap((file) => roots.map((root) => (root ? NodePath.join(root, file) : "")))
        .filter(Boolean),
      bundled,
    ];
  }
  return [
    "/usr/bin/google-chrome",
    "/usr/bin/google-chrome-stable",
    "/usr/bin/microsoft-edge",
    bundled,
  ];
}

async function firstExisting(files: ReadonlyArray<string>) {
  for (const file of files) {
    if (
      await NodeFSP.access(file).then(
        () => true,
        () => false,
      )
    )
      return file;
  }
  return undefined;
}

async function freePort() {
  const server = NodeNet.createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as NodeNet.AddressInfo;
  await new Promise((resolve) => server.close(resolve));
  return port;
}

/**
 * Google は自動操作中のブラウザのサインインを拒否する。普通のブラウザとして起動し、
 * サインインが終わるまでは接続せず、ページの URL だけを見て待つ。
 */
export async function openSignInBrowser(
  directory: string,
  url: string,
  signedIn: (url: URL) => boolean,
  signal: AbortSignal,
) {
  const { chromium } = requirePlaywright("playwright-core") as typeof import("playwright-core");
  const executable = await firstExisting(candidates(chromium.executablePath()));
  if (!executable) throw new Error(NO_SIGN_IN_BROWSER);
  await NodeFSP.mkdir(directory, { recursive: true });
  // 0 番を渡すと Chrome が navigator.webdriver を立てるので、空きポートを自分で選ぶ。
  const port = await freePort();
  const endpoint = `http://127.0.0.1:${port}`;
  signal.throwIfAborted();
  const child = NodeChildProcess.spawn(
    executable,
    [
      `--user-data-dir=${directory}`,
      `--remote-debugging-port=${port}`,
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-background-mode",
      "--disk-cache-size=10485760",
      // あとで画面なしの Playwright が同じ Cookie を読めるように、保存方式をそろえる。
      "--password-store=basic",
      "--use-mock-keychain",
      url,
    ],
    { stdio: "ignore" },
  );
  let exited = false;
  const exit = new Promise<void>((resolve) => {
    const done = () => {
      exited = true;
      resolve();
    };
    child.once("exit", done);
    child.once("error", done);
  });
  const kill = () => void child.kill();
  signal.addEventListener("abort", kill, { once: true });
  try {
    const deadline = AbortSignal.any([signal, AbortSignal.timeout(180_000)]);
    let opened = false;
    for (;;) {
      deadline.throwIfAborted();
      // 画面のない環境では、ページが出る前に終了する。
      if (exited)
        throw new Error(opened ? "サインインの前にブラウザが閉じられました。" : NO_SIGN_IN_BROWSER);
      const targets = await fetch(`${endpoint}/json/list`, { signal: deadline })
        .then((response) => response.json() as Promise<{ type: string; url: string }[]>)
        .catch(() => undefined);
      // macOS はウィンドウを閉じてもプロセスが残るので、ページがなくなったことでも中断とみなす。
      if (targets?.some((target) => target.type === "page")) opened = true;
      else if (targets && opened) throw new Error("サインインの前にブラウザが閉じられました。");
      if (
        targets?.some(
          (target) =>
            target.type === "page" && URL.canParse(target.url) && signedIn(new URL(target.url)),
        )
      )
        break;
      await NodeTimersPromises.setTimeout(500, undefined, { signal: deadline });
    }
    const browser = await chromium.connectOverCDP(endpoint);
    const context = browser.contexts()[0];
    const page = context?.pages().find((candidate) => signedIn(new URL(candidate.url())));
    if (!context || !page) throw new Error("サインインしたページが見つかりません。");
    return {
      page,
      close: async () => {
        signal.removeEventListener("abort", kill);
        // 強制終了すると Cookie が保存されないので、ブラウザ自身に閉じさせる。
        const session = await browser.newBrowserCDPSession().catch(() => undefined);
        await session?.send("Browser.close").catch(() => {});
        await Promise.race([
          exit,
          NodeTimersPromises.setTimeout(10_000, undefined, { ref: false }),
        ]);
        if (!exited) kill();
      },
    };
  } catch (error) {
    signal.removeEventListener("abort", kill);
    kill();
    await exit;
    throw error;
  }
}

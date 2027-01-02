// Build dependencies stay on the packaging Mac. Electron signs the staged Mach-O files.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeOS from "node:os";
import * as NodeUtil from "node:util";
import { sources } from "../../../packages/provider-geminidock/src/vendor/geminidock.ts";
import { bridge } from "../../../packages/provider-geminidock/src/bridge.ts";

const {
  values: { output },
} = NodeUtil.parseArgs({ options: { output: { type: "string" } } });
if (!output) throw new Error("Missing --output");
const work = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "k3-geminidock-"));
const run = (exe, args) =>
  NodeChildProcess.execFileSync(exe, args, { cwd: work, stdio: "inherit" });
try {
  for (const [name, source] of Object.entries(sources)) {
    NodeFS.writeFileSync(
      NodePath.join(work, name === "gemini-app-run" ? "geminidock_cli.py" : name),
      source,
    );
  }
  NodeFS.writeFileSync(NodePath.join(work, "agent.py"), bridge);
  // A host Homebrew Python may target only the build machine's macOS release.
  // Freeze a portable arm64 interpreter even when packaging on newer macOS.
  run("python3", ["-m", "venv", "tools"]);
  run("tools/bin/python3", [
    "-m",
    "pip",
    "install",
    "--disable-pip-version-check",
    "--only-binary=:all:",
    "uv==0.11.26",
  ]);
  const uv = NodePath.join(work, "tools/bin/uv");
  run(uv, ["venv", "--managed-python", "--python", "cpython-3.12.13-macos-aarch64-none", "venv"]);
  const python = NodePath.join(work, "venv/bin/python3");
  run(uv, ["pip", "install", "--python", python, "--only-binary", ":all:", "pyinstaller==6.22.3"]);
  run(python, [
    "-m",
    "PyInstaller",
    "--log-level",
    "WARN",
    "--onedir",
    "--target-arch",
    "arm64",
    "--name",
    "k3-geminidock",
    "agent.py",
  ]);
  const dist = NodePath.join(work, "dist/k3-geminidock");
  run("xcrun", [
    "swiftc",
    "-O",
    "-target",
    "arm64-apple-macos15.0",
    "-framework",
    "Cocoa",
    "-framework",
    "ApplicationServices",
    "ax_helper.swift",
    "-o",
    NodePath.join(dist, "gemini-ax-helper"),
  ]);
  NodeFS.copyFileSync(
    NodePath.join(work, "LICENSE"),
    NodePath.join(dist, "GeminiDock-LICENSE.txt"),
  );
  run(python, [
    "-c",
    "import pathlib,sysconfig,shutil; shutil.copyfile(pathlib.Path(sysconfig.get_path('stdlib')) / 'LICENSE.txt','dist/k3-geminidock/Python-LICENSE.txt')",
  ]);
  NodeFS.cpSync(dist, output, { recursive: true, verbatimSymlinks: true });
} finally {
  NodeFS.rmSync(work, { recursive: true, force: true });
}

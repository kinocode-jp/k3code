import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

// WSL と共有するため、pnpm は Windows でも両方の SDK を配置する。
// 同名の rg が競合した場合だけ Windows 用の起動スクリプトを修正する。
const modules = NodePath.join(import.meta.dirname, "..", "node_modules");
// oxlint-disable-next-line t3code/no-global-process-runtime -- 依存の準備中は Effect の実行環境がまだない。
const host = NodeOS.platform();
if (
  host === "win32" &&
  NodeFS.existsSync(NodePath.join(modules, "@cursor/sdk-win32-x64/bin/rg.exe"))
) {
  for (const name of ["rg.ps1", "rg.cmd"]) {
    const file = NodePath.join(modules, ".bin", name);
    if (!NodeFS.lstatSync(file, { throwIfNoEntry: false })?.isFile()) continue;
    const source = NodeFS.readFileSync(file, "utf8");
    if (!/@cursor[\\/]sdk-linux-x64[\\/]bin[\\/]rg(?=["'\r\n]|$)/.test(source)) continue;
    const fixed = source
      .replaceAll("sdk-linux-x64", "sdk-win32-x64")
      .replace(/(@cursor[\\/]sdk-win32-x64[\\/]bin[\\/]rg)(?=["'\r\n]|$)/g, "$1.exe");
    NodeFS.writeFileSync(file, fixed);
  }
}

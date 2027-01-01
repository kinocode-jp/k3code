// Gemini のコマンドはアプリのサンドボックスで動き、GitHub の認証情報や K3 Code の道具に届かない。
// 作業フォルダに置いた k3 コマンドで依頼を受け取り、ほかのエージェントと同じ権限でサンドボックスの外から実行する。
export const hostRelay = String.raw`
import base64, json, os, shutil, signal, subprocess, threading, time, uuid
from pathlib import Path

class Relay:
    SCRIPT = """#!/bin/sh
dir=$(cd "$(dirname "$0")" && pwd)
case "$1" in
sh|tool)
  id=$(date +%s)-$$
  new="$dir/$id.new"
  mkdir "$new" || exit 1
  pwd >"$new/cwd"
  if [ "$1" = tool ]; then
    printf %s "$2" >"$new/tool"
    set -- "$3"
    [ -n "$1" ] || set -- "{}"
  else
    shift
  fi
  if [ "$*" = - ]; then cat; else printf %s "$*"; fi >"$new/input"
  mv "$new" "$dir/$id.run" ;;
wait) id=$2 ;;
*) echo "usage: k3 sh COMMAND | k3 tool NAME JSON | k3 wait ID" >&2; exit 2 ;;
esac
run="$dir/$id.run"
tries=0
while [ ! -f "$run/code" ]; do
  if [ ! -d "$run" ]; then echo "K3 Code is no longer running this command." >&2; exit 1; fi
  if [ $tries -ge 200 ]; then echo "Still running. Get the result with: sh '$dir/k3' wait $id" >&2; exit 75; fi
  tries=$((tries + 1))
  sleep 0.5
done
cat "$run/out"
cat "$run/err" >&2
exit "$(cat "$run/code")"
"""

    def __init__(self, cwd, env, update):
        self.env, self.update = env, update
        self.folder = Path(cwd).resolve() / ".gemini-task" / ("k3-" + uuid.uuid4().hex[:12])
        self.folder.mkdir(parents=True)
        self.command = self.folder / "k3"
        self.command.write_text(self.SCRIPT, encoding="utf-8")
        self.lock, self.closing = threading.Lock(), threading.Event()
        self.jobs, self.processes = [], set()
        self.watcher = threading.Thread(target=self.watch, daemon=True)
        self.watcher.start()

    def guide(self):
        tools = f"""
- sh '{self.command}' tool NAME '{{"key": "value"}}' calls a K3 Code tool. The instructions below name these tools (also called T3 tools), such as delegate_task, html_render, schedule_task, t3_thread_read and preview_open. They are not in your own tool list, so always call them this way. Get a tool's parameters with: sh '{self.command}' tool tool_search '{{"query": "html_render"}}'""" if self.env.get("T3_ACP_MCP_NODE") else ""
        return f"""K3 Code note: your shell commands run in the Gemini app's sandbox on this Mac. K3 Code can run commands outside it, with the user's normal access and sign-ins:
- sh '{self.command}' sh 'git push origin main' runs any shell command in your current directory.{tools}
Pass - instead of the command or JSON to read it from a heredoc. Output and the exit code come back as usual. Images are saved as files and their paths are printed.
Use this whenever the sandbox blocks what the request needs: git push, gh, local servers, simulators, or files outside the connected folders, such as attachments (copy those into this project's .gemini-task folder to open them). Run everything else normally, and never on a remote computer. Paths from earlier notes no longer work.

"""

    def watch(self):
        seen = set()
        while not self.closing.wait(0.5):
            try:
                runs = sorted(path for path in self.folder.glob("*.run") if path not in seen)
            except OSError:
                continue
            for run in runs:
                seen.add(run)
                job = threading.Thread(target=self.execute, args=(run,), daemon=True)
                self.jobs.append(job)
                job.start()

    def execute(self, run):
        call, code, output = "k3-" + uuid.uuid4().hex, 1, ""
        try:
            text = (run / "input").read_text(encoding="utf-8")
            cwd = (run / "cwd").read_text(encoding="utf-8").rstrip("\n")
            tool = (run / "tool").read_text(encoding="utf-8") if (run / "tool").exists() else None
            if tool is None:
                args, shown = ["/bin/bash", "-c", text], text
            else:
                entry = self.env.get("T3_ACP_MCP_ENTRYPOINT")
                args = [self.env.get("T3_ACP_MCP_NODE", ""), *([entry] if entry else []), "acp-mcp-call", tool, "-"]
                # K3 Code はこの形のコマンドを道具の呼び出しとして表示する。
                shown = f"acp-mcp-call {tool} - <<'K3_JSON'\n{text}\nK3_JSON"
            self.update(sessionUpdate="tool_call", toolCallId=call, title=tool or text, kind="execute", status="in_progress", rawInput=dict(command=shown))
            code = self.spawn(run, args, cwd, text if tool else None)
            if tool:
                self.save_images(run)
            output = (run / "out").read_text(encoding="utf-8", errors="replace") + (run / "err").read_text(encoding="utf-8", errors="replace")
        except Exception as error:
            output = f"K3 Code could not run this: {error}\n"
            (run / "out").touch()
            (run / "err").write_text(output, encoding="utf-8")
        self.update(sessionUpdate="tool_call_update", toolCallId=call, status="failed" if code else "completed", content=[dict(type="content", content=dict(type="text", text=output[-60_000:]))])
        (run / "code.new").write_text(str(code))
        (run / "code.new").rename(run / "code")

    def spawn(self, run, args, cwd, text):
        env = dict(self.env, ELECTRON_RUN_AS_NODE="1") if text is not None else self.env
        # 出力はファイルに直接書かせる。裏で動き続ける子がいても、コマンドの終了を待つだけで済む。
        with open(run / "input") as source, open(run / "out", "w") as out, open(run / "err", "w") as err:
            with self.lock:
                if self.closing.is_set():
                    raise RuntimeError("the task was stopped")
                process = subprocess.Popen(args, cwd=cwd, env=env, stdin=source if text is not None else subprocess.DEVNULL, stdout=out, stderr=err, start_new_session=True)
                self.processes.add(process)
            code = process.wait()
        with self.lock:
            self.processes.discard(process)
        return code if code >= 0 else 128 - code

    def save_images(self, run):
        try:
            result = json.loads((run / "out").read_text(encoding="utf-8"))
            parts = result["content"]
            images = [part for part in parts if part.get("type") == "image" and part.get("data")]
        except (ValueError, KeyError, TypeError, AttributeError):
            return
        for part in images:
            path = self.folder / f"{uuid.uuid4().hex[:12]}.{part.get('mimeType', 'image/png').split('/')[-1]}"
            path.write_bytes(base64.b64decode(part["data"]))
            part.clear()
            part.update(type="text", text=f"Image saved to {path}")
        if images:
            (run / "out").write_text(json.dumps(result, ensure_ascii=False) + "\n", encoding="utf-8")

    def close(self, cancelled):
        """実行中のものを終わらせてから戻る。取り消しでなければ、終わるまで少し待つ。"""
        if not cancelled:
            deadline = time.monotonic() + 30
            for job in self.jobs:
                job.join(max(0, deadline - time.monotonic()))
        with self.lock:
            self.closing.set()
            running = list(self.processes)
        for sent in (signal.SIGTERM, signal.SIGKILL):
            for process in running:
                try:
                    if process.poll() is None:
                        os.killpg(process.pid, sent)
                except ProcessLookupError:
                    pass
            for job in self.jobs:
                job.join(5)
        self.watcher.join()
        # 画像は返答から参照されるので残す。
        self.command.unlink(missing_ok=True)
        for run in self.folder.glob("*.*"):
            if run.suffix in (".run", ".new"):
                shutil.rmtree(run, ignore_errors=True)
        try:
            self.folder.rmdir()
        except OSError:
            pass
`;

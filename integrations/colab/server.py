# /// script
# requires-python = ">=3.13,<3.14"
# dependencies = ["google-colab-cli==0.8.1", "mcp==1.30.0", "filelock==4.6.1", "psutil==7.2.2"]
# ///
"""K3 Code から Google Colab の単発ジョブを実行する stdio MCP サーバー。"""

import json
import ntpath
import os
import re
import subprocess
import sys
import tempfile
import time
import webbrowser
from pathlib import Path
from typing import Literal
from uuid import uuid4

import psutil
from filelock import FileLock, Timeout

ROOT = Path(os.environ["K3_COLAB_HOME"]).resolve()
JOBS = ROOT / "jobs"
INPUT = ROOT / "input"
PYTHON = [sys.executable, "-I", "-X", "utf8", "-u"]
CLI = [*PYTHON, "-m", "colab_cli.cli"]
GPU = Literal["T4", "L4", "G4", "A100", "H100"]
AUTH = "Google の認証が必要です。PC の端末で colab usage を実行し、認証コードは端末だけに入力してください。"


def job_dir(job_id: str) -> Path:
    path = JOBS / job_id
    if (
        not re.fullmatch(r"k3-[0-9a-f]{16}", job_id)
        or not path.is_dir()
        or path.resolve().parent != JOBS
    ):
        raise ValueError("該当するジョブがありません。")
    return path


def filenames(names: list[str]) -> list[str]:
    if len(names) > 32 or len({name.casefold() for name in names}) != len(names):
        raise ValueError("ファイル名は重複なしで最大32件です。")
    for name in names:
        if (
            not re.fullmatch(r"[\w][\w .-]{0,119}", name)
            or name.endswith((" ", "."))
            or ntpath.isreserved(name)
        ):
            raise ValueError("フォルダーを含まないファイル名を指定してください。")
    return names


def input_file(name: str) -> Path:
    path = INPUT / name
    if not path.is_file() or path.resolve().parent != INPUT:
        raise ValueError(f"入力ファイルを {INPUT} に置いてください。")
    return path


def safe_output(text: str) -> str:
    # CLI の転送エラーにはホスト名のない URL やエンコードされた認証情報も含まれる。
    text = re.sub(
        r"(?im)^.*(?:token(?:\x22|')?\s*(?:[=:]|%)|authorization|bearer |cookie|client_secret|code_verifier|[?&]code=).*$",
        "［認証情報を含む行を省略］",
        text,
    )
    return re.sub(r"https?://\S+", "［URL省略］", text, flags=re.IGNORECASE)


def scrub_status(state: dict):
    if str(state.get("release", "")).startswith("解放未確認"):
        state["release"] = "解放未確認。colab sessions で確認してください。"
    for key in ("hardware", "log", "error"):
        if isinstance(state.get(key), str):
            state[key] = safe_output(state[key])
    if isinstance(state.get("download_errors"), dict):
        for name, error in state["download_errors"].items():
            if isinstance(error, str):
                state["download_errors"][name] = safe_output(error)


def save(path: Path, state: dict):
    scrub_status(state)
    tmp = path / "status.tmp"
    tmp.write_text(json.dumps(state, ensure_ascii=False), encoding="utf-8")
    tmp.replace(path / "status.json")


def read(path: Path) -> dict:
    state = json.loads((path / "status.json").read_text(encoding="utf-8"))
    if (
        not isinstance(state, dict)
        or state.get("job_id") != path.name
        or not all(
            isinstance(state.get(key), str) and state[key] for key in ("gpu", "status", "release")
        )
    ):
        raise ValueError("ジョブの状態ファイルが不正です。")
    scrub_status(state)
    return state


class Cancelled(Exception):
    pass


class AllocationRefused(RuntimeError):
    pass


def command(path: Path, *args: str, limit: float = 90, cancellable: bool = False) -> str:
    if limit <= 0:
        raise TimeoutError("ジョブの制限時間を超えました。")
    end = time.monotonic() + limit
    with (
        tempfile.TemporaryFile(dir=path) as log,
        subprocess.Popen(
            [*CLI, *args],
            cwd=path,
            stdin=subprocess.DEVNULL,
            stdout=log,
            stderr=subprocess.STDOUT,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            env={**os.environ, "TEMP": str(path), "TMP": str(path)},
        ) as proc,
    ):
        try:
            while proc.poll() is None:
                if cancellable and (path / "cancel").exists():
                    raise Cancelled
                left = end - time.monotonic()
                if left <= 0:
                    raise TimeoutError(f"colab {args[0]} が時間切れになりました。")
                try:
                    proc.wait(timeout=min(1, left) if cancellable else left)
                except subprocess.TimeoutExpired:
                    continue
        finally:
            if proc.poll() is None:
                # Windows の仮想環境では python.exe が子プロセスに処理を渡す。
                try:
                    for child in psutil.Process(proc.pid).children(recursive=True):
                        child.kill()
                except psutil.NoSuchProcess:
                    pass
                proc.kill()
        offset = max(0, log.tell() - 4096)
        log.seek(offset)
        if offset:
            log.readline(4096)
        output = log.read().decode("utf-8", errors="replace").strip()
    if proc.returncode:
        if args[0] != "exec" and (
            "accounts.google.com/" in output or "Enter the authorization code" in output
        ):
            raise RuntimeError(AUTH)
        if args[0] == "new" and (
            "[colab] Allocation refused (precondition failed)" in output
            or "[colab] Backend rejected accelerator" in output
        ):
            raise AllocationRefused("Colab が GPU の割り当てを拒否しました。")
        detail = "\n" + safe_output(output) if args[0] == "exec" else ""
        raise RuntimeError(f"colab {args[0]} 失敗 ({proc.returncode}){detail}")
    return safe_output(output) if args[0] in ("exec", "usage") else ""


def colab_usage() -> dict[str, str]:
    """GPU を起動せず Google Colab の認証状態、残り計算ユニット、時間あたりの消費量と稼働数を確認します。"""
    info = command(ROOT, "usage", limit=45)
    info = (
        info.replace("Current balance:", "残高")
        .replace("compute units", "CU")
        .replace("Usage rate:", "消費速度")
        .replace("/hr", "/時間")
        .replace("Active assignments:", "稼働中の割り当て数")
    )
    return {"usage": info, "input_dir": str(INPUT), "jobs_dir": str(JOBS)}


def release(path: Path, state: dict):
    try:
        command(path, "stop", "-s", path.name)
        state["release"] = "解放済み"
    except (OSError, RuntimeError, psutil.Error):
        state["release"] = "解放未確認。colab sessions で確認してください。"
    save(path, state)


def collect_outputs(path: Path, state: dict, deadline: float):
    pending = state["outputs"]
    if not pending:
        return
    state["status"] = "成果物回収中"
    failures = state["download_errors"] = {}
    save(path, state)
    for attempt in range(2):
        for index, name in enumerate(pending):
            if (path / "cancel").exists():
                raise Cancelled
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                for skipped in pending[index:]:
                    failures.setdefault(skipped, "制限時間内に回収できませんでした。")
                return
            # 他に回収すべきファイルがない場合は大きな転送に残り時間をすべて使える。
            slots = len(pending) - index + (1 if attempt == 0 and failures else 0)
            dest = path / "output" / name
            try:
                with tempfile.TemporaryDirectory(dir=path, ignore_cleanup_errors=True) as tmp:
                    partial = Path(tmp) / name
                    command(
                        path,
                        "download",
                        "-s",
                        path.name,
                        f"/content/{name}",
                        str(partial),
                        limit=remaining / slots,
                        cancellable=True,
                    )
                    partial.replace(dest)
                state["files"].append(str(dest))
                failures.pop(name, None)
            except (OSError, RuntimeError, psutil.Error) as exc:
                failures[name] = str(exc)
            save(path, state)
        if not failures:
            del state["download_errors"]
            return
        pending = list(failures)


def work(path: Path):
    with FileLock(path / "worker.lock", timeout=0):
        state = read(path)
        session = ["-s", path.name]
        deadline = time.monotonic() + state["minutes"] * 60
        gpu = state["gpu"]

        def step(label, *args):
            if (path / "cancel").exists():
                raise Cancelled
            state["status"] = label
            save(path, state)
            return command(path, *args, limit=deadline - time.monotonic(), cancellable=True)

        try:
            if (path / "cancel").exists():
                raise Cancelled
            state.update(status="GPU 確保中", release="未確認")
            save(path, state)
            shape = [] if gpu in ("T4", "L4") else ["--high-mem"]
            command(path, "new", *session, "--gpu", gpu, *shape, limit=180)
            state["release"] = "稼働中"
            probe = path / "check.py"
            card_name = "RTX PRO 6000" if gpu == "G4" else gpu
            probe.write_text(
                "import subprocess, psutil\n"
                "card = subprocess.check_output(['nvidia-smi', '--query-gpu=name', '--format=csv,noheader'], text=True).strip()\n"
                "ram = psutil.virtual_memory().total / 10**9\n"
                "print(card, round(ram, 1), 'GB RAM')\n"
                f"if {card_name!r} not in card or ram < {0 if gpu == 'T4' else 50}: raise RuntimeError('GPU または RAM が条件外です')\n",
                encoding="utf-8",
            )
            state["hardware"] = step("GPU 確認中", "exec", *session, "-f", str(probe))
            for name in state["inputs"]:
                step("入力転送中", "upload", *session, str(input_file(name)), f"/content/{name}")
            try:
                state["log"] = step(
                    "実行中", "exec", *session, "--timeout", "0", "-f", str(path / "job.py")
                )
            except (OSError, RuntimeError, psutil.Error) as exc:
                state["error"] = str(exc)
            collect_outputs(path, state, deadline)
            if state.get("download_errors"):
                state.setdefault(
                    "error", "回収できなかった成果物: " + "、".join(state["download_errors"])
                )
            state["status"] = "失敗" if "error" in state else "完了"
        except Cancelled:
            state["status"] = "中止"
        except AllocationRefused as exc:
            state.update(status="失敗", release="未起動", error=str(exc))
        except (OSError, RuntimeError, ValueError, psutil.Error) as exc:
            state.update(status="失敗", error=str(exc))
        finally:
            if state["release"] != "未起動":
                release(path, state)
            else:
                save(path, state)


def colab_run(
    code: str,
    gpu: GPU = "L4",
    inputs: list[str] | None = None,
    outputs: list[str] | None = None,
    minutes: int = 60,
) -> dict[str, object]:
    """計算ユニットを消費する Colab ジョブを開始します。利用者が許可した Python コードと input_dir 内の指定ファイルだけを送ります。inputs と outputs は /content 直下のファイル名です。機密情報は送らないでください。実行後に成果物を回収して GPU を解放します。進捗は colab_status で確認できます。"""
    if not code.strip() or len(code) > 500_000 or not 5 <= minutes <= 720:
        raise ValueError("Python コードは1〜50万文字、制限時間は5〜720分で指定してください。")
    compile(code, "job.py", "exec")
    for name in filenames(inputs or []):
        input_file(name)
    filenames(outputs or [])
    colab_usage()
    path = JOBS / ("k3-" + uuid4().hex[:16])
    path.mkdir()
    (path / "output").mkdir()
    (path / "job.py").write_text(code, encoding="utf-8")
    state = {
        "job_id": path.name,
        "status": "起動待ち",
        "gpu": gpu,
        "minutes": minutes,
        "inputs": inputs or [],
        "outputs": outputs or [],
        "files": [],
        "release": "未起動",
    }
    save(path, state)
    try:
        subprocess.Popen(
            [*PYTHON, str(Path(__file__).resolve()), path.name],
            cwd=path,
            stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            start_new_session=os.name != "nt",
        )
    except OSError as exc:
        save(path, {**state, "status": "起動失敗", "error": str(exc)})
        raise
    return state


def snapshot(path: Path) -> dict:
    state = read(path)
    if state["release"] in ("未確認", "稼働中"):
        try:
            with FileLock(path / "worker.lock", timeout=0):
                state = read(path)
                if state["release"] in ("未確認", "稼働中"):
                    state["status"] = "実行プロセスが終了しました。colab_stop で解放してください。"
        except Timeout:
            pass
    return state


def colab_status(job_id: str | None = None) -> dict[str, object]:
    """ID 指定で進捗・実行ログ末尾・成果物の保存先・GPU 解放状況を取得します。省略時は実行中・解放未確認の全件と終了した直近20件を表示します。"""
    if job_id is not None:
        return snapshot(job_dir(job_id))
    active = []
    finished = []
    for entry in JOBS.glob("k3-*"):
        try:
            path = job_dir(entry.name)
            modified = (path / "status.json").stat().st_mtime_ns
            state = snapshot(path)
        except (OSError, ValueError, RecursionError):
            continue
        job = {key: state[key] for key in ("job_id", "gpu", "status", "release")}
        if state["status"] == "起動待ち" or state["release"] not in ("未起動", "解放済み"):
            active.append((modified, job))
        else:
            finished.append((modified, job))
    for group in (active, finished):
        group.sort(key=lambda row: row[0], reverse=True)
    return {"jobs": [job for _, job in active + finished[:20]]}


def colab_stop(job_id: str) -> dict[str, object]:
    """指定した K3 Code ジョブだけを中止します。解放未確認なら再度停止を試みます。解放完了は colab_status で確認してください。"""
    path = job_dir(job_id)
    (path / "cancel").touch()
    try:
        with FileLock(path / "worker.lock", timeout=0):
            state = read(path)
            if state["status"] == "起動待ち":
                state["status"] = "中止"
                save(path, state)
            elif state["release"] not in ("未起動", "解放済み"):
                if state["release"] in ("未確認", "稼働中"):
                    state["status"] = "中止"
                release(path, state)
            return state
    except Timeout:
        return {"job_id": job_id, "status": "中止要求済み"}


def dashboard(action: str) -> dict:
    if action.startswith("stop:"):
        colab_stop(action.removeprefix("stop:"))
    jobs = []
    for job in colab_status()["jobs"]:
        status = job["status"]
        released = job["release"]
        phase = {
            "完了": "done",
            "中止": "cancelled",
            "失敗": "failed",
            "起動失敗": "failed",
        }.get(status, "running")
        if (JOBS / job["job_id"] / "cancel").exists() and phase == "running":
            phase = "stopping"
        if released.startswith("解放未確認") or status.startswith("実行プロセス"):
            phase = "unknown"
        jobs.append({"id": job["job_id"], "gpu": job["gpu"], "phase": phase})
    result = {"jobs": jobs, "account": None, "status": "error"}
    try:
        raw = command(ROOT, "usage", limit=45)
        values = re.search(
            r"Current balance: ([\d.]+) compute units\s+Usage rate: ([\d.]+)/hr\s+Active assignments: (\d+)",
            raw,
        )
        if values:
            result.update(
                status="ready",
                account={
                    "balance": float(values[1]),
                    "rate": float(values[2]),
                    "active": int(values[3]),
                },
            )
    except (OSError, RuntimeError) as exc:
        if str(exc) == AUTH:
            result["status"] = "signIn"
            if action == "login" and os.name == "nt":
                subprocess.Popen(
                    [*PYTHON, str(Path(__file__).resolve()), "--interactive"],
                    creationflags=subprocess.CREATE_NEW_CONSOLE,
                )
    return result


def interactive_login():
    """認証 URL を自動でブラウザに開き、認証コードの貼り付けだけで Colab サインインを完了させる。"""
    with open("CONIN$", "r", encoding="utf-8", errors="replace") as source, open(
        "CONOUT$", "w", encoding="utf-8", errors="replace"
    ) as target:
        target.write("Google Colab のサインインを開始しています...\n")
        target.flush()
        proc = subprocess.Popen(
            [*CLI, "usage"],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            encoding="utf-8",
            errors="replace",
            bufsize=1,
        )
        try:
            opened = False
            buffer = ""
            assert proc.stdout is not None
            while True:
                ch = proc.stdout.read(1)
                if not ch:
                    break
                target.write(ch)
                target.flush()
                buffer += ch
                if not opened:
                    match = re.search(
                        r"(https://accounts\.google\.com/o/oauth2/auth\?[^\s]+)\s", buffer
                    )
                    if match:
                        opened = True
                        try:
                            webbrowser.open(match.group(1))
                        except Exception:
                            pass
                if buffer.endswith("Enter the authorization code:"):
                    if opened:
                        target.write(
                            "\n[K3 Code] ブラウザで Google の認証画面を自動で開きました。\n"
                            "1. ブラウザでアカウントを選び「許可」を押してください。\n"
                            "2. 表示された認証コードをコピーし、下に貼り付けて Enter を押してください。\n"
                            "認証コード: "
                        )
                        target.flush()
                    code = source.readline()
                    if proc.stdin is not None:
                        proc.stdin.write(code)
                        proc.stdin.flush()
                        proc.stdin.close()
                    buffer = ""
            exit_code = proc.wait()
            if exit_code == 0:
                target.write(
                    "\n[K3 Code] Google Colab のサインインが完了しました。K3 Code に戻って「接続を確認」を押してください。\n"
                )
            else:
                target.write(
                    "\n[K3 Code] サインインを完了できませんでした。もう一度お試しください。\n"
                )
            target.flush()
            time.sleep(2)
        except KeyboardInterrupt:
            pass
        finally:
            if proc.poll() is None:
                try:
                    for child in psutil.Process(proc.pid).children(recursive=True):
                        child.kill()
                except psutil.NoSuchProcess:
                    pass
                proc.kill()


if __name__ == "__main__":
    for directory in (INPUT, JOBS):
        directory.mkdir(parents=True, exist_ok=True)
    if sys.argv[1:2] == ["--dashboard"]:
        print(json.dumps(dashboard(sys.argv[2])))
    elif sys.argv[1:] == ["--interactive"]:
        interactive_login()
    elif len(sys.argv) == 2:
        work(job_dir(sys.argv[1]))
    else:
        from mcp.server.fastmcp import FastMCP

        server = FastMCP("colab-gpu")
        for tool in (colab_usage, colab_run, colab_status, colab_stop):
            server.tool()(tool)
        server.run(transport="stdio")

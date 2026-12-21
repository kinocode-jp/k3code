# /// script
# requires-python = ">=3.13,<3.14"
# dependencies = ["google-colab-cli==0.8.1", "mcp==1.30.0", "filelock==4.6.1", "psutil==7.2.2", "google-auth-oauthlib==1.6.0", "keyring==25.7.0", "requests==2.34.2"]
# ///
"""K3 Code から Google Colab の単発ジョブを実行する stdio MCP サーバー。"""

import json
import hashlib
import ntpath
import os
import re
import subprocess
import sys
import tempfile
import time
from contextlib import contextmanager
from contextvars import ContextVar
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
DIRECT = os.environ.get("K3_COLAB_STORAGE") == "upload"
DRIVE_FOLDER = os.environ.get("K3_COLAB_DRIVE_FOLDER", "K3 Colab")
DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.file"
DRIVE_API = "https://www.googleapis.com/drive/v3/files"
DRIVE_KEY = hashlib.sha256(str(Path(__file__).resolve()).encode()).hexdigest()
CHUNK = 8 * 1024 * 1024


COLAB_SERVICE = "K3 Code Colab"


def drive_auth(action):
    import keyring

    colab = action in ("login", "disconnectColab")
    service = COLAB_SERVICE if colab else "K3 Code Colab Drive"
    if action in ("disconnectDrive", "disconnectColab"):
        if keyring.get_password(service, DRIVE_KEY):
            keyring.delete_password(service, DRIVE_KEY)
        return "signIn"
    if action in ("connectDrive", "login"):
        from google_auth_oauthlib.flow import InstalledAppFlow

        client = json.loads(sys.stdin.readline())
        if not client:
            return "missing"
        scopes = [DRIVE_SCOPE]
        if colab:
            from colab_cli.auth import PUBLIC_SCOPES
            scopes = [scope for scope in PUBLIC_SCOPES if scope != DRIVE_SCOPE]
        flow = InstalledAppFlow.from_client_config({"installed": {
            **client,
            "auth_uri": "https://accounts.google.com/o/oauth2/v2/auth",
            "token_uri": "https://oauth2.googleapis.com/token",
        }}, scopes, autogenerate_code_verifier=True)
        creds = flow.run_local_server(
            host="127.0.0.1", port=0, timeout_seconds=180, prompt="consent",
            authorization_prompt_message=None,
            success_message="Google の認証が完了しました。K3 Code に戻ってください。",
        )
        if not creds.refresh_token or (creds.granted_scopes and not set(scopes).issubset(creds.granted_scopes)):
            return "error"
        keyring.set_password(service, DRIVE_KEY, creds.to_json(strip=["token", "expiry"]))
    return "ready" if keyring.get_password(service, DRIVE_KEY) else "signIn"


def drive_connected():
    try:
        return drive_auth("check") == "ready"
    except Exception:
        return False


def drive_session():
    import keyring
    from google.oauth2.credentials import Credentials
    from google.auth.transport.requests import AuthorizedSession

    raw = keyring.get_password("K3 Code Colab Drive", DRIVE_KEY)
    if not raw:
        raise RuntimeError("Google ドライブへの接続が必要です。")
    return AuthorizedSession(Credentials.from_authorized_user_info(json.loads(raw), [DRIVE_SCOPE]))


def drive_folder(session, name, parent):
    mime = "application/vnd.google-apps.folder"
    escaped = name.replace("\\", "\\\\").replace("'", "\\'")
    query = f"name = '{escaped}' and '{parent}' in parents and mimeType = '{mime}' and trashed = false"
    response = session.get(DRIVE_API, params={"q": query, "fields": "files(id)"}, timeout=30)
    response.raise_for_status()
    folders = response.json()["files"]
    if len(folders) > 1:
        raise ValueError("同名の保存先が複数あります。")
    if folders:
        return folders[0]["id"]
    response = session.post(DRIVE_API, json={"name": name, "mimeType": mime, "parents": [parent]}, timeout=30)
    response.raise_for_status()
    return response.json()["id"]


def drive_file(session, file, parent, file_id):
    from requests import ConnectionError, Timeout as RequestTimeout
    from urllib.parse import urlsplit

    size = file.stat().st_size
    metadata = {"name": file.name, "parents": [parent], "id": file_id}
    if not size:
        response = session.post(DRIVE_API, json=metadata, timeout=30)
        response.raise_for_status()
        return
    start = session.post("https://www.googleapis.com/upload/drive/v3/files",
                         params={"uploadType": "resumable"}, json=metadata,
                         headers={"X-Upload-Content-Length": str(size)}, timeout=30)
    start.raise_for_status()
    url = start.headers["Location"]
    parsed = urlsplit(url)
    if parsed.scheme != "https" or parsed.netloc != "www.googleapis.com":
        raise ValueError("転送先が不正です。")
    offset, failures, probe = 0, 0, False
    with file.open("rb") as stream:
        while failures < 5:
            stream.seek(offset)
            chunk = b"" if probe else stream.read(CHUNK)
            if not chunk and not probe:
                raise ValueError("転送中にファイルが変更されました。")
            span = "*" if probe else f"{offset}-{offset + len(chunk) - 1}"
            try:
                result = session.put(url, data=chunk, allow_redirects=False, timeout=120,
                                     headers={"Content-Range": f"bytes {span}/{size}"})
                if result.status_code in (200, 201):
                    return
                if result.status_code == 308:
                    end = result.headers.get("Range")
                    next_byte = int(end.split("-")[-1]) + 1 if end else 0
                    if not offset <= next_byte <= size:
                        raise ValueError("転送位置が不正です。")
                    if next_byte > offset:
                        failures = 0
                    elif not probe:
                        failures += 1
                    offset, probe = next_byte, False
                    continue
                if result.status_code < 500 and result.status_code != 429:
                    raise RuntimeError("転送に失敗しました。")
            except (ConnectionError, RequestTimeout):
                pass
            time.sleep(2 ** failures)
            failures += 1
            probe = True
    raise RuntimeError("再試行の上限に達しました。")


def drive_owner(session):
    response = session.get("https://www.googleapis.com/drive/v3/about",
                           params={"fields": "user(permissionId)"}, timeout=30)
    response.raise_for_status()
    owner = response.json()["user"]["permissionId"]
    if not owner:
        raise ValueError("Drive アカウントを確認できません。")
    return owner


def upload_outputs(path, state):
    state["upload"] = "sending"
    save(path, state)
    try:
        with drive_session() as session:
            if drive_owner(session) != state.get("drive_owner"):
                raise RuntimeError("ジョブ開始時の Drive アカウントに接続してください。")
            with FileLock(ROOT / "drive.lock", timeout=90):
                parent = drive_folder(session, state["drive_folder"], "root")
                folder = drive_folder(session, path.name, parent)
            state["drive_url"] = "https://drive.google.com/drive/folders/" + folder
            ids = state.setdefault("drive_ids", {})
            for name in filenames([Path(f).name for f in state["files"]]):
                file = path / "output" / name
                if file.resolve() != file or not file.is_file() or name not in state["outputs"]:
                    raise ValueError("保存対象が不正です。")
                if name in ids:
                    if not re.fullmatch(r"[\w-]+", ids[name]):
                        raise ValueError("ファイル ID が不正です。")
                    current = session.get(DRIVE_API + "/" + ids[name], params={"fields": "parents,size"}, timeout=30)
                    if current.status_code == 200:
                        info = current.json()
                        if folder in info.get("parents", []) and int(info.get("size", -1)) == file.stat().st_size:
                            continue
                        raise ValueError("保存先が一致しません。")
                    if current.status_code != 404:
                        current.raise_for_status()
                else:
                    generated = session.get(DRIVE_API + "/generateIds", params={"count": 1}, timeout=30)
                    generated.raise_for_status()
                    ids[name] = generated.json()["ids"][0]
                    save(path, state)
                drive_file(session, file, folder, ids[name])
        state["upload"] = "saved"
    except Exception:
        # 例外には再開用 URL や認証情報が含まれることがある。
        state["upload"] = "failed"
    save(path, state)
AUTH = "K3 Code の Colab 設定で Google にサインインしてください。"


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


def colab_token():
    import keyring

    try:
        return keyring.get_password(COLAB_SERVICE, DRIVE_KEY)
    except keyring.errors.NoKeyringError:
        return None


# GPU 確保後の再認証や解除で、解放時のアカウントが変わらないようにする。
_worker_auth = ContextVar("worker_auth")


@contextmanager
def worker_auth():
    token = _worker_auth.set(colab_token())
    try:
        yield _worker_auth.get()
    finally:
        _worker_auth.reset(token)


def auth_id(raw):
    return hashlib.sha256(raw.encode()).hexdigest() if raw else "cli"


@contextmanager
def cli_environment():
    try:
        raw = _worker_auth.get()
    except LookupError:
        raw = colab_token()
    if not raw:
        # 既存の CLI サインインも引き続き利用できる。
        yield CLI, {}
        return
    # CLI の ADC はファイルを要求する。同期対象のジョブフォルダーには置かない。
    with tempfile.TemporaryDirectory(prefix="k3-colab-auth-") as private:
        auth = Path(private) / "credentials.json"
        auth.write_text(json.dumps({**json.loads(raw), "type": "authorized_user"}), encoding="utf-8")
        yield [*CLI, "--auth=adc"], {"GOOGLE_APPLICATION_CREDENTIALS": str(auth)}


def command(path: Path, *args: str, limit: float = 90, cancellable: bool = False) -> str:
    if limit <= 0:
        raise TimeoutError("ジョブの制限時間を超えました。")
    end = time.monotonic() + limit
    with (
        cli_environment() as (cli, auth_env),
        tempfile.TemporaryFile(dir=path) as log,
        subprocess.Popen(
            [*cli, *args],
            cwd=path,
            stdin=subprocess.DEVNULL,
            stdout=log,
            stderr=subprocess.STDOUT,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            env={**os.environ, **auth_env, "TEMP": str(path), "TMP": str(path)},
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
            "No valid default credentials" in output or "accounts.google.com/" in output or "Enter the authorization code" in output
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
    with FileLock(path / "worker.lock", timeout=0), worker_auth() as raw:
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
            if state.get("colab_auth", auth_id(raw)) != auth_id(raw):
                raise RuntimeError(AUTH)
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
        if DIRECT and state.get("drive_folder") and state["files"] and state["status"] != "中止":
            if state["release"] == "解放済み":
                upload_outputs(path, state)
            else:
                state["upload"] = "failed"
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
    drive = {}
    if DIRECT:
        with drive_session() as session:
            drive = {"drive_folder": DRIVE_FOLDER, "drive_owner": drive_owner(session)}
    with worker_auth() as raw:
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
        "colab_auth": auth_id(raw),
        **drive,
    }
    save(path, state)
    try:
        start_worker(path)
    except OSError as exc:
        save(path, {**state, "status": "起動失敗", "error": str(exc)})
        raise
    return state


def start_worker(path, *flags):
    subprocess.Popen(
        [*PYTHON, str(Path(__file__).resolve()), *flags, path.name],
        cwd=path,
        stdin=subprocess.DEVNULL,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        start_new_session=os.name != "nt",
    )


def retry_upload(path):
    with FileLock(path / "worker.lock", timeout=0):
        state = read(path)
        if DIRECT and state["release"] == "解放済み" and state.get("upload") in ("failed", "sending") and state.get("drive_folder") == DRIVE_FOLDER:
            upload_outputs(path, state)


def snapshot(path: Path) -> dict:
    state = read(path)
    if state.get("upload") == "sending":
        try:
            with FileLock(path / "worker.lock", timeout=0):
                state = read(path)
                if state.get("upload") == "sending":
                    state["upload"] = "failed"
        except Timeout:
            pass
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
        if "upload" in state:
            job["upload"] = state["upload"]
            job["driveFolder"] = state.get("drive_folder")
        if state.get("upload") in ("sending", "failed") or state["status"] == "起動待ち" or state["release"] not in ("未起動", "解放済み"):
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
    if DIRECT and action.startswith("retryDrive:"):
        path = job_dir(action.removeprefix("retryDrive:"))
        if read(path)["release"] == "解放済み":
            start_worker(path, "--retry-drive")
    jobs = []
    # 直近の失敗が多くても、稼働中の GPU と解放未確認のジョブを先に返す。
    def priority(job):
        if job["release"] not in ("解放済み", "未起動") or job["status"] == "起動待ち":
            return 0
        if job.get("upload") == "failed":
            return 1 if job.get("driveFolder") == DRIVE_FOLDER else 2
        return 3

    remaining = 30_000
    for job in sorted(colab_status()["jobs"], key=priority):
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
        item = {"id": job["job_id"], "gpu": job["gpu"], "phase": phase}
        if "upload" in job:
            item["upload"] = job["upload"]
            if job["upload"] == "failed" and isinstance(job.get("driveFolder"), str):
                item["driveFolder"] = job["driveFolder"]
            if released == "解放済み" and action == "retryDrive:" + job["job_id"] and job.get("driveFolder") == DRIVE_FOLDER and job["upload"] == "failed":
                item["upload"] = "sending"
        size = len(json.dumps(item)) + 2
        if size <= remaining:
            jobs.append(item)
            remaining -= size
    result = {"jobs": jobs, "account": None, "status": "error"}
    if action in ("login", "disconnectColab"):
        try:
            auth = drive_auth(action)
            if auth in ("missing", "error"):
                return {**result, "status": "signIn", "colabSignInError": auth}
        except Exception:
            return {**result, "status": "signIn", "colabSignInError": "error"}
    if colab_token():
        result["colabConnected"] = True
    if DIRECT or action == "disconnectDrive" or drive_connected():
        try:
            result["drive"] = drive_auth("check" if action in ("login", "disconnectColab") else action)
        except Exception:
            result["drive"] = "error"
    try:
        # 初回は CLI のモジュール読み込みだけで 1 分近くかかるホストがある。
        raw = command(ROOT, "usage", limit=180)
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
    return result


if __name__ == "__main__":
    for directory in (INPUT, JOBS):
        directory.mkdir(parents=True, exist_ok=True)
    if sys.argv[1:2] == ["--dashboard"]:
        print(json.dumps(dashboard(sys.argv[2])))
    elif sys.argv[1:2] == ["--retry-drive"]:
        retry_upload(job_dir(sys.argv[2]))
    elif len(sys.argv) == 2:
        work(job_dir(sys.argv[1]))
    else:
        from mcp.server.fastmcp import FastMCP

        server = FastMCP("colab-gpu")
        for tool in (colab_usage, colab_run, colab_status, colab_stop):
            server.tool()(tool)
        server.run(transport="stdio")

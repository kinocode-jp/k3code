import { appModels, defaultModel } from "./models.ts";
import { hostRelay } from "./relay.ts";

// Inline so packaged desktop and headless servers use the same ACP stdio entry.
// Python runs isolated (-I). Only the trusted installation directory is imported.
export const bridge = String.raw`
import json, os, queue, signal, subprocess, sys, threading, time, uuid
from pathlib import Path

frozen = getattr(sys, "frozen", False)
root = Path(sys.executable).parent if frozen else Path(sys.argv[1])
# Never resolve a second installation or inherit a CLI/helper override.
cli = Path(sys.executable) if frozen else root / "gemini-app-run"
os.environ["GEMINI_APP_RUN_BIN"] = str(cli)
if frozen:
    # The MCP runner starts this same executable with CLI arguments for each task.
    os.environ["GEMINI_APP_RUN_HELPER_BIN"] = str(root / "gemini-ax-helper")
    if len(sys.argv) > 1:
        import geminidock_cli
        sys.exit(geminidock_cli.main())
else:
    os.environ.pop("GEMINI_APP_RUN_HELPER_BIN", None)
    sys.path.insert(0, str(root))
os.environ["GEMINI_APP_RUN_ALLOW_FOLDER_MENU"] = "1"
os.environ["GEMINI_APP_RUN_ALLOW_OPEN_PANEL"] = "0"
# 途中で止まるたびに続きを頼む回数の合計。長い作業を既定の 12 回で打ち切らない。
os.environ["GEMINI_APP_RUN_MAX_TOTAL_CONTINUE"] = "200"
import mcp_server as dock
${hostRelay}
# 外側で動かすコマンドにだけ渡す。Gemini を操作する部品には引き継がない。
host_env = json.loads(os.environ.pop("K3_HOST_ENV", "null"))

# 子プロセスに引き継がせると、依頼を横取りされたり起動が止まったりする。
stdin = os.fdopen(os.dup(0), encoding="utf-8")
os.dup2(os.open(os.devnull, os.O_RDONLY), 0)

DEFAULT_MODEL = "${defaultModel}"
MODELS = ${JSON.stringify([defaultModel, ...appModels])}

emitting = threading.Lock()

def emit(**fields):
    with emitting:
        print(json.dumps(dict(jsonrpc="2.0", **fields)), flush=True)

def call(name, **args):
    response = dock.handle_request(dict(id=1, method="tools/call", params=dict(name=name, arguments=args)))
    if "error" in response:
        raise ValueError(response["error"]["message"])
    result = response["result"]
    text = result["content"][0]["text"]
    if result.get("isError"):
        raise ValueError(text)
    return json.loads(text)

def say(text):
    emit(method="session/update",params=dict(sessionId=session,update=dict(sessionUpdate="agent_message_chunk",content=dict(type="text",text=text))))

def notice(text, detail=""):
    # 画面側が英語の文を見て翻訳する（client-runtime の systemNoticeText）。
    extra = dict(description=detail) if detail else dict()
    emit(method="session/update",params=dict(sessionId=session,update=dict(sessionUpdate="notice",severity="warning",title=text,**extra)))

def update(**fields):
    emit(method="session/update",params=dict(sessionId=session,update=fields))

def close_relay():
    global relay
    if relay:
        relay.close(cancelled.is_set() or closed.is_set())
        relay = None

def ask(card, details, choices):
    # K3 Code の「対応待ち」に出す。答えは read_requests が受け取る。
    global asking
    asking = "confirm-" + str(uuid.uuid4())
    emit(id=asking,method="elicitation/create",params=dict(sessionId=session,mode="form",
        message=card.split("\n")[0] + ("\n\n" + details if details else ""),
        requestedSchema=dict(type="object",required=["answer"],properties=dict(answer=dict(type="string",title="Gemini",enum=choices)))))

def withdraw():
    # Mac の Gemini で先に答えた場合など、もう答える必要のない確認を下げる。
    global asking
    if asking:
        emit(method="_geminidock/confirmation_withdrawn",params=dict(requestId=asking))
        asking = None

def without_marker(text):
    lines = text.rstrip().split("\n")
    return "\n".join(lines[:-1] if lines[-1].strip("\x60*_ \t\r") == "DONE" else lines).strip()

def hide_task_files():
    # Gemini との受け渡し用のファイルを、プロジェクトの Git の変更に出さない。
    ignore = Path.cwd() / ".gemini-task" / ".gitignore"
    try:
        ignore.parent.mkdir(exist_ok=True)
        if not ignore.exists():
            ignore.write_bytes(b"*\n")
    except OSError:
        pass

def stop(task):
    # SIGTERM を受けた実行役が、Gemini の会話を止めてから終了する。
    if task.get("status") in RUNNING and task.get("pid"):
        try:
            os.kill(int(task["pid"]), signal.SIGTERM)
        except ProcessLookupError:
            pass

RUNNING = ("running", "queued", "dispatching")

def prompt(params):
    global asking, backup_noted, relay
    if params["sessionId"] != session or not session:
        raise ValueError("Unknown GeminiDock session")
    blocks = params["prompt"]
    if any(b["type"] != "text" for b in blocks):
        raise ValueError("GeminiDock supports text prompts only")
    text = "\n".join(b["text"] for b in blocks)
    # A pool conversation can be leased to another thread between turns.
    # Carry only this ACP session's context instead of pinning a stale conv_id.
    brief = ("Previous messages (context only):\n" + history[-32000:] + "\nCurrent request:\n" if history else "") + text
    # Compile before dispatch so first use cannot exhaust the MCP task-id probe.
    if not (root / "gemini-ax-helper").is_file():
        if frozen:
            raise ValueError("Missing GeminiDock helper. Reinstall K3 Code.")
        check = subprocess.run([sys.executable, "-I", str(cli), "check"], capture_output=True, text=True, timeout=180)
        if check.returncode:
            raise ValueError("Check Xcode Command Line Tools and Accessibility on the Mac. " + check.stderr[-1200:])
    if cancelled.is_set():
        return history, "cancelled"
    hide_task_files()
    if host_env:
        relay = Relay(Path.cwd(), host_env, update)
        brief = relay.guide() + brief
    # 分単位。成果が出続けている間は、部品がこの 3 倍（24 時間）まで延ばす。
    task = call("dispatch", timeout=480, dir=str(Path.cwd()), brief_text=brief, background=True, **(dict() if model == DEFAULT_MODEL else dict(model=model)))
    task_id, shown, stopping, signalled = task.get("task_id"), "", 0, False
    # asked は今のカード、answered は答えたときの読み取り時刻。読み直されるまでは古いカードとみなす。
    # failed は答えが届かなかったカード。読み直しても残っているときだけ Mac を開くよう知らせる。
    asked, answered, failed = None, None, None
    while task.get("status") in RUNNING:
        if not task_id:
            raise ValueError("GeminiDock did not report a task. Check the Gemini app before retrying.")
        if closed.is_set():
            sys.exit(0)
        if cancelled.is_set() and not stopping:
            stopping = time.monotonic()
        # 送信の途中で止めると、依頼だけが Gemini に残ることがある。送信が済むのを少し待つ。
        if stopping and not signalled and (task["status"] == "running" or time.monotonic() - stopping > 25):
            signalled = True
            stop(task)
        (closed if stopping else cancelled).wait(1 if stopping else 2)
        task = call("status", task_id=task_id)
        if not stopping and task.get("status") in RUNNING:
            # 同じ確認のお知らせは繰り返さない。別の確認に変わったら知らせ直す。
            card = task.get("attention_text") or ""
            details = task.get("attention_details") or ""
            choices = task.get("attention_choices") or []
            read_at = task.get("attention_read_at")
            if not task.get("needs_attention"):
                withdraw()
                asked, answered, failed = None, None, None
            elif (asked is None or (card and (card, details) != asked)) and (answered is None or read_at != answered):
                withdraw()
                asked = (card, details)
                readable = card and choices and len(set(choices)) == len(choices)
                if failed == asked or not readable:
                    notice(OPEN_GEMINI, card)
                failed = None
                if readable:
                    ask(card, details, choices)
            reply = replies.pop(asking, None) if asking else None
            if reply is not None:
                asking = None
                choice = (reply.get("content") or {}).get("answer") if reply.get("action") == "accept" else None
                if choice not in choices:
                    notice(OPEN_GEMINI, card)
                else:
                    if not call("answer", task_id=task_id, card=card, details=details, choice=choice).get("answered"):
                        failed = (card, details)
                    asked, answered = None, read_at
        # 最後の行は書きかけか終わりの印かもしれないので、次の行が来るまで出さない。
        ready = without_marker((task.get("result") or "").rpartition("\n")[0])
        if not stopping and len(ready) > len(shown) and ready.startswith(shown):
            say(ready[len(shown):])
            shown = ready
    if stopping and task.get("status") != "done":
        if signalled and task.get("stop_verified") is not True:
            notice("Could not confirm that Gemini stopped. Check Gemini on the Mac.")
        return (history + "\nUser: " + text + "\nAssistant (stopped): " + shown)[-32000:], "cancelled"
    if task.get("status") != "done":
        detail = task.get("error") or task.get("message") or "GeminiDock task failed"
        code = task.get("exit_code")
        raise ValueError(f"(exit {code}) {detail}" if code else detail)
    answer = without_marker(task["result"])
    if not answer:
        raise ValueError("Empty GeminiDock result")
    # Gemini が途中の文を書き直した場合は、つなげずに完成版を出し直す。
    rest = answer[len(shown):] if answer.startswith(shown) else "\n\n---\n\n" + answer
    if rest:
        say(rest)
    if task.get("backup_skipped") and not backup_noted:
        backup_noted = True
        notice("Gemini ran this task without a backup. To undo its changes, use your own copy, such as Git.")
    return (history + "\nUser: " + text + "\nAssistant: " + answer)[-32000:], "end_turn"

OPEN_GEMINI = "Gemini is waiting for your confirmation. Open Gemini on the Mac."
asking, replies = None, {}
session, history, model = None, "", DEFAULT_MODEL
backup_noted = False
relay = None
requests, cancelled, closed = queue.Queue(), threading.Event(), threading.Event()

def read_requests():
    # 依頼の実行中も停止を受け取れるよう、読み取りだけを別に動かす。
    for line in stdin:
        request = json.loads(line)
        if request.get("method") == "session/cancel":
            cancelled.set()
        elif "method" not in request:
            replies[request.get("id")] = request.get("result") or {}
        elif "id" in request:
            if request["method"] == "session/prompt":
                cancelled.clear()
            requests.put(request)
    closed.set()
    cancelled.set()
    requests.put(None)

threading.Thread(target=read_requests, daemon=True).start()
while (request := requests.get()) is not None:
    method, params = request["method"], request.get("params", {})
    try:
        if method == "initialize":
            result = dict(protocolVersion=1,agentCapabilities={},authMethods=[])
        elif method == "session/new":
            session, history, model, backup_noted = str(uuid.uuid4()), "", DEFAULT_MODEL, False
            result = dict(sessionId=session,models=dict(currentModelId=model,availableModels=[dict(modelId=m,name=m) for m in MODELS]))
        elif method == "session/set_model":
            if params["sessionId"] != session or params["modelId"] not in MODELS:
                emit(id=request["id"],error=dict(code=-32602,message="Unknown GeminiDock model"))
                continue
            model, result = params["modelId"], dict()
        elif method == "session/prompt":
            try:
                history, reason = prompt(params)
            finally:
                withdraw()
                close_relay()
            result = dict(stopReason=reason)
        else:
            emit(id=request["id"],error=dict(code=-32601,message="Method not found"))
            continue
        emit(id=request["id"],result=result)
    except Exception as error:
        # -32000 は ACP の「サインインが必要」専用。使うと本当の理由が隠れる。
        emit(id=request["id"],error=dict(code=-32603,message=str(error)))
`;

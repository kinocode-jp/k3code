// Inline so packaged desktop and headless servers use the same ACP stdio entry.
// Python runs isolated (-I). Only the trusted installation directory is imported.
export const bridge = String.raw`
import json, os, subprocess, sys, uuid, time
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
import mcp_server as dock

def emit(**fields):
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

def prompt(params):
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
    task = call("dispatch", dir=str(Path.cwd()), brief_text=brief, background=True)
    deadline = time.monotonic() + 930
    while task.get("status") in ("running", "queued", "dispatching"):
        if not task.get("task_id") or time.monotonic() >= deadline:
            raise ValueError("Check GeminiDock before retrying. Task " + str(task.get("task_id")))
        time.sleep(2)
        task = call("status", task_id=task["task_id"])
    if task.get("status") != "done":
        raise ValueError(task.get("error") or task.get("message") or "GeminiDock task failed")
    answer = task["result"].rstrip().removesuffix("\nDONE").strip()
    if not answer:
        raise ValueError("Empty GeminiDock result")
    emit(method="session/update",params=dict(sessionId=session,update=dict(sessionUpdate="agent_message_chunk",content=dict(type="text",text=answer))))
    return (history + "\nUser: " + text + "\nAssistant: " + answer)[-32000:]

session, history = None, ""
for line in sys.stdin:
    request = json.loads(line)
    if "id" not in request:
        continue
    method, params = request["method"], request.get("params", {})
    try:
        if method == "initialize":
            result = dict(protocolVersion=1,agentCapabilities={},authMethods=[])
        elif method == "session/new":
            session, history = str(uuid.uuid4()), ""
            result = dict(sessionId=session)
        elif method == "session/prompt":
            history = prompt(params)
            result = dict(stopReason="end_turn")
        else:
            emit(id=request["id"],error=dict(code=-32601,message="Method not found"))
            continue
        emit(id=request["id"],result=result)
    except Exception as error:
        emit(id=request["id"],error=dict(code=-32000,message=str(error)))
`;

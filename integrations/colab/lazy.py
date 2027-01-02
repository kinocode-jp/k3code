"""Colab 用の軽量 stdio 入口。ツールを初めて使うまで uv と FastMCP を起動しない。"""

import hashlib
import json
import os
import sys


def fingerprint(script):
    with open(script, "rb") as source:
        return hashlib.sha256(source.read()).hexdigest()


def wire(message):
    return json.dumps(message, separators=(",", ":")).encode() + b"\n"


def prepare(command, target):
    """専用の空ディレクトリで公開情報だけを取得する。認証やジョブ実行は行わない。"""
    import subprocess
    import tempfile

    digest = fingerprint(command[-1])
    with tempfile.TemporaryDirectory() as home, subprocess.Popen(
        command, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
        env={**os.environ, "K3_COLAB_HOME": home},
    ) as proc:
        def ask(method, params):
            proc.stdin.write(wire(dict(jsonrpc="2.0", method=method, id=1, params=params)))
            proc.stdin.flush()
            return json.loads(proc.stdout.readline())["result"]

        hello = ask("initialize", {
            "protocolVersion": "2025-11-25", "capabilities": {},
            "clientInfo": {"name": "k3-colab", "version": "1"},
        })
        proc.stdin.write(wire(dict(jsonrpc="2.0", method="notifications/initialized")))
        responses = {method: ask(method, {}) for method in (
            "tools/list", "resources/list", "resources/templates/list", "prompts/list", "ping",
        )}
        proc.stdin.close()
        if proc.wait(timeout=30) != 0:
            raise RuntimeError("Colab のツール一覧を取得できませんでした")
    if (hello["serverInfo"]["name"] != "colab-gpu" or
            hello["serverInfo"]["version"] != "1.30.0" or
            {tool["name"] for tool in responses["tools/list"]["tools"]} !=
            {"colab_usage", "colab_run", "colab_status", "colab_stop"}):
        raise ValueError("対応する Colab サーバーを指定してください")
    with tempfile.NamedTemporaryFile(dir=os.path.dirname(target), delete=False) as output:
        output.write(wire(dict(digest=digest, hello=hello, responses=responses)))
    try:
        os.replace(output.name, target)
    finally:
        if os.path.exists(output.name):
            os.unlink(output.name)


def forward(command, pending, handshake, source, output):
    """初期化済みなら挨拶だけを再現し、以降は要求・通知・キャンセルを双方向に渡す。"""
    import subprocess
    import threading

    with subprocess.Popen(command, stdin=subprocess.PIPE, stdout=subprocess.PIPE) as proc:
        if handshake:
            proc.stdin.write(handshake[0])
            proc.stdin.flush()
            response = json.loads(proc.stdout.readline())
            if "result" not in response or response.get("id") != json.loads(handshake[0])["id"]:
                raise RuntimeError("Colab の初期化に失敗しました")
            proc.stdin.writelines(handshake[1:])
        proc.stdin.write(pending)
        proc.stdin.flush()

        def pump():
            try:
                with proc.stdin:
                    for line in source:
                        proc.stdin.write(line)
                        proc.stdin.flush()
            except (BrokenPipeError, OSError):
                pass

        # 子が先に終了しても、親の次の入力を待たずに終了する。
        threading.Thread(target=pump, daemon=True).start()
        for line in proc.stdout:
            output.write(line)
            output.flush()
        return proc.wait()


def serve(command, target, source, output):
    try:
        with open(target, "rb") as file:
            catalog = json.load(file)
        if catalog["digest"] != fingerprint(command[-1]):
            return forward(command, b"", [], source, output)
        hello = catalog["hello"]
        responses = catalog["responses"]
    except (OSError, ValueError, KeyError, TypeError):
        return forward(command, b"", [], source, output)

    handshake = []
    for line in source:
        try:
            request = json.loads(line)
        except ValueError:
            return forward(command, line, handshake, source, output)
        method = request.get("method") if isinstance(request, dict) else None
        params = request.get("params", {}) if method else None
        if (not isinstance(method, str) or not isinstance(params, dict)
                or request.get("jsonrpc") != "2.0"):
            return forward(command, line, handshake, source, output)
        if method == "notifications/initialized" and len(handshake) == 1 and "id" not in request:
            handshake.append(line)
            continue
        if "id" not in request:
            return forward(command, line, handshake, source, output)
        if (method == "initialize" and not handshake and
                params.get("protocolVersion") in ("2024-11-05", "2025-03-26", "2025-06-18", "2025-11-25")
                and isinstance(params.get("clientInfo"), dict)
                and isinstance(params.get("capabilities"), dict)):
            handshake.append(line)
            result = {**hello, "protocolVersion": params["protocolVersion"]}
        elif len(handshake) == 2 and method in responses and not params.get("cursor"):
            result = responses[method]
        else:
            return forward(command, line, handshake, source, output)
        output.write(wire(dict(jsonrpc="2.0", id=request["id"], result=result)))
        output.flush()
    return 0


if __name__ == "__main__":
    uv, script = sys.argv[-2:]
    command = [uv, "run", "--no-config", "--no-project", "--script", script]
    target = os.path.abspath(__file__) + ".json"
    if sys.argv[1:2] == ["--prepare"]:
        prepare(command, target)
    else:
        # 一覧は保存済みの内容で答えるため、設定漏れは最初のツール実行まで表に出ない。
        if not os.environ.get("K3_COLAB_HOME"):
            sys.exit("K3_COLAB_HOME を MCP 設定の env に指定してください")
        # 入力スレッドがプロセス終了時に標準入力のバッファをロックしないようにする。
        import io
        source = io.BufferedReader(io.FileIO(sys.stdin.fileno(), "rb", closefd=False))
        sys.exit(serve(command, target, source, sys.stdout.buffer))

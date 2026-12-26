"""実際の計算枠を使わず、ジョブごとの回収・解放と送信範囲を検証する。"""

import io
import json
import os
import posixpath
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import MagicMock, patch

os.environ.setdefault("K3_COLAB_HOME", os.getcwd())
import server
import lazy

run_cli = server.command


class ColabTest(unittest.TestCase):
    def test_discovery_without_worker_and_single_handoff(self):
        with TemporaryDirectory() as root:
            script = Path(root, "colab-gpu.py")
            script.write_text("1")
            catalog = Path(root, "catalog.json")
            tools = {"tools": [{"name": "colab_status"}]}
            catalog.write_bytes(lazy.wire({
                "digest": lazy.fingerprint(script),
                "hello": {"protocolVersion": "2025-11-25"},
                "responses": {"tools/list": tools, "ping": {}},
            }))
            init = lazy.wire({"jsonrpc": "2.0", "id": 0, "method": "initialize", "params": {
                "protocolVersion": "2025-06-18", "clientInfo": {"name": "test", "version": "1"},
                "capabilities": {},
            }})
            ready = lazy.wire({"jsonrpc": "2.0", "method": "notifications/initialized"})
            listing = lazy.wire({"jsonrpc": "2.0", "id": "list", "method": "tools/list"})
            call = lazy.wire({"jsonrpc": "2.0", "id": 0, "method": "tools/call", "params": {
                "name": "colab_status", "arguments": {},
            }})
            discovery = init + ready + listing
            command = ["uv", str(script)]
            output = io.BytesIO()
            with patch.object(lazy, "forward") as forward:
                lazy.serve(command, catalog, io.BytesIO(discovery), output)
                forward.assert_not_called()
                first, second = map(json.loads, output.getvalue().splitlines())
                self.assertEqual(first["result"]["protocolVersion"], "2025-06-18")
                self.assertEqual(second, {"jsonrpc": "2.0", "id": "list", "result": tools})
                source = io.BytesIO(discovery + call)
                lazy.serve(command, catalog, source, output)
                forward.assert_called_once_with(command, call, [init, ready], source, output)
                self.assertEqual(source.read(), b"")
                forward.reset_mock()
                script.write_text("2")
                source = io.BytesIO(discovery)
                lazy.serve(command, catalog, source, output)
                forward.assert_called_once_with(command, b"", [], source, output)
                self.assertEqual(source.read(), discovery)

    def test_browser_login_keeps_colab_separate_from_drive(self):
        import io
        client = {"client_id": "test", "client_secret": "test"}
        with patch.object(server.sys, "stdin", io.StringIO(json.dumps(client))), \
             patch("google_auth_oauthlib.flow.InstalledAppFlow.from_client_config") as create, \
             patch("keyring.set_password") as store, patch("keyring.get_password", return_value="saved"):
            browser = create.return_value.run_local_server
            browser.return_value.granted_scopes = None
            browser.return_value.to_json.return_value = "private"
            self.assertEqual(server.drive_auth("login"), "ready")
            self.assertTrue(create.call_args.kwargs["autogenerate_code_verifier"])
            self.assertNotIn(server.DRIVE_SCOPE, create.call_args.args[1])
            self.assertEqual(browser.call_args.kwargs["host"], "127.0.0.1")
            self.assertEqual(browser.call_args.kwargs["port"], 0)
            store.assert_called_once_with(server.COLAB_SERVICE, server.DRIVE_KEY, "private")

    def test_colab_credentials_are_scoped_to_the_child_process(self):
        with patch.object(server, "colab_token", return_value='{"refresh_token":"test"}'):
            with server.cli_environment() as (args, env):
                self.assertIn("--auth=adc", args)
                file = Path(env["GOOGLE_APPLICATION_CREDENTIALS"])
                self.assertFalse(file.is_relative_to(server.ROOT))
                self.assertEqual(json.loads(file.read_text())["type"], "authorized_user")
            self.assertFalse(file.exists())

    def test_worker_retains_colab_identity_until_release(self):
        with patch.object(server, "colab_token", return_value='{"refresh_token":"A"}') as token:
            with server.worker_auth():
                token.return_value = None
                with server.cli_environment() as (_, env):
                    self.assertEqual(json.loads(Path(env["GOOGLE_APPLICATION_CREDENTIALS"]).read_text())["refresh_token"], "A")
            with server.cli_environment() as (_, env):
                self.assertEqual(env, {})

    def test_drive_resumes_from_confirmed_offset(self):
        from requests import ConnectionError

        session = MagicMock()
        session.post.return_value.headers = {"Location": "https://www.googleapis.com/upload/test"}
        session.put.side_effect = [
            ConnectionError("interrupted"),
            MagicMock(status_code=308, headers={"Range": "bytes=0-1"}),
            MagicMock(status_code=308, headers={"Range": "bytes=0-5"}),
            MagicMock(status_code=200),
        ]
        file = server.INPUT / "test.bin"
        file.write_bytes(b"abcdefgh")
        with patch.object(server, "CHUNK", 4), patch.object(server.time, "sleep"):
            server.drive_file(session, file, "folder", "id")
        self.assertEqual([c.kwargs["data"] for c in session.put.call_args_list],
                         [b"abcd", b"", b"cdef", b"gh"])
        self.assertEqual(session.put.call_args_list[1].kwargs["headers"]["Content-Range"], "bytes */8")
        self.assertTrue(all(not c.kwargs["allow_redirects"] for c in session.put.call_args_list))

    def test_drive_failure_and_retry_after_gpu_release(self):
        with patch.object(server, "DIRECT", True), patch.object(server, "drive_owner", return_value="A") as owner, \
             patch.object(server, "drive_session") as connect, patch.object(server, "drive_folder", return_value="parent"):
            path = self.start()
            session = connect.return_value.__enter__.return_value
            session.get.return_value.json.return_value = {"ids": ["file-id"]}

            def fail(*args):
                self.assertEqual(self.calls[-1][0], "stop")
                raise RuntimeError("private upload URL")

            with patch.object(server, "drive_file", side_effect=fail) as send:
                server.work(path)
                send.assert_called_once()
                self.assertEqual(send.call_args.args[1], path / "output" / "成果物.zip")
            self.assertEqual(server.snapshot(path)["upload"], "failed")
            self.assertNotIn("private upload URL", (path / "status.json").read_text(encoding="utf-8"))
            session.get.return_value.status_code = 404
            with patch.object(server, "drive_file") as send:
                owner.return_value = "B"
                server.retry_upload(path)
                send.assert_not_called()
                owner.return_value = "A"
                with patch.object(server, "start_worker") as worker:
                    report = server.dashboard("retryDrive:" + path.name)
                    worker.assert_called_once_with(path, "--retry-drive")
                    self.assertEqual(report["jobs"][0]["upload"], "sending")
                server.retry_upload(path)
                report = server.dashboard("check")
                self.assertEqual(send.call_args.args[-1], "file-id")
            self.assertEqual(report["jobs"][0]["upload"], "saved")
            self.assertEqual(sum(call[0] == "new" for call in self.calls), 1)

    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name).resolve()
        self.enterContext(
            patch.multiple(server, ROOT=root, JOBS=root / "jobs", INPUT=root / "input")
        )
        server.INPUT.mkdir()
        server.JOBS.mkdir()
        self.enterContext(patch.object(server, "colab_token", return_value=None))
        self.enterContext(patch.object(server, "drive_connected", return_value=False))
        self.calls = []
        self.failure = ""

        def cli(path, *args, **kwargs):
            self.calls.append(args)
            if args[0] == self.failure:
                raise RuntimeError("通信失敗")
            if args[0] == "download":
                Path(args[-1]).write_bytes(b"result")
            return "ok"

        self.enterContext(patch.object(server, "command", side_effect=cli))

    def start(self):
        with patch.object(server.subprocess, "Popen"):
            state = server.colab_run("print(1)", outputs=["成果物.zip"])
        return server.job_dir(state["job_id"])

    def test_retrieve_before_release(self):
        job = self.start()
        server.work(job)
        state = server.colab_status(job.name)
        self.assertEqual(state["status"], "完了")
        self.assertEqual(Path(state["files"][0]).read_bytes(), b"result")
        self.assertEqual(self.calls[-1], ("stop", "-s", job.name))
        self.assertEqual(self.calls[-2][0], "download")

    def test_failed_probe_or_transfer_still_releases_own_gpu(self):
        for failure in ("exec", "download"):
            with self.subTest(failure=failure):
                self.calls.clear()
                self.failure = failure
                job = self.start()
                server.work(job)
                state = server.colab_status(job.name)
                self.assertEqual(state["status"], "失敗")
                self.assertEqual(state["files"], [])
                self.assertEqual(self.calls[-1], ("stop", "-s", job.name))
                if failure == "exec":
                    self.assertNotIn(str(job / "job.py"), [v for args in self.calls for v in args])

    def test_drive_waits_for_confirmed_release(self):
        with patch.object(server, "DIRECT", True), patch.object(server, "drive_session"), \
             patch.object(server, "drive_owner", return_value="A"), patch.object(server, "upload_outputs") as upload:
            job = self.start()
            self.failure = "stop"
            server.work(job)
            self.assertEqual(server.snapshot(job)["upload"], "failed")
            server.retry_upload(job)
            upload.assert_not_called()
            self.failure = ""
            self.assertEqual(server.colab_stop(job.name)["release"], "解放済み")
            server.retry_upload(job)
            upload.assert_called_once()

    def test_retry_failed_release_and_ignore_finished_jobs(self):
        self.failure = "stop"
        job = self.start()
        server.work(job)
        self.assertIn("解放未確認", server.colab_status(job.name)["release"])
        self.failure = ""
        self.assertEqual(server.colab_stop(job.name)["release"], "解放済み")
        self.calls.clear()
        server.colab_stop(job.name)
        self.assertEqual(self.calls, [])

    def test_retries_only_missing_outputs_and_keeps_other_files(self):
        job = self.start()
        server.save(job, {**server.read(job), "outputs": ["missing", "ok", "retry"]})
        cli = server.command.side_effect
        requests = []

        def transfer(path, *args, **kwargs):
            if args[0] == "download":
                name = args[-2].split("/")[-1]
                requests.append(name)
                if name == "missing" or (name == "retry" and requests.count(name) == 1):
                    Path(args[-1]).write_bytes(b"partial")
                    raise RuntimeError("通信失敗")
            return cli(path, *args, **kwargs)

        with patch.object(server, "command", side_effect=transfer):
            server.work(job)
        state = server.read(job)
        self.assertEqual(requests, ["missing", "ok", "retry", "missing", "retry"])
        self.assertEqual(state["status"], "失敗")
        self.assertEqual(state["download_errors"], {"missing": "通信失敗"})
        self.assertEqual([Path(f).name for f in state["files"]], ["ok", "retry"])
        self.assertFalse((job / "output" / "missing").exists())
        self.assertEqual(state["release"], "解放済み")

    def test_transfer_error_does_not_expose_credentials_in_saved_or_returned_status(self):
        job = self.start()
        message = (
            "connection failed: /api/contents/file?authuser=0&colab-runtime-proxy-token=TEST_SECRET"
        )
        cli = server.command.side_effect

        def transfer(path, *args, **kwargs):
            if args[0] == "download":
                with patch.object(
                    server, "CLI", [*server.PYTHON, "-c", f"print({message!r});exit(1)"]
                ):
                    return run_cli(path, *args, **kwargs)
            return cli(path, *args, **kwargs)

        with patch.object(server, "command", side_effect=transfer):
            server.work(job)
        status = job / "status.json"
        self.assertNotIn("TEST_SECRET", status.read_text(encoding="utf-8"))
        state = server.colab_status(job.name)
        self.assertTrue(state["download_errors"])
        status.write_text(
            json.dumps(
                {
                    **state,
                    "error": message,
                    "download_errors": {"a": message},
                    "release": "解放未確認。" + message,
                }
            ),
            encoding="utf-8",
        )
        self.assertNotIn("TEST_SECRET", str(server.colab_status(job.name)))
        self.assertEqual(server.dashboard("check")["jobs"][0]["phase"], "unknown")

    def test_job_output_does_not_override_exit_status_with_auth_failure(self):
        job = self.start()
        with patch.object(
            server, "CLI", [*server.PYTHON, "-c", "print('https://accounts.google.com/')"]
        ):
            self.assertNotIn("accounts.google.com", run_cli(job, "exec"))
        script = "print('https://accounts.google.com/');print('TrainingError');exit(1)"
        with patch.object(server, "CLI", [*server.PYTHON, "-c", script]):
            with self.assertRaisesRegex(RuntimeError, "TrainingError"):
                run_cli(job, "exec")
            with self.assertRaisesRegex(RuntimeError, server.AUTH):
                run_cli(job, "usage")

    def test_failed_script_collects_checkpoint_and_preserves_execution_error(self):
        job = self.start()
        server.save(job, {**server.read(job), "outputs": ["checkpoint", "missing"]})
        cli = server.command.side_effect

        def execute(path, *args, **kwargs):
            if args[-1] == str(job / "job.py"):
                raise RuntimeError("学習エラー")
            if args[0] == "download" and args[-2].endswith("missing"):
                raise RuntimeError("未作成")
            return cli(path, *args, **kwargs)

        with patch.object(server, "command", side_effect=execute):
            server.work(job)
        state = server.read(job)
        self.assertEqual(state["status"], "失敗")
        self.assertEqual(state["error"], "学習エラー")
        self.assertEqual(state["download_errors"], {"missing": "未作成"})
        self.assertEqual(Path(state["files"][0]).read_bytes(), b"result")
        self.assertEqual(self.calls[-1], ("stop", "-s", job.name))

    def test_slow_file_cannot_use_time_reserved_for_the_next_file(self):
        job = self.start()
        server.save(job, {**server.read(job), "minutes": 5, "outputs": ["slow", "ok"]})
        cli = server.command.side_effect
        clock = 0

        def execute(path, *args, **kwargs):
            nonlocal clock
            if args[0] == "download":
                self.assertGreater(kwargs["limit"], 0)
                self.assertLessEqual(clock + kwargs["limit"], 300)
                if args[-2].endswith("slow"):
                    clock += kwargs["limit"]
                    raise TimeoutError("時間切れ")
            return cli(path, *args, **kwargs)

        with (
            patch.object(server, "time") as timer,
            patch.object(server, "command", side_effect=execute),
        ):
            timer.monotonic.side_effect = lambda: clock
            server.work(job)
        state = server.read(job)
        self.assertEqual(state["download_errors"], {"slow": "時間切れ"})
        self.assertEqual([Path(f).name for f in state["files"]], ["ok"])
        self.assertEqual(state["release"], "解放済み")

    def test_dashboard_budget_preserves_gpu_controls(self):
        failed = {"gpu": "L4", "status": "完了", "release": "解放済み", "upload": "failed", "driveFolder": "あ" * 120}
        history = [dict(failed, job_id=f"k3-{i:016x}") for i in range(100)]
        history.append({"job_id": "k3-aaaaaaaaaaaaaaaa", "gpu": "L4", "status": "実行中", "release": "稼働中"})
        with patch.object(server, "colab_status", return_value={"jobs": history}):
            report = server.dashboard("check")
        self.assertLess(len(json.dumps(report)), 32768)
        self.assertEqual(report["jobs"][0]["phase"], "running")
        self.assertEqual(report["jobs"][1]["driveFolder"], "あ" * 120)

    def test_old_jobs_remain_visible_despite_corrupt_or_newer_history(self):
        active, uncertain = self.start(), self.start()
        for job, release in ((active, "稼働中"), (uncertain, "解放未確認")):
            server.save(job, {**server.read(job), "status": "実行中", "release": release})
            os.utime(job / "status.json", (1, 1))
        for _ in range(21):
            job = self.start()
            server.save(job, {**server.read(job), "status": "完了", "release": "解放済み"})
        broken = self.start()
        (broken / "status.json").write_text("{", encoding="utf-8")
        malformed = self.start()
        server.save(malformed, {**server.read(malformed), "gpu": []})
        with server.FileLock(active / "worker.lock"):
            jobs = server.dashboard("check")["jobs"]
        phases = {job["id"]: job["phase"] for job in jobs}
        self.assertEqual(len(phases), 22)
        self.assertEqual(phases[active.name], "running")
        self.assertEqual(phases[uncertain.name], "unknown")
        with self.assertRaises(ValueError):
            server.colab_status(broken.name)

    def test_refusal_does_not_stop_an_unallocated_session_but_timeout_does(self):
        for reason, allocated in ((server.AllocationRefused(), False), (TimeoutError(), True)):
            job = self.start()
            with patch.object(server, "command", side_effect=[reason, "ok"]) as call:
                server.work(job)
            self.assertEqual(call.call_count, 2 if allocated else 1)
            self.assertEqual(server.read(job)["release"], "解放済み" if allocated else "未起動")
            self.assertEqual(server.read(job)["status"], "失敗")

    def test_portable_filenames_on_posix(self):
        with patch.object(server.os, "path", posixpath):
            self.assertEqual(server.filenames(["結果.txt"]), ["結果.txt"])
            with self.assertRaises(ValueError):
                server.filenames(["NUL.txt"])

    def test_dashboard_reports_units_without_exposing_job_logs(self):
        job = self.start()
        server.work(job)
        usage = "Current balance: 124.50 compute units\nUsage rate: 1.25/hr\nActive assignments: 2"
        with patch.object(server, "command", return_value=usage):
            report = server.dashboard("check")
        self.assertEqual(report["account"], {"balance": 124.5, "rate": 1.25, "active": 2})
        self.assertEqual(report["jobs"], [{"id": job.name, "gpu": "L4", "phase": "done"}])
        with patch.object(server, "command", side_effect=RuntimeError(server.AUTH)):
            self.assertEqual(server.dashboard("check")["status"], "signIn")

    def test_cancel_before_allocation(self):
        job = self.start()
        server.colab_stop(job.name)
        server.work(job)
        self.assertEqual(server.colab_status(job.name)["status"], "中止")
        self.assertNotIn("new", [args[0] for args in self.calls])

    def test_no_other_local_files_or_sessions(self):
        for name in ("../a", "C:\\a", "..", "a:b", "NUL", "a/b", "a\\b"):
            with self.assertRaises(ValueError):
                server.colab_run("print(1)", inputs=[name])
        with self.assertRaises(ValueError):
            server.colab_stop("k3-1234567890abcdef")
        self.assertFalse(self.calls)

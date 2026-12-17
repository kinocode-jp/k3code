"""実際の計算枠を使わず、ジョブごとの回収・解放と送信範囲を検証する。"""

import json
import os
import posixpath
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

os.environ.setdefault("K3_COLAB_HOME", os.getcwd())
import server

run_cli = server.command


class ColabTest(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name).resolve()
        self.enterContext(
            patch.multiple(server, ROOT=root, JOBS=root / "jobs", INPUT=root / "input")
        )
        server.INPUT.mkdir()
        server.JOBS.mkdir()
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

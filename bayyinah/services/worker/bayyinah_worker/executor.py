"""Inference executor: a persistent child process supervised by the worker.

Why a child process:
* models stay loaded between jobs (warm), but
* a job that exceeds its time budget, its memory ceiling, or is cancelled can
  be stopped immediately by killing the child - Python threads cannot be
  killed, processes can. The next job gets a fresh child.
"""

from __future__ import annotations

import multiprocessing as mp
import time
import traceback
from collections.abc import Callable
from dataclasses import dataclass
from multiprocessing.connection import Connection
from typing import Any


@dataclass
class ExecResult:
    status: str  # ok | error | timeout | cancelled | memory_limit | crashed
    outputs: list[dict[str, Any]] | None = None
    error_code: str | None = None
    error_message: str | None = None


def _child_main(conn: Connection) -> None:
    from bayyinah_inference.runtime import configure_threads

    from .pipeline import run_payload

    configure_threads()
    while True:
        try:
            msg = conn.recv()
        except EOFError:
            return
        if msg is None:
            return

        def progress(pct: int, stage: str) -> None:
            conn.send(("progress", pct, stage))

        try:
            outputs = run_payload(msg, progress)
            conn.send(("done", outputs))
        except Exception as exc:  # report the class only: messages may contain data
            code = getattr(exc, "code", None) or type(exc).__name__
            conn.send(("error", str(code)[:60], "".join(traceback.format_exception_only(type(exc), exc))[-200:]))


class Executor:
    def __init__(self, memory_limit_mb: int) -> None:
        self.ctx = mp.get_context("spawn")
        self.memory_limit_mb = memory_limit_mb
        self.proc: Any = None
        self.conn: Connection | None = None

    def _ensure(self) -> None:
        if self.proc is not None and self.proc.is_alive():
            return
        parent, child = self.ctx.Pipe()
        self.proc = self.ctx.Process(target=_child_main, args=(child,), daemon=True, name="bayyinah-inference")
        self.proc.start()
        self.conn = parent

    def kill(self) -> None:
        if self.proc is not None and self.proc.is_alive():
            self.proc.kill()
            self.proc.join(timeout=5)
        self.proc = None
        self.conn = None

    def _rss_mb(self) -> float:
        try:
            import psutil

            return psutil.Process(self.proc.pid).memory_info().rss / 1e6
        except Exception:
            return 0.0

    def run(
        self,
        payload: dict[str, Any],
        *,
        timeout_s: float,
        on_progress: Callable[[int, str], bool],
        heartbeat_s: float = 10.0,
    ) -> ExecResult:
        """on_progress returns True when the job was cancelled."""
        self._ensure()
        assert self.conn is not None
        self.conn.send(payload)
        start = last_beat = time.monotonic()
        last_progress: tuple[int, str] = (0, "starting")
        while True:
            if self.conn.poll(1.0):
                try:
                    msg = self.conn.recv()
                except EOFError:
                    self.kill()
                    return ExecResult("crashed", error_code="worker_crashed", error_message="inference process exited")
                if msg[0] == "progress":
                    last_progress = (msg[1], msg[2])
                    if on_progress(*last_progress):
                        self.kill()
                        return ExecResult("cancelled")
                    last_beat = time.monotonic()
                elif msg[0] == "done":
                    return ExecResult("ok", outputs=msg[1])
                elif msg[0] == "error":
                    return ExecResult("error", error_code=msg[1], error_message=msg[2])
            if not self.proc.is_alive():
                self.kill()
                return ExecResult("crashed", error_code="worker_crashed", error_message="inference process exited")
            now = time.monotonic()
            if now - start > timeout_s:
                self.kill()
                return ExecResult("timeout", error_code="timeout", error_message=f"exceeded {int(timeout_s)}s")
            if self.memory_limit_mb and self._rss_mb() > self.memory_limit_mb:
                self.kill()
                return ExecResult("memory_limit", error_code="memory_limit", error_message="memory ceiling exceeded")
            if now - last_beat >= heartbeat_s:
                last_beat = now
                if on_progress(*last_progress):
                    self.kill()
                    return ExecResult("cancelled")


class _Cancelled(Exception):
    pass


class InlineExecutor:
    """Runs the pipeline in the calling process (serverless hosts: no child processes).

    Only suitable for short text/link analyses; media analyses keep the isolated Executor.
    """

    def run(
        self,
        payload: dict[str, Any],
        *,
        timeout_s: float,
        on_progress: Callable[[int, str], bool],
        heartbeat_s: float = 10.0,
    ) -> ExecResult:
        from .pipeline import run_payload

        def progress(pct: int, stage: str) -> None:
            if on_progress(pct, stage):
                raise _Cancelled

        try:
            return ExecResult("ok", outputs=run_payload(payload, progress))
        except _Cancelled:
            return ExecResult("cancelled")
        except Exception as exc:  # report the class only: messages may contain data
            code = getattr(exc, "code", None) or type(exc).__name__
            return ExecResult("error", error_code=str(code)[:60], error_message=type(exc).__name__)

    def kill(self) -> None:
        return None

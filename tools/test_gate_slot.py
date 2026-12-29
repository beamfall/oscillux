#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-only
"""Contract tests for `make gate` taking core's machine-wide gate slot (CORE-1587, CORE-1470).

Runs the real Makefile's `gate` target with stand-in recipes that only record target names:
  - `gate` has no direct prerequisites and runs GATE_CHEAP_CHECKS before queueing for the slot;
  - a red cheap check stops the gate before queueing or starting `gate-body`;
  - without a core checkout the gate says so and runs without the slot;
  - while a fixture holder in another repository holds the slot (private BEAMFALL_GATE_SLOT_DIR),
    `BEAMFALL_GATE_SLOT_NOWAIT=1` fails with GATE_SLOT_BUSY / Error 69 before `gate-body` starts;
  - a waiting `make gate` prints the holder (repository, head, pid, elapsed time) and its queue
    position, does not start `gate-body` while the holder lives, and runs once the slot frees;
  - a gate started under a slot holder re-enters without queueing behind itself.

Slot cases require core's `script/gate-slot.py`; on standalone clones without core they skip.
"""

from __future__ import annotations

import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import time
import unittest


ROOT = Path(__file__).resolve().parents[1]
MAKEFILE = ROOT / "Makefile"
TIMEOUT = 30

FIXTURE_MK = """\
# Loaded after Makefile: replace every gate target with a logging stand-in.
.PHONY: tools/shader/node_modules
$(GATE_CHEAP_CHECKS) $(GATE_BODY):
\t@echo $@ >>"$(GATE_TEST_LOG)"
\t@if [ "$@" = "$(GATE_TEST_FAIL)" ]; then echo "stand-in $@ is red" >&2; exit 1; fi
tools/shader/node_modules:
\t@:
"""

HOLD_SCRIPT = """\
import pathlib
import sys
import time

release = pathlib.Path(sys.argv[1])
while not release.exists():
    time.sleep(0.02)
"""


class GateSlotTests(unittest.TestCase):
    def setUp(self) -> None:
        self.temporary = tempfile.TemporaryDirectory()
        self.directory = Path(self.temporary.name).resolve()
        self.slot_dir = self.directory / "slot"
        self.fixture = self.directory / "fixture.mk"
        self.fixture.write_text(FIXTURE_MK, encoding="utf-8")
        self.hold_script = self.directory / "hold.py"
        self.hold_script.write_text(HOLD_SCRIPT, encoding="utf-8")
        self.processes: list[subprocess.Popen] = []

        self.env = {
            key: value
            for key, value in os.environ.items()
            if key
            not in {
                "BEAMFALL_GATE_SLOT_DIR",
                "BEAMFALL_GATE_SLOT_HELD",
                "BEAMFALL_GATE_SLOT_NOWAIT",
                "MAKEFLAGS",
                "MFLAGS",
                "MAKELEVEL",
                "GNUMAKEFLAGS",
            }
        }
        self.env["BEAMFALL_GATE_SLOT_DIR"] = str(self.slot_dir)

        self.cheap = self.makefile_var("GATE_CHEAP_CHECKS").split()
        self.body = self.makefile_var("GATE_BODY").split()
        self.expected_all = self.cheap + self.body

        core = self.makefile_var("CORE_REPO")
        # Make resolves sibling paths at ROOT, but the holder runs in another repo.
        self.core_repo = (ROOT / core).resolve() if core else None
        self.slot_script = (
            self.core_repo / "script" / "gate-slot.py"
            if self.core_repo is not None
            else None
        )

    def tearDown(self) -> None:
        for process in self.processes:
            if process.poll() is None:
                process.kill()
            process.wait()
            for stream in (process.stdout, process.stderr):
                if stream is not None:
                    stream.close()
        self.temporary.cleanup()

    def makefile_var(self, name: str, env_override: dict[str, str] | None = None) -> str:
        env = dict(self.env)
        if env_override:
            env.update(env_override)
        result = subprocess.run(
            [
                "make",
                "-C",
                str(ROOT),
                "-f",
                str(MAKEFILE),
                "--no-print-directory",
                "-s",
                "-f",
                "-",
                "print",
            ],
            input=f"print:\n\t@echo $({name})\n",
            env=env,
            capture_output=True,
            text=True,
            check=True,
            timeout=TIMEOUT,
        )
        return result.stdout.strip()

    def gate_command(self, log: Path, *extra_args: str) -> list[str]:
        return [
            "make",
            "-C",
            str(ROOT),
            "-f",
            str(MAKEFILE),
            "-f",
            str(self.fixture),
            f"GATE_TEST_LOG={log}",
            *extra_args,
            "gate",
        ]

    def run_gate(
        self,
        log: Path,
        *extra_args: str,
        env_extra: dict[str, str] | None = None,
        unset_keys: tuple[str, ...] = (),
    ) -> subprocess.CompletedProcess[str]:
        log.write_text("", encoding="utf-8")
        env = dict(self.env)
        for key in unset_keys:
            env.pop(key, None)
        if env_extra:
            env.update(env_extra)
        return subprocess.run(
            self.gate_command(log, *extra_args),
            env=env,
            capture_output=True,
            text=True,
            timeout=TIMEOUT,
        )

    def read_log(self, log: Path) -> list[str]:
        if not log.exists():
            return []
        return [line for line in log.read_text(encoding="utf-8").splitlines() if line]

    def body_started(self, log: Path) -> bool:
        body_set = set(self.body)
        return any(target in body_set for target in self.read_log(log))

    def require_slot_script(self) -> tuple[Path, Path]:
        if self.core_repo is None or self.slot_script is None or not self.slot_script.is_file():
            self.skipTest(
                f"no core checkout with script/gate-slot.py (CORE_REPO={self.core_repo})"
            )
        return self.core_repo, self.slot_script

    def make_other_repo(self) -> tuple[Path, str]:
        other = self.directory / "other-repo"
        other.mkdir()
        for args in (
            ("init", "-q", "-b", "main"),
            ("config", "user.email", "gate-test@example.invalid"),
            ("config", "user.name", "Gate Test"),
            ("commit", "-q", "--allow-empty", "-m", "fixture"),
        ):
            subprocess.run(["git", "-C", str(other), *args], check=True, capture_output=True)
        head = subprocess.run(
            ["git", "-C", str(other), "rev-parse", "--short", "HEAD"],
            check=True,
            capture_output=True,
            text=True,
        ).stdout.strip()
        return other, head

    def wait_for(self, condition, description: str) -> None:
        deadline = time.monotonic() + TIMEOUT
        while not condition():
            if time.monotonic() > deadline:
                self.fail(f"timed out waiting for {description}")
            time.sleep(0.05)

    def start_holder(self, slot_script: Path, cwd: Path) -> tuple[subprocess.Popen, Path]:
        release = self.directory / f"release-{len(self.processes)}"
        holder = subprocess.Popen(
            [sys.executable, str(slot_script), "--", sys.executable, str(self.hold_script), str(release)],
            cwd=cwd,
            env=self.env,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
        )
        self.processes.append(holder)

        def is_held() -> bool:
            if holder.poll() is not None:
                _, stderr = holder.communicate()
                self.fail(f"fixture holder exited {holder.returncode}: {stderr.strip()}")
            status = subprocess.run(
                [sys.executable, str(slot_script), "--status"],
                env=self.env,
                capture_output=True,
                text=True,
                timeout=TIMEOUT,
            )
            return status.returncode == 0 and f"held by {cwd} " in status.stdout and f"pid {holder.pid}," in status.stdout

        self.wait_for(is_held, "fixture holder to acquire the slot")
        return holder, release

    def test_holder_exits_before_acquiring_slot(self) -> None:
        script = self.directory / "exiting-holder.py"
        script.write_text("raise SystemExit('fixture startup failed')\n", encoding="utf-8")
        with self.assertRaisesRegex(AssertionError, "fixture holder exited 1: fixture startup failed"):
            self.start_holder(script, self.directory)

    def test_gate_structure_and_order(self) -> None:
        db = subprocess.run(
            ["make", "-C", str(ROOT), "-f", str(MAKEFILE), "-p", "-n", "-f", "-", "noop"],
            input="noop:\n\t@:\n",
            env=self.env,
            capture_output=True,
            text=True,
            timeout=TIMEOUT,
        ).stdout
        gate_lines = [line for line in db.splitlines() if re.match(r"^gate:", line)]
        self.assertEqual(gate_lines, ["gate:"], f"gate must have no direct prerequisites: {gate_lines}")

        body_lines = [line for line in db.splitlines() if re.match(r"^gate-body:", line)]
        self.assertEqual(len(body_lines), 1, f"expected one gate-body rule: {body_lines}")
        body_prereqs = body_lines[0].split(":", 1)[1].split()
        self.assertEqual(body_prereqs, self.body)

        self.assertEqual(self.cheap[:3], ["spdx", "licenses", "fmt"])
        self.assertIn("gate-slot-test", self.cheap)
        self.assertEqual(set(self.cheap) & set(self.body), set())
        for heavy in (
            "clippy",
            "test",
            "targets",
            "msrv",
            "abi-check",
            "bench",
            "test-wasi",
            "shader-test",
            "limiter-check",
            "limiter-hold-check",
        ):
            self.assertIn(heavy, self.body)
            self.assertNotIn(heavy, self.cheap)

    def test_without_core_checkout_runs_without_slot(self) -> None:
        for label, core_arg in (
            ("missing-dir", f"CORE_REPO={self.directory / 'no-core'}"),
            ("empty", "CORE_REPO="),
        ):
            with self.subTest(case=label):
                log = self.directory / f"nocore-{label}.log"
                result = self.run_gate(log, core_arg, unset_keys=("BEAMFALL_SERVER_REPO",))
                self.assertEqual(result.returncode, 0, result.stderr)
                self.assertIn("running without the machine gate slot", result.stderr)
                self.assertEqual(self.read_log(log), self.expected_all)

    def test_red_cheap_check_stops_before_slot_and_body(self) -> None:
        log = self.directory / "red.log"
        result = self.run_gate(
            log,
            f"CORE_REPO={self.directory / 'no-core'}",
            "GATE_TEST_FAIL=licenses",
        )
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(self.read_log(log), ["spdx", "licenses"])
        self.assertFalse(self.body_started(log))

    def test_nowait_refuses_when_slot_held(self) -> None:
        core_repo, slot_script = self.require_slot_script()
        other_repo, other_head = self.make_other_repo()
        holder, release = self.start_holder(slot_script, other_repo)
        try:
            log = self.directory / "nowait.log"
            result = self.run_gate(
                log,
                f"CORE_REPO={core_repo}",
                env_extra={"BEAMFALL_GATE_SLOT_NOWAIT": "1"},
            )
            self.assertNotEqual(result.returncode, 0)
            self.assertIn("Error 69", result.stderr)
            self.assertRegex(
                result.stderr,
                rf"GATE_SLOT_BUSY held by {re.escape(str(other_repo))} "
                rf"\(main @ {re.escape(other_head)}\) pid {holder.pid}, [0-9]+s:",
            )
            self.assertEqual(self.read_log(log), self.cheap)
            self.assertFalse(self.body_started(log))
        finally:
            release.touch()
            holder.wait(timeout=TIMEOUT)

    def test_waits_for_holder_then_runs_body(self) -> None:
        core_repo, slot_script = self.require_slot_script()
        other_repo, other_head = self.make_other_repo()
        holder, release = self.start_holder(slot_script, other_repo)
        log = self.directory / "wait.log"
        log.write_text("", encoding="utf-8")
        err_path = self.directory / "wait.err"

        wait_pattern = re.compile(
            r"waiting for the machine gate slot, queue position 1 of 1; held by "
            rf"{re.escape(str(other_repo))} \(main @ {re.escape(other_head)}\) "
            rf"pid {holder.pid}, [0-9]+s:"
        )
        try:
            with err_path.open("w", encoding="utf-8") as err_file:
                waiter = subprocess.Popen(
                    self.gate_command(log, f"CORE_REPO={core_repo}"),
                    env=self.env,
                    stdout=subprocess.DEVNULL,
                    stderr=err_file,
                )
            self.processes.append(waiter)

            self.wait_for(
                lambda: err_path.exists()
                and bool(wait_pattern.search(err_path.read_text(encoding="utf-8"))),
                "waiting gate to report holder and queue position",
            )
            time.sleep(1.0)
            self.assertIsNone(waiter.poll(), "waiting gate exited before holder freed the slot")
            self.assertFalse(
                self.body_started(log),
                f"gate-body started while fixture holder held the slot: {self.read_log(log)}",
            )

            release.touch()
            self.assertEqual(holder.wait(timeout=TIMEOUT), 0)
            self.assertEqual(waiter.wait(timeout=TIMEOUT), 0, err_path.read_text(encoding="utf-8"))
            self.assertEqual(self.read_log(log), self.expected_all)
        finally:
            release.touch()

    def test_reentry_under_slot_holder_does_not_queue(self) -> None:
        core_repo, slot_script = self.require_slot_script()
        for label, prefix in (
            ("marker", []),
            ("ancestry", ["env", "-u", "BEAMFALL_GATE_SLOT_HELD"]),
        ):
            with self.subTest(found_by=label):
                log = self.directory / f"nested-{label}.log"
                log.write_text("", encoding="utf-8")
                result = subprocess.run(
                    [
                        sys.executable,
                        str(slot_script),
                        "--",
                        *prefix,
                        *self.gate_command(log, f"CORE_REPO={core_repo}"),
                    ],
                    env=self.env,
                    capture_output=True,
                    text=True,
                    timeout=TIMEOUT,
                )
                self.assertEqual(result.returncode, 0, result.stderr)
                self.assertIn("already under the slot held by", result.stderr)
                self.assertEqual(self.read_log(log), self.expected_all)


if __name__ == "__main__":
    unittest.main()

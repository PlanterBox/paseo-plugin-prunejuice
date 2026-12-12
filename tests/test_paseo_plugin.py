"""The Paseo plugin's `prj paper map` hooks (ADR-024): deadline, process-group kill, cleanup (needs node)."""

from __future__ import annotations

import os
import shutil
import subprocess
import textwrap
from pathlib import Path

import pytest

PLUGIN = Path(__file__).resolve().parent.parent / "index.server.ts"
pytestmark = pytest.mark.skipif(shutil.which("node") is None, reason="node is not installed")

DRIVER = """
import contribute from {plugin!r};
const hooks = new Map();
const off = [];
const cleanup = contribute({{ before() {{}}, addHook(n, h) {{ hooks.set(n, h); return () => off.push(n); }} }});
const t = performance.now();
const ms = () => Math.round(performance.now() - t);
const mode = process.argv[2];
if (mode === "deadline") {{
  await hooks.get("worktree.create.after")({{ worktree: {{ path: "/x" }} }});
  console.log(JSON.stringify({{ ms: ms() }}));
}} else {{
  const p = hooks.get("workspace.create.after")({{ workspace: {{ cwd: "/y" }} }});
  await new Promise((r) => setTimeout(r, 400));
  cleanup();
  await p;
  const unsub = off.slice();
  await hooks.get("workspace.create.after")({{ workspace: {{ cwd: "/after" }} }});
  console.log(JSON.stringify({{ ms: ms(), off: unsub }}));
}}
"""


def _run(tmp_path, mode, script=None):
    prj = tmp_path / "prj"
    prj.write_text(
        script
        or textwrap.dedent(f"""\
        #!/bin/sh
        echo "$@" >> {tmp_path}/calls
        trap '' TERM
        echo $$ > {tmp_path}/pid1
        sleep 30 &
        echo $! > {tmp_path}/pid2
        wait
        """)
    )
    prj.chmod(0o755)
    drv = tmp_path / "drv.mjs"
    drv.write_text(DRIVER.format(plugin=str(PLUGIN)))
    r = subprocess.run(
        ["node", str(drv), mode],
        env={**os.environ, "PRJ_BIN": str(prj)},
        capture_output=True,
        text=True,
        timeout=30,
        cwd=tmp_path,
    )
    assert r.returncode == 0, r.stderr
    return r.stdout.strip().splitlines()[-1], tmp_path


def _dead(tmp_path):
    import time

    pids = [int((tmp_path / n).read_text()) for n in ("pid1", "pid2")]
    for _ in range(50):
        alive = []
        for pid in pids:
            try:
                os.kill(pid, 0)
                alive.append(pid)
            except ProcessLookupError:
                pass
        if not alive:
            return True
        time.sleep(0.05)
    return False


def test_plugin_hook_resolves_at_deadline_and_kills_the_process_group(tmp_path):
    import json

    out, _ = _run(tmp_path, "deadline")
    ms = json.loads(out)["ms"]
    assert 4800 <= ms < 6000  # a SIGTERM-proof child does not hold the waiting hook past 5 s
    assert _dead(tmp_path)  # prj and its children are gone: no late write


def test_plugin_cleanup_kills_children_unsubscribes_and_stops_spawning(tmp_path):
    import json

    out, _ = _run(tmp_path, "cleanup")
    d = json.loads(out)
    assert d["ms"] < 3000
    assert sorted(d["off"]) == ["workspace.create.after", "worktree.create.after"]
    assert _dead(tmp_path)
    assert (tmp_path / "calls").read_text().splitlines() == ["paper map --cwd /y"]  # nothing after cleanup


def test_plugin_kills_the_group_when_prj_exits_early(tmp_path):
    """B3b: prj exits at once while its child (paper, waiting on a lock) lives on and writes later."""
    import time

    script = f"""#!/bin/sh
( sleep 1.5; touch {tmp_path}/marker ) &
exit 0
"""
    out, _ = _run(tmp_path, "deadline", script)
    time.sleep(2.5)
    assert not (tmp_path / "marker").exists()  # the orphan was killed with its group, not left to write


def test_plugin_kills_each_group_exactly_once(tmp_path):
    """S8: timeout, cleanup and `close` share one finalizer: one SIGKILL per child, then none."""
    import json

    drv = tmp_path / "count.mjs"
    drv.write_text(
        f"""
import contribute from {str(PLUGIN)!r};
const original = process.kill;
const calls = [];
process.kill = (pid, sig) => {{ calls.push([pid < 0, sig]); return original.call(process, pid, sig); }};
const hooks = new Map();
const cleanup = contribute({{ before() {{}}, addHook(n, h) {{ hooks.set(n, h); return () => {{}}; }} }});
const p = hooks.get("worktree.create.after")({{ worktree: {{ path: "/x" }} }});
await new Promise((r) => setTimeout(r, 300));
cleanup();
await p;
await new Promise((r) => setTimeout(r, 300));  // the child's `close` arrives after cleanup
console.log(JSON.stringify(calls.filter(([g, s]) => s === "SIGKILL")));
"""
    )
    prj = tmp_path / "prj"
    prj.write_text("#!/bin/sh\ntrap '' TERM\nsleep 30 &\nwait\n")
    prj.chmod(0o755)
    r = subprocess.run(
        ["node", str(drv)],
        env={**os.environ, "PRJ_BIN": str(prj)},
        capture_output=True,
        text=True,
        timeout=30,
    )
    assert r.returncode == 0, r.stderr
    assert json.loads(r.stdout.strip().splitlines()[-1]) == [[True, "SIGKILL"]]

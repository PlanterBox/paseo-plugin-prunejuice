import { type ChildProcess, execFile, spawn } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";
import type { PluginServerContext } from "@getpaseo/plugin/server";

// PruneJuice: append `prj hook session-start` output to a new agent's system prompt, and map new
// workspaces and worktrees in paper (`prj paper map`).
// Fail-open by design: any error, timeout or empty output leaves the request unchanged.
// The signalled abort is what the host cleans up when the plugin is reloaded or removed;
// returning it is required, or install fails with "Plugin contribution must return a cleanup function".
export default function contribute(server: PluginServerContext): () => void {
  const prj = process.env.PRJ_BIN || join(homedir(), ".local", "bin", "prj");
  const controller = new AbortController();
  const { signal } = controller;

  server.before("agent.session_open", async ({ request }) => {
    if (request.purpose === "history" || signal.aborted) return;
    const text = await new Promise<string>((done) =>
      execFile(
        prj,
        ["hook", "session-start", "--cwd", request.cwd],
        { timeout: 2000, signal },
        (err, out) => done(err ? "" : String(out).trim()),
      ),
    );
    if (!text) return;
    // The host validates this as string[]; appending must keep it an array.
    return { ...request, appendSystemPrompt: [...(request.appendSystemPrompt ?? []), text] };
  });

  // Map a new checkout in paper (ADR-024): `prj paper map` runs `paper journal map <key> <folder>` there, never
  // creating a journal or replacing a mapping. Fail-open: errors and timeouts are swallowed. Both hooks may
  // fire for the same directory; map is idempotent. `worktree.create.after` blocks creation, so each run has
  // its own 5 s deadline that resolves the hook no matter what the child does: the child is its own process
  // group (detached) and the whole group is SIGKILLed on the deadline and on cleanup.
  // one idempotent finalizer per live child: kills its group once, untracks it, resolves its hook once
  const live = new Map<ChildProcess, () => void>();
  const killGroup = (child: ChildProcess) => {
    try {
      process.kill(-child.pid!, "SIGKILL");
    } catch {
      try {
        child.kill("SIGKILL");
      } catch {}
    }
  };
  const mapCheckout = (path: string | undefined) =>
    new Promise<void>((done) => {
      if (!path || signal.aborted) return done();
      let child: ChildProcess;
      try {
        child = spawn(prj, ["paper", "map", "--cwd", path], { detached: true, stdio: "ignore" });
      } catch {
        return done();
      }
      child.unref();
      let finished = false;
      const finalize = () => {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        killGroup(child); // never untrack a group still alive: prj may exit while paper (its child) runs on
        live.delete(child);
        done();
      };
      const timer = setTimeout(finalize, 5000);
      live.set(child, finalize);
      child.on("error", finalize);
      child.on("close", finalize);
    });
  const unsubscribers = [
    server.addHook("workspace.create.after", async ({ workspace }) => {
      await mapCheckout(workspace?.cwd);
    }),
    server.addHook("worktree.create.after", async ({ worktree }) => {
      if ((worktree as { untrusted?: boolean } | undefined)?.untrusted) return; // not in the 0.16.2 types
      await mapCheckout(worktree?.path);
    }),
  ];

  return () => {
    controller.abort();
    for (const finalize of [...live.values()]) finalize();
    for (const off of unsubscribers) off();
  };
}

import { execFile } from "node:child_process";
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

  // Map a new checkout in paper (ADR-024): `prj paper map` runs `paper use <key> --any-branch` there, never
  // creating a workstream or replacing a mapping. Fail-open: errors and timeouts are swallowed. Both hooks may
  // fire for the same directory; map is idempotent. `worktree.create.after` blocks creation, so it is short.
  const mapCheckout = (path: string | undefined) =>
    new Promise<void>((done) => {
      if (!path || signal.aborted) return done();
      try {
        execFile(prj, ["paper", "map", "--cwd", path], { timeout: 5000, signal }, () => done());
      } catch {
        done();
      }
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
    for (const off of unsubscribers) off();
  };
}

import { execFile } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";
import type { PluginServerContext } from "@getpaseo/plugin/server";

// PruneJuice: append `prj hook session-start` output to a new agent's system prompt.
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

  return () => controller.abort();
}

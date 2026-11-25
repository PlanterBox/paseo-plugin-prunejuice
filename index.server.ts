import { execFile } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";
import type { PluginServerContext } from "@getpaseo/plugin/server";

// PruneJuice: append `prj hook session-start` output to a new agent's system prompt.
// Fail-open by design: any error, timeout or empty output leaves the request unchanged.
export default function contribute(server: PluginServerContext) {
  const prj = process.env.PRJ_BIN || join(homedir(), ".local", "bin", "prj");
  server.before("agent.session_open", async ({ request }) => {
    if (request.purpose === "history") return;
    const text = await new Promise<string>((done) =>
      execFile(prj, ["hook", "session-start", "--cwd", request.cwd], { timeout: 2000 }, (err, out) =>
        done(err ? "" : String(out).trim()),
      ),
    );
    if (!text) return;
    return { ...request, appendSystemPrompt: [request.appendSystemPrompt, text].filter(Boolean).join("\n\n") };
  });
}

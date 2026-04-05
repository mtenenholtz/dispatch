import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

import type { LaunchSpec } from "./types.ts";

const CURRENT_DIR = dirname(fileURLToPath(import.meta.url));
const CODEX_WORKER_PATH = join(CURRENT_DIR, "workers", "codex_worker.ts");

export function listAdapters(): string[] {
  return ["claude", "codex", "shell"];
}

export function createLaunchSpec(agent: string, input: { cwd: string; prompt: string }): LaunchSpec {
  if (agent === "shell") {
    return {
      command: "bash",
      args: ["-lc", input.prompt],
    };
  }

  if (agent === "claude") {
    return {
      command: process.env.DISPATCH_CLAUDE_BIN ?? "claude",
      args: ["--print", input.prompt],
    };
  }

  if (agent === "codex") {
    return {
      command: process.env.DISPATCH_BUN_BIN ?? process.execPath,
      args: [CODEX_WORKER_PATH, "--cwd", input.cwd, "--prompt", input.prompt],
    };
  }

  throw new Error(`unknown agent adapter: ${agent}`);
}

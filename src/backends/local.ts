import { openSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { basename, join } from "node:path";

import type { CommandTemplate } from "../types.ts";

export interface LaunchResult {
  pid: number;
  logPath: string;
  command: string;
  args: string[];
}

export class LocalBackend {
  async launch(params: {
    logsDir: string;
    cwd: string;
    template: CommandTemplate;
    prompt: string;
  }): Promise<LaunchResult> {
    const args = params.template.args.map((arg) => arg.replaceAll("{prompt}", params.prompt));
    const command = params.template.command;
    const logPath = join(params.logsDir, `${Date.now()}-${basename(params.cwd)}-${randomUUID().slice(0, 6)}.log`);
    const fd = openSync(logPath, "a");

    const child = spawn(command, args, {
      cwd: params.cwd,
      detached: true,
      stdio: ["ignore", fd, fd],
    });

    child.unref();

    if (typeof child.pid !== "number") {
      throw new Error(`failed to launch process for command: ${command}`);
    }

    return {
      pid: child.pid,
      logPath,
      command,
      args,
    };
  }

  async getExitCode(pid: number): Promise<number | null> {
    const procPath = `/proc/${pid}`;

    try {
      const exists = await Bun.file(procPath).exists();
      return exists ? null : 0;
    } catch {
      return null;
    }
  }

  async stop(pid: number): Promise<void> {
    process.kill(pid, "SIGTERM");
  }
}

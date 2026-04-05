import net from "node:net";
import { unlinkSync } from "node:fs";

import { createLaunchSpec, listAdapters } from "../adapters.ts";
import { createRuntime } from "../runtime.ts";

interface DispatchDaemonOptions {
  home: string;
  socketPath: string;
}

export class DispatchDaemon {
  private readonly runtime;
  private server: net.Server | null = null;

  constructor(private readonly options: DispatchDaemonOptions) {
    this.runtime = createRuntime(options.home);
  }

  async start() {
    try {
      unlinkSync(this.options.socketPath);
    } catch {}

    this.server = net.createServer((socket) => {
      let buffer = "";

      socket.on("data", async (chunk) => {
        buffer += chunk.toString();
        let newline = buffer.indexOf("\n");

        while (newline !== -1) {
          const line = buffer.slice(0, newline);
          buffer = buffer.slice(newline + 1);
          newline = buffer.indexOf("\n");

          if (!line.trim()) {
            continue;
          }

          try {
            const request = JSON.parse(line) as {
              id: string;
              action: string;
              params: Record<string, unknown>;
            };
            const result = await this.handle(request.action, request.params);
            socket.write(`${JSON.stringify({ id: request.id, ok: true, result })}\n`);
          } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            socket.write(`${JSON.stringify({ id: "unknown", ok: false, error: message })}\n`);
          }
        }
      });
    });

    await new Promise<void>((resolve, reject) => {
      this.server?.once("error", reject);
      this.server?.listen(this.options.socketPath, () => resolve());
    });
  }

  async stop() {
    await new Promise<void>((resolve) => {
      this.server?.close(() => resolve());
      if (!this.server) {
        resolve();
      }
    });
    this.runtime.close();
    try {
      unlinkSync(this.options.socketPath);
    } catch {}
  }

  private async handle(action: string, params: Record<string, unknown>) {
    if (action === "daemon.status") {
      return { ok: true, socketPath: this.options.socketPath };
    }

    if (action === "hosts.list") {
      return this.runtime.sessions.listHosts();
    }

    if (action === "hosts.add") {
      return this.runtime.sessions.addHost({
        id: String(params.id),
        kind: String(params.kind ?? "ssh") as "ssh",
        sshTarget: params.sshTarget === undefined ? null : String(params.sshTarget),
      });
    }

    if (action === "adapters.list") {
      return listAdapters();
    }

    if (action === "sessions.run") {
      const cwd = String(params.cwd);
      const prompt = String(params.prompt);
      const agent = String(params.agent);
      return this.runtime.sessions.runCommand({
        agent,
        hostId: String(params.hostId ?? "local"),
        cwd,
        prompt,
        launchSpec: createLaunchSpec(agent, { cwd, prompt }),
      });
    }

    if (action === "sessions.list") {
      return this.runtime.sessions.listSessions();
    }

    if (action === "sessions.inspect") {
      return this.runtime.sessions.inspect(String(params.id));
    }

    if (action === "sessions.logs") {
      return this.runtime.sessions.readLogs(String(params.id));
    }

    if (action === "sessions.stop") {
      return this.runtime.sessions.stop(String(params.id));
    }

    throw new Error(`unknown daemon action: ${action}`);
  }
}

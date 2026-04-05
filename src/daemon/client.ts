import net from "node:net";

interface DaemonRequest {
  id: string;
  action: string;
  params: Record<string, unknown>;
}

interface DaemonResponse {
  id: string;
  ok: boolean;
  result?: unknown;
  error?: string;
}

export class DispatchClient {
  constructor(private readonly socketPath: string) {}

  request<T = any>(action: string, params: Record<string, unknown> = {}): Promise<T> {
    return new Promise((resolve, reject) => {
      const socket = net.createConnection(this.socketPath);
      const request: DaemonRequest = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        action,
        params,
      };

      let buffer = "";
      socket.on("connect", () => {
        socket.write(`${JSON.stringify(request)}\n`);
      });
      socket.on("data", (chunk) => {
        buffer += chunk.toString();
        const newline = buffer.indexOf("\n");
        if (newline === -1) {
          return;
        }

        const line = buffer.slice(0, newline);
        buffer = buffer.slice(newline + 1);
        const response = JSON.parse(line) as DaemonResponse;
        socket.end();

        if (!response.ok) {
          reject(new Error(response.error ?? `daemon request failed: ${action}`));
          return;
        }

        resolve(response.result as T);
      });
      socket.on("error", reject);
    });
  }
}

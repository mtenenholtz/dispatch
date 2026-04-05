#!/usr/bin/env bun

import readline from "node:readline";
import { spawn } from "node:child_process";

const THREAD_MARKER = "__DISPATCH_CODEX_THREAD_ID__:";

function requireFlag(args: string[], flag: string): string {
  const index = args.indexOf(flag);
  if (index === -1 || !args[index + 1]) {
    throw new Error(`missing required flag: ${flag}`);
  }
  return args[index + 1];
}

function createRpcClient(params: { cwd: string }) {
  const codexBin = process.env.DISPATCH_CODEX_BIN ?? "codex";
  const child = spawn(codexBin, ["app-server", "--listen", "stdio://"], {
    cwd: params.cwd,
    stdio: ["pipe", "pipe", "pipe"],
  });

  const rl = readline.createInterface({ input: child.stdout });
  const pending = new Map<string, (value: any) => void>();
  const errors = new Map<string, (reason?: unknown) => void>();
  let onNotification: ((message: any) => void) | null = null;

  rl.on("line", (line) => {
    if (!line.trim()) {
      return;
    }

    const message = JSON.parse(line);
    if (message.id !== undefined) {
      const key = String(message.id);
      const reject = errors.get(key);
      const resolve = pending.get(key);
      pending.delete(key);
      errors.delete(key);

      if (message.error) {
        reject?.(new Error(message.error.message ?? JSON.stringify(message.error)));
        return;
      }

      resolve?.(message.result);
      return;
    }

    onNotification?.(message);
  });

  child.stderr.on("data", (chunk) => {
    process.stderr.write(chunk);
  });

  let nextId = 1;
  return {
    child,
    setNotificationHandler(handler: (message: any) => void) {
      onNotification = handler;
    },
    request(method: string, payload: Record<string, unknown>) {
      const id = String(nextId++);
      child.stdin.write(`${JSON.stringify({ id, method, params: payload })}\n`);
      return new Promise<any>((resolve, reject) => {
        pending.set(id, resolve);
        errors.set(id, reject);
      });
    },
    notify(method: string, payload: Record<string, unknown> = {}) {
      child.stdin.write(`${JSON.stringify({ method, params: payload })}\n`);
    },
    async close() {
      child.stdin.end();
      child.kill("SIGTERM");
      await new Promise((resolve) => child.once("exit", resolve));
      rl.close();
    },
  };
}

export async function runCodexTurn(input: { cwd: string; prompt: string }) {
  const client = createRpcClient({ cwd: input.cwd });
  let completed = false;
  let threadId: string | null = null;

  const completedPromise = new Promise<void>((resolve) => {
    client.setNotificationHandler((message) => {
      if (message.method === "item/agent_message/delta") {
        const text = message.params?.delta?.text;
        if (typeof text === "string") {
          process.stdout.write(`${text}\n`);
        }
      }

      if (message.method === "turn/completed") {
        completed = true;
        resolve();
      }
    });
  });

  try {
    await client.request("initialize", {
      clientInfo: {
        name: "dispatch",
        version: "0.1.0",
      },
    });
    client.notify("initialized", {});

    const threadResult = await client.request("thread/start", {
      cwd: input.cwd,
      ephemeral: true,
    });
    threadId = threadResult?.thread?.id ?? null;
    if (!threadId) {
      throw new Error("codex app-server did not return a thread id");
    }

    process.stdout.write(`${THREAD_MARKER}${threadId}\n`);

    await client.request("turn/start", {
      threadId,
      cwd: input.cwd,
      input: [
        {
          type: "text",
          text: input.prompt,
        },
      ],
    });

    await Promise.race([
      completedPromise,
      new Promise((_, reject) => setTimeout(() => reject(new Error("codex turn timed out")), 30000)),
    ]);

    if (!completed) {
      throw new Error("codex turn did not complete");
    }
  } finally {
    await client.close();
  }

  return { threadId };
}

async function main() {
  const cwd = requireFlag(process.argv.slice(2), "--cwd");
  const prompt = requireFlag(process.argv.slice(2), "--prompt");
  await runCodexTurn({ cwd, prompt });
}

main().catch((error) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`dispatch codex worker error: ${message}`);
  process.exit(1);
});

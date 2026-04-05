import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { spawn } from "node:child_process";

import { ensurePaths } from "./config.ts";
import { createRuntime } from "./runtime.ts";
import { createLaunchSpec, listAdapters } from "./adapters.ts";
import { DispatchDaemon } from "./daemon/server.ts";
import { DispatchClient } from "./daemon/client.ts";
import { formatStatus } from "./sessions.ts";

function print(value: unknown, asJson: boolean) {
  if (asJson) {
    console.log(JSON.stringify(value, null, 2));
    return;
  }

  if (typeof value === "string") {
    console.log(value);
    return;
  }

  console.log(JSON.stringify(value, null, 2));
}

function parseGlobalFlags(args: string[]) {
  let asJson = false;
  let socketPath: string | null = null;
  const rest: string[] = [];

  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === "--json") {
      asJson = true;
      continue;
    }
    if (arg === "--socket") {
      socketPath = args[index + 1] ?? null;
      index += 1;
      continue;
    }
    rest.push(arg);
  }

  return { asJson, socketPath, rest };
}

function requireValue(args: string[], flag: string, fallback?: string): string {
  const index = args.indexOf(flag);
  if (index === -1) {
    if (fallback !== undefined) {
      return fallback;
    }
    throw new Error(`missing required flag: ${flag}`);
  }

  const value = args[index + 1];
  if (!value || value.startsWith("--")) {
    throw new Error(`missing value for flag: ${flag}`);
  }
  return value;
}

function maybeValue(args: string[], flag: string): string | null {
  const index = args.indexOf(flag);
  if (index === -1) {
    return null;
  }
  return args[index + 1] ?? null;
}

function getPrompt(args: string[]): string {
  const separator = args.indexOf("--");
  if (separator === -1) {
    throw new Error("missing command separator -- followed by the prompt or shell command");
  }

  const prompt = args.slice(separator + 1).join(" ").trim();
  if (!prompt) {
    throw new Error("missing prompt after --");
  }
  return prompt;
}

function help() {
  return `dispatch: a control plane for parallel coding agents

Commands:
  dispatch daemon serve [--socket PATH]
  dispatch daemon spawn [--socket PATH]
  dispatch daemon status [--socket PATH] [--json]
  dispatch hosts list [--json]
  dispatch hosts add <id> --ssh <user@host> [--json]
  dispatch adapters [--json]
  dispatch run <agent> [--host local] [--cwd PATH] [--json] -- <prompt>
  dispatch ps [--json]
  dispatch inspect <session-id> [--json]
  dispatch logs <session-id>
  dispatch stop <session-id> [--json]
`;
}

async function runViaClient(client: DispatchClient, command: string, subcommand: string | undefined, tail: string[], asJson: boolean) {
  if (command === "hosts" && subcommand === "list") {
    print(await client.request("hosts.list"), asJson);
    return;
  }

  if (command === "hosts" && subcommand === "add") {
    const hostId = tail[0];
    if (!hostId) {
      throw new Error("missing host id");
    }
    const sshTarget = requireValue(tail, "--ssh");
    print(await client.request("hosts.add", { id: hostId, kind: "ssh", sshTarget }), asJson);
    return;
  }

  if (command === "adapters") {
    print(await client.request("adapters.list"), asJson);
    return;
  }

  if (command === "run") {
    const agent = subcommand;
    if (!agent) {
      throw new Error("missing agent name");
    }
    const cwd = resolve(maybeValue(tail, "--cwd") ?? process.cwd());
    const hostId = maybeValue(tail, "--host") ?? "local";
    const prompt = getPrompt(tail);
    print(await client.request("sessions.run", { agent, hostId, cwd, prompt }), asJson);
    return;
  }

  if (command === "ps") {
    const all = await client.request<any[]>("sessions.list");
    if (asJson) {
      print(all, true);
      return;
    }
    for (const session of all) {
      console.log(`${session.id}  ${formatStatus(session.status)}  ${session.agent.padEnd(6, " ")}  ${session.projectKey}`);
    }
    return;
  }

  if (command === "inspect") {
    const id = subcommand;
    if (!id) {
      throw new Error("missing session id");
    }
    print(await client.request("sessions.inspect", { id }), true);
    return;
  }

  if (command === "logs") {
    const id = subcommand;
    if (!id) {
      throw new Error("missing session id");
    }
    const logs = await client.request<{ content: string }>("sessions.logs", { id });
    process.stdout.write(logs.content);
    return;
  }

  if (command === "stop") {
    const id = subcommand;
    if (!id) {
      throw new Error("missing session id");
    }
    print(await client.request("sessions.stop", { id }), asJson);
    return;
  }

  throw new Error(`unknown command: ${[command, subcommand, ...tail].filter(Boolean).join(" ")}`);
}

export async function runCli(argv: string[]) {
  const args = argv.slice(2);
  if (args.length === 0 || args[0] === "help" || args[0] === "--help") {
    console.log(help());
    return;
  }

  const { asJson, socketPath, rest } = parseGlobalFlags(args);
  const paths = ensurePaths();
  const effectiveSocketPath = socketPath ?? paths.socketPath;
  const [command, subcommand, ...tail] = rest;

  if (command === "daemon" && subcommand === "serve") {
    const daemon = new DispatchDaemon({ home: paths.home, socketPath: effectiveSocketPath });
    await daemon.start();
    await new Promise(() => {});
  }

  if (command === "daemon" && subcommand === "spawn") {
    const child = spawn(process.execPath, [argv[1]!, "daemon", "serve", "--socket", effectiveSocketPath], {
      detached: true,
      stdio: "ignore",
      env: process.env,
    });
    child.unref();
    print({ pid: child.pid, socketPath: effectiveSocketPath }, asJson || true);
    return;
  }

  if (command === "daemon" && subcommand === "status") {
    const client = new DispatchClient(effectiveSocketPath);
    print(await client.request("daemon.status"), asJson || true);
    return;
  }

  if (socketPath) {
    await runViaClient(new DispatchClient(effectiveSocketPath), command, subcommand, tail, asJson);
    return;
  }

  const runtime = createRuntime();

  try {
    if (command === "hosts" && subcommand === "list") {
      print(runtime.sessions.listHosts(), asJson);
      return;
    }

    if (command === "hosts" && subcommand === "add") {
      const hostId = tail[0];
      if (!hostId) {
        throw new Error("missing host id");
      }
      const sshTarget = requireValue(tail, "--ssh");
      const host = runtime.sessions.addHost({ id: hostId, kind: "ssh", sshTarget });
      print(host, asJson);
      return;
    }

    if (command === "adapters") {
      print(listAdapters(), asJson);
      return;
    }

    if (command === "run") {
      const agent = subcommand;
      if (!agent) {
        throw new Error("missing agent name");
      }

      const cwd = resolve(maybeValue(tail, "--cwd") ?? process.cwd());
      const hostId = maybeValue(tail, "--host") ?? "local";
      const prompt = getPrompt(tail);
      const session = await runtime.sessions.runCommand({
        agent,
        hostId,
        cwd,
        prompt,
        launchSpec: createLaunchSpec(agent, { cwd, prompt }),
      });
      print(session, asJson);
      return;
    }

    if (command === "ps") {
      const all = await runtime.sessions.listSessions();
      if (asJson) {
        print(all, true);
        return;
      }

      for (const session of all) {
        console.log(`${session.id}  ${formatStatus(session.status)}  ${session.agent.padEnd(6, " ")}  ${session.projectKey}`);
      }
      return;
    }

    if (command === "inspect") {
      const id = subcommand;
      if (!id) {
        throw new Error("missing session id");
      }
      const session = await runtime.sessions.inspect(id);
      if (!session) {
        throw new Error(`unknown session: ${id}`);
      }
      print({ ...session, events: runtime.sessions.getSessionEvents(id) }, true);
      return;
    }

    if (command === "logs") {
      const id = subcommand;
      if (!id) {
        throw new Error("missing session id");
      }
      const logs = await runtime.sessions.readLogs(id);
      if (!logs) {
        throw new Error(`unknown session: ${id}`);
      }
      process.stdout.write(logs.content);
      return;
    }

    if (command === "stop") {
      const id = subcommand;
      if (!id) {
        throw new Error("missing session id");
      }
      const session = await runtime.sessions.stop(id);
      if (!session) {
        throw new Error(`unknown session: ${id}`);
      }
      print(session, asJson);
      return;
    }

    if (command === "internal" && subcommand === "read-log") {
      const path = requireValue(tail, "--path");
      process.stdout.write(readFileSync(path, "utf8"));
      return;
    }

    throw new Error(`unknown command: ${rest.join(" ")}`);
  } finally {
    runtime.close();
  }
}

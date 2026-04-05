import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { ensurePaths } from "./config.ts";
import { DispatchDatabase } from "./db.ts";
import { LocalBackend } from "./backends/local.ts";
import { createSessionService, formatStatus, registerDefaultHosts } from "./sessions.ts";
import { getCommandTemplate, listAdapters } from "./adapters.ts";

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

function parseJsonFlag(args: string[]) {
  return {
    asJson: args.includes("--json"),
    rest: args.filter((arg) => arg !== "--json"),
  };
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

export async function runCli(argv: string[]) {
  const args = argv.slice(2);
  if (args.length === 0 || args[0] === "help" || args[0] === "--help") {
    console.log(help());
    return;
  }

  const { asJson, rest } = parseJsonFlag(args);
  const paths = ensurePaths();
  const db = new DispatchDatabase(paths.home);
  registerDefaultHosts(db);

  const sessions = createSessionService(db, new LocalBackend());

  try {
    const [command, subcommand, ...tail] = rest;

    if (command === "hosts" && subcommand === "list") {
      print(sessions.listHosts(), asJson);
      return;
    }

    if (command === "hosts" && subcommand === "add") {
      const hostId = tail[0];
      if (!hostId) {
        throw new Error("missing host id");
      }
      const sshTarget = requireValue(tail, "--ssh");
      const host = sessions.addHost({ id: hostId, kind: "ssh", sshTarget });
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
      const template = getCommandTemplate(agent);
      const session = await sessions.runCommand({ agent, hostId, cwd, prompt, commandTemplate: template });
      print(session, asJson);
      return;
    }

    if (command === "ps") {
      const all = await sessions.listSessions();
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
      const session = await sessions.inspect(id);
      if (!session) {
        throw new Error(`unknown session: ${id}`);
      }
      print({ ...session, events: sessions.getSessionEvents(id) }, asJson || true);
      return;
    }

    if (command === "logs") {
      const id = subcommand;
      if (!id) {
        throw new Error("missing session id");
      }
      const session = await sessions.inspect(id);
      if (!session) {
        throw new Error(`unknown session: ${id}`);
      }
      process.stdout.write(readFileSync(session.logPath, "utf8"));
      return;
    }

    if (command === "stop") {
      const id = subcommand;
      if (!id) {
        throw new Error("missing session id");
      }
      const session = await sessions.stop(id);
      if (!session) {
        throw new Error(`unknown session: ${id}`);
      }
      print(session, asJson);
      return;
    }

    throw new Error(`unknown command: ${rest.join(" ")}`);
  } finally {
    db.close();
  }
}

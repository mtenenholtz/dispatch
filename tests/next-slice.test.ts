import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { chmodSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { randomUUID } from "node:crypto";

import { DispatchDatabase } from "../src/db.ts";
import { LocalBackend } from "../src/backends/local.ts";
import { SshBackend } from "../src/backends/ssh.ts";
import { createSessionService, registerDefaultHosts } from "../src/sessions.ts";
import { createLaunchSpec, listAdapters } from "../src/adapters.ts";
import { DispatchDaemon } from "../src/daemon/server.ts";
import { DispatchClient } from "../src/daemon/client.ts";

function createHome() {
  return mkdtempSync(join(tmpdir(), "dispatch-next-"));
}

function writeFakeCodex(binDir: string) {
  const codexPath = join(binDir, "codex");
  writeFileSync(
    codexPath,
    `#!/usr/bin/env python3
import json
import sys

for raw in sys.stdin:
    message = json.loads(raw)
    method = message.get("method")
    req_id = message.get("id")

    if method == "initialize":
        sys.stdout.write(json.dumps({
            "id": req_id,
            "result": {
                "serverInfo": {"name": "fake-codex", "version": "0.0.1"},
                "codexHome": "/tmp/fake-codex-home",
                "platformFamily": "unix",
                "platformOs": "linux"
            }
        }) + "\\n")
        sys.stdout.flush()
        continue

    if method == "thread/start":
        sys.stdout.write(json.dumps({
            "id": req_id,
            "result": {
                "approvalPolicy": "never",
                "approvalsReviewer": {"type": "human"},
                "cwd": message.get("params", {}).get("cwd"),
                "model": "gpt-test",
                "modelProvider": "openai",
                "sandbox": {"mode": "danger-full-access"},
                "thread": {"id": "thr_test", "title": "Test", "createdAt": "now", "updatedAt": "now", "status": {"type": "idle"}, "items": [], "path": None, "ephemeral": True}
            }
        }) + "\\n")
        sys.stdout.flush()
        continue

    if method == "turn/start":
        prompt = message.get("params", {}).get("input", [{}])[0].get("text", "")
        sys.stdout.write(json.dumps({
            "id": req_id,
            "result": {
                "turn": {"id": "turn_test", "status": "running", "items": [], "error": None}
            }
        }) + "\\n")
        sys.stdout.write(json.dumps({
            "method": "item/agent_message/delta",
            "params": {"delta": {"text": "codex says: " + prompt}}
        }) + "\\n")
        sys.stdout.write(json.dumps({
            "method": "turn/completed",
            "params": {
                "threadId": "thr_test",
                "turn": {"id": "turn_test", "status": "completed", "items": [], "error": None}
            }
        }) + "\\n")
        sys.stdout.flush()
        continue
`,
  );
  chmodSync(codexPath, 0o755);
  return codexPath;
}

describe("daemon socket API", () => {
  let home: string;
  let socketPath: string;
  let daemon: DispatchDaemon;

  beforeEach(async () => {
    home = createHome();
    socketPath = join(home, "dispatch.sock");
    daemon = new DispatchDaemon({ home, socketPath });
    await daemon.start();
  });

  afterEach(async () => {
    await daemon.stop();
    rmSync(home, { recursive: true, force: true });
  });

  test("runs a local shell session over the socket API", async () => {
    const client = new DispatchClient(socketPath);
    const cwd = mkdtempSync(join(tmpdir(), "dispatch-daemon-cwd-"));

    const session = await client.request("sessions.run", {
      agent: "shell",
      hostId: "local",
      cwd,
      prompt: "echo hello-from-daemon",
    });

    expect(session.agent).toBe("shell");
    expect(session.projectKey).toBe(`local:${cwd}`);

    await Bun.sleep(250);
    const inspected = await client.request("sessions.inspect", { id: session.id });
    const logs = await client.request("sessions.logs", { id: session.id });

    expect(inspected.status).toBe("exited");
    expect(logs.content).toContain("hello-from-daemon");
  });
});

describe("ssh backend", () => {
  test("builds a detached remote launch command", () => {
    const backend = new SshBackend();
    const command = backend.buildLaunchCommand({
      sshTarget: "mark@forge",
      cwd: "/home/mark/project",
      logPath: "/tmp/dispatch-remote.log",
      launchSpec: {
        command: "bash",
        args: ["-lc", "echo hello"],
      },
    });

    expect(command.command).toBe("ssh");
    expect(command.args[0]).toBe("mark@forge");
    expect(command.args.join(" ")).toContain("nohup");
    expect(command.args.join(" ")).toContain("/tmp/dispatch-remote.log");
    expect(command.args.join(" ")).toContain("/home/mark/project");
  });
});

describe("codex adapter", () => {
  let home: string;
  let db: DispatchDatabase;
  let originalPath: string | undefined;
  let sessions: ReturnType<typeof createSessionService>;

  beforeEach(() => {
    home = createHome();
    db = new DispatchDatabase(home);
    registerDefaultHosts(db);
    sessions = createSessionService(db, new LocalBackend(), new SshBackend());
    originalPath = process.env.PATH;
  });

  afterEach(() => {
    process.env.PATH = originalPath;
    db.close();
    rmSync(home, { recursive: true, force: true });
  });

  test("runs codex locally through app-server and captures output in the session log", async () => {
    const cwd = mkdtempSync(join(tmpdir(), "dispatch-codex-cwd-"));
    const binDir = mkdtempSync(join(tmpdir(), "dispatch-codex-bin-"));
    writeFakeCodex(binDir);
    process.env.PATH = `${binDir}:${originalPath ?? ""}`;

    const session = await sessions.runCommand({
      agent: "codex",
      hostId: "local",
      cwd,
      prompt: "say hi from codex",
      launchSpec: createLaunchSpec("codex", { cwd, prompt: "say hi from codex" }),
    });

    expect(listAdapters()).toContain("codex");

    await Bun.sleep(400);
    const inspected = await sessions.inspect(session.id);
    const logs = readFileSync(session.logPath, "utf8");

    expect(inspected?.status).toBe("exited");
    expect(logs).toContain("codex says: say hi from codex");
    expect(inspected?.adapterSessionRef).toBe("thr_test");
  });
});

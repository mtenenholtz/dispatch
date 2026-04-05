import { beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { randomUUID } from "node:crypto";

import { getOrCreateProjectKey } from "../src/projects.ts";
import { DispatchDatabase } from "../src/db.ts";
import { LocalBackend } from "../src/backends/local.ts";
import { SshBackend } from "../src/backends/ssh.ts";
import { registerDefaultHosts, createSessionService } from "../src/sessions.ts";

function createHome() {
  return mkdtempSync(join(tmpdir(), "dispatch-test-"));
}

describe("project identity", () => {
  test("host-qualified project key uses canonical cwd", () => {
    const key = getOrCreateProjectKey("local", "/tmp/../tmp/demo");
    expect(key).toBe("local:/tmp/demo");
  });
});

describe("session lifecycle", () => {
  let home: string;
  let db: DispatchDatabase;
  let sessions: ReturnType<typeof createSessionService>;

  beforeEach(() => {
    home = createHome();
    db = new DispatchDatabase(home);
    registerDefaultHosts(db);
    sessions = createSessionService(db, new LocalBackend(), new SshBackend());
  });

  test("runCommand creates a running local session with a log file", async () => {
    const cwd = mkdtempSync(join(tmpdir(), "dispatch-cwd-"));

    const session = await sessions.runCommand({
      agent: "shell",
      hostId: "local",
      cwd,
      prompt: "echo hello-dispatch && sleep 1",
      launchSpec: {
        command: "bash",
        args: ["-lc", "echo hello-dispatch && sleep 1"],
      },
    });

    expect(session.agent).toBe("shell");
    expect(session.status).toBe("running");
    expect(session.projectKey).toBe(`local:${cwd}`);
    expect(statSync(session.logPath).isFile()).toBe(true);
  });

  test("reconcile marks finished processes as exited", async () => {
    const cwd = mkdtempSync(join(tmpdir(), "dispatch-cwd-"));

    const session = await sessions.runCommand({
      agent: "shell",
      hostId: "local",
      cwd,
      prompt: "echo done",
      launchSpec: {
        command: "bash",
        args: ["-lc", "echo done"],
      },
    });

    await Bun.sleep(300);
    const updated = await sessions.inspect(session.id);

    expect(updated).not.toBeNull();
    expect(updated?.status).toBe("exited");
    expect(updated?.exitCode).toBe(0);
  });

  test("host registration persists ssh hosts", () => {
    const hostId = `forge-${randomUUID().slice(0, 6)}`;
    db.upsertHost({
      id: hostId,
      kind: "ssh",
      sshTarget: "mark@forge",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });

    const host = db.getHost(hostId);
    expect(host?.kind).toBe("ssh");
    expect(host?.sshTarget).toBe("mark@forge");
  });

  test("stop transitions a running local session to stopped", async () => {
    const cwd = mkdtempSync(join(tmpdir(), "dispatch-cwd-"));

    const session = await sessions.runCommand({
      agent: "shell",
      hostId: "local",
      cwd,
      prompt: "sleep 30",
      launchSpec: {
        command: "bash",
        args: ["-lc", "sleep 30"],
      },
    });

    const stopped = await sessions.stop(session.id);
    expect(stopped?.status).toBe("stopped");
  });
});

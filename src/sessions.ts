import { readFileSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";

import type { HostRecord, RunCommandInput, SessionRecord, SessionStatus } from "./types.ts";
import { getOrCreateProjectKey } from "./projects.ts";
import { DispatchDatabase } from "./db.ts";
import { LocalBackend } from "./backends/local.ts";
import { SshBackend } from "./backends/ssh.ts";

const CODEX_THREAD_MARKER = "__DISPATCH_CODEX_THREAD_ID__:";

function now(): string {
  return new Date().toISOString();
}

function shortSessionId(): string {
  return `s_${randomUUID().replaceAll("-", "").slice(0, 6)}`;
}

function extractCodexThreadId(logPath: string): string | null {
  try {
    const content = readFileSync(logPath, "utf8");
    const line = content
      .split(/\r?\n/)
      .find((entry) => entry.startsWith(CODEX_THREAD_MARKER));

    return line ? line.slice(CODEX_THREAD_MARKER.length) : null;
  } catch {
    return null;
  }
}

export function registerDefaultHosts(db: DispatchDatabase) {
  const timestamp = now();
  db.upsertHost({
    id: "local",
    kind: "local",
    sshTarget: null,
    createdAt: timestamp,
    updatedAt: timestamp,
  });
}

export function createSessionService(db: DispatchDatabase, localBackend: LocalBackend, sshBackend: SshBackend) {
  async function maybeUpdateAdapterSessionRef(session: SessionRecord): Promise<SessionRecord> {
    if (session.adapterSessionRef || session.agent !== "codex" || session.transportKind !== "local") {
      return session;
    }

    const adapterSessionRef = extractCodexThreadId(session.logPath);
    if (!adapterSessionRef) {
      return session;
    }

    const updated: SessionRecord = {
      ...session,
      adapterSessionRef,
      updatedAt: now(),
    };
    db.updateSession(updated);
    return updated;
  }

  async function reconcileRecord(session: SessionRecord): Promise<SessionRecord> {
    const host = db.getHost(session.hostId);
    if (!host) {
      return session;
    }

    let current = await maybeUpdateAdapterSessionRef(session);

    if (!["running", "unknown"].includes(current.status) || current.pid === null) {
      return current;
    }

    let exitCode: number | null = null;
    if (current.transportKind === "local") {
      exitCode = await localBackend.getExitCode(current.pid);
    } else {
      exitCode = await sshBackend.getExitCode(host, current.pid);
    }

    if (exitCode === null) {
      return current;
    }

    current = {
      ...current,
      status: "exited",
      exitCode,
      updatedAt: now(),
      lastActivityAt: now(),
    };

    db.updateSession(current);
    db.addEvent({
      sessionId: current.id,
      type: "session_reconciled",
      payloadJson: JSON.stringify({ status: current.status, exitCode }),
      createdAt: now(),
    });

    return current;
  }

  return {
    async runCommand(input: RunCommandInput): Promise<SessionRecord> {
      const host = db.getHost(input.hostId);
      if (!host) {
        throw new Error(`unknown host: ${input.hostId}`);
      }

      const timestamp = now();
      const remoteLogPath = host.kind === "ssh" ? join("/tmp", `dispatch-${shortSessionId()}.log`) : null;
      const launched =
        host.kind === "local"
          ? await localBackend.launch({
              logsDir: db.logsDir,
              cwd: input.cwd,
              launchSpec: input.launchSpec,
            })
          : await sshBackend.launch({
              host,
              cwd: input.cwd,
              logPath: remoteLogPath ?? join("/tmp", `dispatch-${shortSessionId()}.log`),
              launchSpec: input.launchSpec,
            });

      const session: SessionRecord = {
        id: shortSessionId(),
        agent: input.agent,
        hostId: input.hostId,
        cwd: input.cwd,
        projectKey: getOrCreateProjectKey(input.hostId, input.cwd),
        status: "running",
        prompt: input.prompt,
        command: launched.command,
        argsJson: JSON.stringify(launched.args),
        pid: launched.pid,
        logPath: launched.logPath,
        transportKind: host.kind,
        adapterSessionRef: null,
        createdAt: timestamp,
        updatedAt: timestamp,
        lastActivityAt: timestamp,
        exitCode: null,
        error: null,
      };

      db.insertSession(session);
      db.addEvent({
        sessionId: session.id,
        type: "session_started",
        payloadJson: JSON.stringify({ pid: session.pid, command: session.command, args: launched.args }),
        createdAt: timestamp,
      });

      return session;
    },

    async listSessions(): Promise<SessionRecord[]> {
      const sessions = db.listSessions();
      return Promise.all(sessions.map((session) => reconcileRecord(session)));
    },

    async inspect(id: string): Promise<SessionRecord | null> {
      const session = db.getSession(id);
      return session ? reconcileRecord(session) : null;
    },

    async stop(id: string): Promise<SessionRecord | null> {
      const session = db.getSession(id);
      if (!session) {
        return null;
      }

      const host = db.getHost(session.hostId);
      if (!host || session.pid === null) {
        return null;
      }

      if (session.transportKind === "local") {
        try {
          await localBackend.stop(session.pid);
        } catch (error) {
          if (!(error instanceof Error) || !error.message.includes("ESRCH")) {
            throw error;
          }
        }
      } else {
        await sshBackend.stop(host, session.pid);
      }

      const updated: SessionRecord = {
        ...session,
        status: "stopped",
        updatedAt: now(),
        lastActivityAt: now(),
      };
      db.updateSession(updated);
      db.addEvent({
        sessionId: updated.id,
        type: "session_stopped",
        payloadJson: JSON.stringify({ pid: updated.pid }),
        createdAt: now(),
      });

      return updated;
    },

    async readLogs(id: string): Promise<{ content: string; session: SessionRecord } | null> {
      const session = await this.inspect(id);
      if (!session) {
        return null;
      }

      const host = db.getHost(session.hostId);
      if (!host) {
        return null;
      }

      const content =
        session.transportKind === "local"
          ? readFileSync(session.logPath, "utf8")
          : await sshBackend.readLog(host, session.logPath);

      return { content, session };
    },

    listHosts(): HostRecord[] {
      return db.listHosts();
    },

    addHost(input: { id: string; kind: HostRecord["kind"]; sshTarget: string | null }): HostRecord {
      const timestamp = now();
      const host: HostRecord = {
        id: input.id,
        kind: input.kind,
        sshTarget: input.sshTarget,
        createdAt: timestamp,
        updatedAt: timestamp,
      };

      db.upsertHost(host);
      return host;
    },

    getSessionEvents(id: string) {
      return db.listEvents(id);
    },
  };
}

export function formatStatus(status: SessionStatus): string {
  return status.padEnd(7, " ");
}

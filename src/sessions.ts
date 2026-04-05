import { randomUUID } from "node:crypto";

import type { HostRecord, RunCommandInput, SessionRecord, SessionStatus } from "./types.ts";
import { getOrCreateProjectKey } from "./projects.ts";
import { DispatchDatabase } from "./db.ts";
import { LocalBackend } from "./backends/local.ts";

function now(): string {
  return new Date().toISOString();
}

function shortSessionId(): string {
  return `s_${randomUUID().replaceAll("-", "").slice(0, 6)}`;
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

export function createSessionService(db: DispatchDatabase, localBackend: LocalBackend) {
  async function reconcileRecord(session: SessionRecord): Promise<SessionRecord> {
    if (session.transportKind !== "local" || session.pid === null) {
      return session;
    }

    if (!["running", "unknown"].includes(session.status)) {
      return session;
    }

    const exitCode = await localBackend.getExitCode(session.pid);

    if (exitCode === null) {
      return session;
    }

    const updated: SessionRecord = {
      ...session,
      status: "exited",
      exitCode,
      updatedAt: now(),
      lastActivityAt: now(),
    };

    db.updateSession(updated);
    db.addEvent({
      sessionId: updated.id,
      type: "session_reconciled",
      payloadJson: JSON.stringify({ status: updated.status, exitCode }),
      createdAt: now(),
    });

    return updated;
  }

  return {
    async runCommand(input: RunCommandInput): Promise<SessionRecord> {
      const host = db.getHost(input.hostId);
      if (!host) {
        throw new Error(`unknown host: ${input.hostId}`);
      }
      if (host.kind !== "local") {
        throw new Error(`host kind not implemented yet: ${host.kind}`);
      }

      const launched = await localBackend.launch({
        logsDir: db.logsDir,
        cwd: input.cwd,
        template: input.commandTemplate,
        prompt: input.prompt,
      });

      const timestamp = now();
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
      if (session.transportKind !== "local" || session.pid === null) {
        throw new Error(`stop not implemented for transport: ${session.transportKind}`);
      }

      try {
        await localBackend.stop(session.pid);
      } catch (error) {
        if (!(error instanceof Error) || !error.message.includes("ESRCH")) {
          throw error;
        }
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

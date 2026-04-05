import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

import type { HostRecord, SessionEventRecord, SessionRecord } from "./types.ts";

export class DispatchDatabase {
  private readonly db: Database;
  readonly home: string;
  readonly logsDir: string;

  constructor(home: string) {
    this.home = home;
    this.logsDir = join(home, "logs");
    mkdirSync(this.logsDir, { recursive: true });
    this.db = new Database(join(home, "dispatch.sqlite"));
    this.migrate();
  }

  private migrate() {
    this.db.exec(`
      create table if not exists hosts (
        id text primary key,
        kind text not null,
        ssh_target text,
        created_at text not null,
        updated_at text not null
      );

      create table if not exists sessions (
        id text primary key,
        agent text not null,
        host_id text not null references hosts(id),
        cwd text not null,
        project_key text not null,
        status text not null,
        prompt text not null,
        command text not null,
        args_json text not null,
        pid integer,
        log_path text not null,
        transport_kind text not null,
        adapter_session_ref text,
        created_at text not null,
        updated_at text not null,
        last_activity_at text not null,
        exit_code integer,
        error text
      );

      create index if not exists sessions_project_key_idx on sessions(project_key);
      create index if not exists sessions_status_idx on sessions(status);

      create table if not exists session_events (
        id integer primary key autoincrement,
        session_id text not null references sessions(id),
        type text not null,
        payload_json text not null,
        created_at text not null
      );
    `);

    try {
      this.db.exec(`alter table sessions add column adapter_session_ref text;`);
    } catch {}
  }

  close() {
    this.db.close();
  }

  upsertHost(host: HostRecord) {
    this.db
      .query(`
        insert into hosts (id, kind, ssh_target, created_at, updated_at)
        values (?1, ?2, ?3, ?4, ?5)
        on conflict(id) do update set
          kind = excluded.kind,
          ssh_target = excluded.ssh_target,
          updated_at = excluded.updated_at
      `)
      .run(host.id, host.kind, host.sshTarget, host.createdAt, host.updatedAt);
  }

  listHosts(): HostRecord[] {
    return this.db
      .query(`select id, kind, ssh_target, created_at, updated_at from hosts order by id asc`)
      .all()
      .map((row) => this.mapHost(row as Record<string, unknown>));
  }

  getHost(id: string): HostRecord | null {
    const row = this.db
      .query(`select id, kind, ssh_target, created_at, updated_at from hosts where id = ?1 limit 1`)
      .get(id) as Record<string, unknown> | null;

    return row ? this.mapHost(row) : null;
  }

  insertSession(session: SessionRecord) {
    this.db
      .query(`
        insert into sessions (
          id, agent, host_id, cwd, project_key, status, prompt, command, args_json,
          pid, log_path, transport_kind, adapter_session_ref, created_at, updated_at, last_activity_at,
          exit_code, error
        ) values (
          ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9,
          ?10, ?11, ?12, ?13, ?14, ?15, ?16,
          ?17, ?18
        )
      `)
      .run(
        session.id,
        session.agent,
        session.hostId,
        session.cwd,
        session.projectKey,
        session.status,
        session.prompt,
        session.command,
        session.argsJson,
        session.pid,
        session.logPath,
        session.transportKind,
        session.adapterSessionRef,
        session.createdAt,
        session.updatedAt,
        session.lastActivityAt,
        session.exitCode,
        session.error,
      );
  }

  updateSession(session: SessionRecord) {
    this.db
      .query(`
        update sessions set
          agent = ?2,
          host_id = ?3,
          cwd = ?4,
          project_key = ?5,
          status = ?6,
          prompt = ?7,
          command = ?8,
          args_json = ?9,
          pid = ?10,
          log_path = ?11,
          transport_kind = ?12,
          adapter_session_ref = ?13,
          created_at = ?14,
          updated_at = ?15,
          last_activity_at = ?16,
          exit_code = ?17,
          error = ?18
        where id = ?1
      `)
      .run(
        session.id,
        session.agent,
        session.hostId,
        session.cwd,
        session.projectKey,
        session.status,
        session.prompt,
        session.command,
        session.argsJson,
        session.pid,
        session.logPath,
        session.transportKind,
        session.adapterSessionRef,
        session.createdAt,
        session.updatedAt,
        session.lastActivityAt,
        session.exitCode,
        session.error,
      );
  }

  getSession(id: string): SessionRecord | null {
    const row = this.db.query(`select * from sessions where id = ?1 limit 1`).get(id) as Record<string, unknown> | null;
    return row ? this.mapSession(row) : null;
  }

  listSessions(): SessionRecord[] {
    return this.db
      .query(`select * from sessions order by datetime(created_at) desc`)
      .all()
      .map((row) => this.mapSession(row as Record<string, unknown>));
  }

  addEvent(event: Omit<SessionEventRecord, "id">) {
    this.db
      .query(`insert into session_events (session_id, type, payload_json, created_at) values (?1, ?2, ?3, ?4)`)
      .run(event.sessionId, event.type, event.payloadJson, event.createdAt);
  }

  listEvents(sessionId: string): SessionEventRecord[] {
    return this.db
      .query(`select id, session_id, type, payload_json, created_at from session_events where session_id = ?1 order by id asc`)
      .all(sessionId)
      .map((row) => this.mapEvent(row as Record<string, unknown>));
  }

  private mapHost(row: Record<string, unknown>): HostRecord {
    return {
      id: String(row.id),
      kind: row.kind as HostRecord["kind"],
      sshTarget: row.ssh_target === null ? null : String(row.ssh_target),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  private mapSession(row: Record<string, unknown>): SessionRecord {
    return {
      id: String(row.id),
      agent: String(row.agent),
      hostId: String(row.host_id),
      cwd: String(row.cwd),
      projectKey: String(row.project_key),
      status: row.status as SessionRecord["status"],
      prompt: String(row.prompt),
      command: String(row.command),
      argsJson: String(row.args_json),
      pid: row.pid === null ? null : Number(row.pid),
      logPath: String(row.log_path),
      transportKind: row.transport_kind as SessionRecord["transportKind"],
      adapterSessionRef: row.adapter_session_ref === null ? null : String(row.adapter_session_ref),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
      lastActivityAt: String(row.last_activity_at),
      exitCode: row.exit_code === null ? null : Number(row.exit_code),
      error: row.error === null ? null : String(row.error),
    };
  }

  private mapEvent(row: Record<string, unknown>): SessionEventRecord {
    return {
      id: Number(row.id),
      sessionId: String(row.session_id),
      type: String(row.type),
      payloadJson: String(row.payload_json),
      createdAt: String(row.created_at),
    };
  }
}

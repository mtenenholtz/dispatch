export type HostKind = "local" | "ssh";
export type SessionStatus = "running" | "exited" | "failed" | "stopped" | "unknown";

export interface HostRecord {
  id: string;
  kind: HostKind;
  sshTarget: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SessionRecord {
  id: string;
  agent: string;
  hostId: string;
  cwd: string;
  projectKey: string;
  status: SessionStatus;
  prompt: string;
  command: string;
  argsJson: string;
  pid: number | null;
  logPath: string;
  transportKind: HostKind;
  adapterSessionRef: string | null;
  createdAt: string;
  updatedAt: string;
  lastActivityAt: string;
  exitCode: number | null;
  error: string | null;
}

export interface SessionEventRecord {
  id: number;
  sessionId: string;
  type: string;
  payloadJson: string;
  createdAt: string;
}

export interface LaunchSpec {
  command: string;
  args: string[];
}

export interface RunCommandInput {
  agent: string;
  hostId: string;
  cwd: string;
  prompt: string;
  launchSpec: LaunchSpec;
}

import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export interface DispatchPaths {
  home: string;
  dbPath: string;
  logsDir: string;
  socketPath: string;
}

export function getDispatchHome(): string {
  return process.env.DISPATCH_HOME ?? join(homedir(), ".dispatch");
}

export function ensurePaths(overrideHome?: string): DispatchPaths {
  const home = overrideHome ?? getDispatchHome();
  const logsDir = join(home, "logs");

  mkdirSync(home, { recursive: true });
  mkdirSync(logsDir, { recursive: true });

  return {
    home,
    dbPath: join(home, "dispatch.sqlite"),
    logsDir,
    socketPath: join(home, "dispatch.sock"),
  };
}

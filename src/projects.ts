import { realpathSync } from "node:fs";
import { resolve } from "node:path";

export function canonicalizeCwd(cwd: string): string {
  const resolved = resolve(cwd);

  try {
    return realpathSync(resolved);
  } catch {
    return resolved;
  }
}

export function getOrCreateProjectKey(hostId: string, cwd: string): string {
  return `${hostId}:${canonicalizeCwd(cwd)}`;
}

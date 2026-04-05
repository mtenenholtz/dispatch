import { ensurePaths } from "./config.ts";
import { DispatchDatabase } from "./db.ts";
import { LocalBackend } from "./backends/local.ts";
import { SshBackend } from "./backends/ssh.ts";
import { createSessionService, registerDefaultHosts } from "./sessions.ts";

export function createRuntime(home?: string) {
  const paths = ensurePaths(home);
  const db = new DispatchDatabase(paths.home);
  registerDefaultHosts(db);
  const sessions = createSessionService(db, new LocalBackend(), new SshBackend());

  return {
    paths,
    db,
    sessions,
    close() {
      db.close();
    },
  };
}

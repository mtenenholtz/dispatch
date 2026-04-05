import { spawnSync } from "node:child_process";

import type { HostRecord, LaunchSpec } from "../types.ts";

function shellQuote(value: string): string {
  return `'${value.replaceAll(`'`, `'"'"'`)}'`;
}

export interface SshCommand {
  command: string;
  args: string[];
}

export class SshBackend {
  buildLaunchCommand(params: {
    sshTarget: string;
    cwd: string;
    logPath: string;
    launchSpec: LaunchSpec;
  }): SshCommand {
    const remoteCommand = [params.launchSpec.command, ...params.launchSpec.args].map(shellQuote).join(" ");
    const remoteScript = [
      `mkdir -p ${shellQuote(params.logPath.split("/").slice(0, -1).join("/") || "/tmp")}`,
      `cd ${shellQuote(params.cwd)}`,
      `nohup ${remoteCommand} >> ${shellQuote(params.logPath)} 2>&1 < /dev/null & echo $!`,
    ].join(" && ");

    return {
      command: "ssh",
      args: [params.sshTarget, remoteScript],
    };
  }

  async launch(params: {
    host: HostRecord;
    cwd: string;
    logPath: string;
    launchSpec: LaunchSpec;
  }) {
    if (!params.host.sshTarget) {
      throw new Error(`ssh host ${params.host.id} is missing sshTarget`);
    }

    const command = this.buildLaunchCommand({
      sshTarget: params.host.sshTarget,
      cwd: params.cwd,
      logPath: params.logPath,
      launchSpec: params.launchSpec,
    });

    const result = spawnSync(command.command, command.args, { encoding: "utf8" });
    if (result.status !== 0) {
      throw new Error(result.stderr.trim() || `failed to launch ssh command on ${params.host.id}`);
    }

    const pid = Number.parseInt(result.stdout.trim(), 10);
    if (!Number.isFinite(pid)) {
      throw new Error(`failed to parse remote pid from ssh launch output: ${result.stdout}`);
    }

    return {
      pid,
      command: params.launchSpec.command,
      args: params.launchSpec.args,
      logPath: params.logPath,
    };
  }

  async getExitCode(host: HostRecord, pid: number): Promise<number | null> {
    if (!host.sshTarget) {
      throw new Error(`ssh host ${host.id} is missing sshTarget`);
    }

    const result = spawnSync("ssh", [host.sshTarget, `kill -0 ${pid} >/dev/null 2>&1 && echo RUNNING || echo EXITED`], {
      encoding: "utf8",
    });

    if (result.status !== 0) {
      return null;
    }

    return result.stdout.includes("RUNNING") ? null : 0;
  }

  async stop(host: HostRecord, pid: number): Promise<void> {
    if (!host.sshTarget) {
      throw new Error(`ssh host ${host.id} is missing sshTarget`);
    }

    spawnSync("ssh", [host.sshTarget, `kill ${pid}`], { encoding: "utf8" });
  }

  async readLog(host: HostRecord, logPath: string): Promise<string> {
    if (!host.sshTarget) {
      throw new Error(`ssh host ${host.id} is missing sshTarget`);
    }

    const result = spawnSync("ssh", [host.sshTarget, `cat ${shellQuote(logPath)}`], { encoding: "utf8" });
    if (result.status !== 0) {
      throw new Error(result.stderr.trim() || `failed to read remote log ${logPath}`);
    }

    return result.stdout;
  }
}

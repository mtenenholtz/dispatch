#!/usr/bin/env bun

import { runCli } from "./cli.ts";

runCli(process.argv).catch((error) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`dispatch error: ${message}`);
  process.exit(1);
});

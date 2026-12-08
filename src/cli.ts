import process from "node:process";

import { runCli } from "./program";
import { startUpdateCheck } from "./update-check";

process.stdout.on("error", (error: NodeJS.ErrnoException) => {
  if (error.code !== "EPIPE") throw error;
  process.exit(0);
});

process.exitCode = await runCli(process.argv, {
  updateCheck: startUpdateCheck,
});

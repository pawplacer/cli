import process from "node:process";

import { runCli } from "./program";
import { startUpdateCheck } from "./update-check";

process.exitCode = await runCli(process.argv, {
  updateCheck: startUpdateCheck,
});

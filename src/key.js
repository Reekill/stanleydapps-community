import { readFileSync } from "node:fs";
import { join } from "node:path";
process.stdout.write(
  readFileSync(join(process.env.DATA_DIR || "data", "owner.key"), "utf8") +
    "\n",
);

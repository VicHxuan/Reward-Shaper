// Include exact notices for dependencies bundled into the local viewer.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const target = resolve(root, "src/reward_shaper/static");
await mkdir(target, { recursive: true });
let notices = "Third-party software bundled in the Reward-Shaper viewer\n\n";
for (const name of [
  "react",
  "react-dom",
  "scheduler",
  "three",
  "uplot",
  "lucide-react",
]) {
  const directory = resolve(root, "web/node_modules", name);
  const pkg = JSON.parse(
    await readFile(resolve(directory, "package.json"), "utf8"),
  );
  notices += `=== ${name} ${pkg.version} ===\n${await readFile(resolve(directory, "LICENSE"), "utf8")}\n\n`;
}
await writeFile(resolve(target, "THIRD_PARTY_NOTICES.txt"), notices);

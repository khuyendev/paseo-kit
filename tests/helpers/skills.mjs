// A shipped skill's text: SKILL.md followed by its references/*.md (the detail a skill loads on demand), LF line endings.
import fs from "node:fs";
import path from "node:path";
import { SHIP_DIR } from "./temp.mjs";

export function skillText(name) {
  const dir = path.join(SHIP_DIR, ".claude", "skills", name);
  const read = (p) => fs.readFileSync(p, "utf8").replace(/\r\n/g, "\n");
  const refs = path.join(dir, "references");
  const extra = fs.existsSync(refs) ? fs.readdirSync(refs).filter((f) => f.endsWith(".md")).sort().map((f) => read(path.join(refs, f))) : [];
  return [read(path.join(dir, "SKILL.md")), ...extra].join("\n");
}

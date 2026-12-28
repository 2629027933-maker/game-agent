import { fileURLToPath } from "node:url";
import { loadProject } from "./projects.mjs";
import { compile } from "./policy.mjs";
import { writeFileSync } from "node:fs";

const [, , project = "escape", output] = process.argv;
const pack = compile(loadProject(fileURLToPath(new URL("./projects", import.meta.url)), project));
const gaps = pack.table.filter(row => !row.levels[0]).length;
console.error(project + " · " + pack.table.length + " 种快照 · 一级缺口 " + gaps);
const json = JSON.stringify(pack, null, 2);
if (output) writeFileSync(output, json, { flag: "wx" });
else console.log(json);

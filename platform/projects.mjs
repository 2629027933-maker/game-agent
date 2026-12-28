import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const key = value => typeof value === "string" && /^[a-z][a-z0-9_-]{0,39}$/.test(value) &&
  !["constructor", "prototype", "__proto__"].includes(value);
const object = value => value && typeof value === "object" && !Array.isArray(value);
const words = value => typeof value === "string" && value.trim().length > 0;
const status = ["verified", "uncertain", "missing"];

export function validate(project, id) {
  const require = (condition, message) => { if (!condition) throw new Error(id + ": " + message); };
  require(object(project) && key(id) && project.id === id && words(project.name) && words(project.goal) &&
    Number.isSafeInteger(project.version) && project.version > 0, "检查 id、name、goal 和 version");
  require(object(project.fields) && Object.keys(project.fields).length > 0, "需要 fields");
  for (const [field, spec] of Object.entries(project.fields)) {
    require(key(field) && object(spec) && words(spec.label) && object(spec.values) &&
      Object.entries(spec.values).every(([value, label]) => key(value) && words(label)) &&
      typeof spec.initial === "string" && Object.hasOwn(spec.values, spec.initial), "状态字段无效: " + field);
  }
  require(object(project.evidence), "需要 evidence");
  for (const record of Object.values(project.evidence)) {
    require(object(record) && status.includes(record.status) && words(record.text), "证据无效");
  }
  const patch = value => object(value) && Object.entries(value).every(([field, value]) =>
    Object.hasOwn(project.fields, field) && typeof value === "string" &&
    Object.hasOwn(project.fields[field].values, value));
  if(project.lobby!==undefined){
    const p=project.lobby;
    require(object(p)&&[p.kind,p.format,p.description,p.duration].every(words)&&key(p.theme)&&(p.cover===undefined||key(p.cover))&&Number.isSafeInteger(p.order),
      "大厅展示字段无效");
    require(Array.isArray(p.finish)&&p.finish.every(x=>object(x)&&patch(x.when)&&["success","failed"].includes(x.status)&&words(x.text)),
      "大厅结局配置无效");
    require(Array.isArray(p.phases)&&p.phases.every(x=>object(x)&&patch(x.when)&&words(x.title)&&words(x.detail)&&
      (x.stats===undefined||Array.isArray(x.stats)&&x.stats.every(pair=>Array.isArray(pair)&&pair.length===2&&pair.every(words)))),
      "大厅阶段配置无效");
  }
  for (const group of ["actions", "hints"]) {
    require(Array.isArray(project[group]), "需要 " + group);
    const ids = new Set();
    for (const item of project[group]) {
      require(object(item) && key(item.id) && !ids.has(item.id) && patch(item.when), group + " 的 ID 或适用条件有误");
      ids.add(item.id);
      if (group === "actions") {
        require((item.developerOnly===undefined||typeof item.developerOnly==="boolean") && words(item.label) && patch(item.set) && Object.keys(item.set).length > 0, "动作需要有效状态改动");
      } else {
        require((item.enabled === undefined || typeof item.enabled === "boolean") && [1, 2, 3].includes(item.level) && words(item.text) &&
          (item.topic === undefined || words(item.topic)) &&
          (item.adaptiveOnly === undefined || typeof item.adaptiveOnly === "boolean") &&
          (item.keywords === undefined || Array.isArray(item.keywords) && item.keywords.length <= 12 && item.keywords.every(word => words(word) && word.length <= 40)) &&
          Array.isArray(item.refs) && item.refs.length > 0 &&
          item.refs.every(ref => typeof ref === "string" && Object.hasOwn(project.evidence, ref)),
          "提示需要有效级别、正文和证据 ID");
      }
    }
  }
  if(project.lobby?.moves!==undefined){
    require(object(project.lobby.moves)&&Object.entries(project.lobby.moves).every(([id,x])=>
      project.actions.some(a=>a.id===id)&&object(x)&&[x.title,x.detail,x.cost,x.symbol].every(words)),"大厅操作展示无效");
  }
  return project;
}

export function loadProject(folder, id) {
  if (!key(id)) throw new Error("无效项目 ID");
  const raw = readFileSync(join(folder, id + ".json"), "utf8").replace(/^\uFEFF/, "");
  return { ...validate(JSON.parse(raw), id), tag: createHash("sha256").update(raw).digest("hex") };
}

export function listProjects(folder) {
  return readdirSync(folder, { withFileTypes: true }).filter(entry => entry.isFile() && entry.name.endsWith(".json"))
    .map(entry => {
      const id = entry.name.slice(0, -5);
      try {
        const { name, version, lobby, goal } = loadProject(folder, id);
        const presentation=lobby&&(({order,kind,format,description,theme,duration,cover})=>({order,kind,format,description,theme,duration,cover}))(lobby);
        return { id, name, version, goal, ...(presentation?{lobby:presentation}:{}) };
      } catch (error) {
        return { id, error: error.message };
      }
    });
}

export function normalize(project, state = {}) {
  return Object.fromEntries(Object.entries(project.fields).map(([field, spec]) => [
    field, typeof state[field] === "string" && Object.hasOwn(spec.values, state[field]) ? state[field] : spec.initial,
  ]));
}

export function matches(state, when) {
  return Object.entries(when).every(([field, value]) => state[field] === value);
}



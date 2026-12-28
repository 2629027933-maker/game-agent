import { openDesign } from "./design.mjs";
import { seedDesignDemo } from "./design-demo.mjs";
import { answer } from "./insights.mjs";
import { candidates } from "./policy.mjs";
import { adaptiveCandidates, readMemory, memoryEvent, memorySummary, newMemory } from "./agent.mjs";
import { autoplay } from "./autoplay.mjs";
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { openStore } from "./store.mjs";
import { listProjects, loadProject, matches, normalize } from "./projects.mjs";
import { ollamaModel } from "./ollama.mjs";
import { openPlaytests } from "./playtests.mjs";

const local = name => fileURLToPath(new URL(name, import.meta.url));
const prompt = readFileSync(local("./prompts/companion.txt"), "utf8");
const assets = new Map([
  ["/", ["index.html", "text/html"]],
  ["/analysis.js", ["analysis.js", "text/javascript"]],
  ["/codex.js", ["codex.js", "text/javascript"]],
  ["/codex.css", ["codex.css", "text/css"]],
  ["/lobby.js", ["lobby.js", "text/javascript"]],
  ["/lobby.css", ["lobby.css", "text/css"]],
  ["/design.js", ["design.js", "text/javascript"]],
  ["/design.css", ["design.css", "text/css"]],
  ["/app.js", ["app.js", "text/javascript"]],
  ["/style.css", ["style.css", "text/css"]],
].map(([url, [file, type]]) => [url, [readFileSync(local("./public/" + file)), type]]));
const levels = [1, 2, 3];

class RequestError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const fail = (status, message) => { throw new RequestError(status, message); };

async function readBody(req, maxBytes = 8192) {
  if (req.headers["content-type"]?.split(";")[0] !== "application/json") fail(415, "需要 JSON 请求");
  let size = 0;
  const chunks = [];
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > maxBytes) fail(413, "请求过大");
    chunks.push(chunk);
  }
  try {
    const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (body && typeof body === "object" && !Array.isArray(body)) return body;
  } catch {}
  fail(400, "请求体需要 JSON 对象");
}

function nextHintLevel(project, state, current) {
  const next = levels.find(level => level > current.level && project.hints.some(hint =>
    hint.enabled !== false && hint.level === level && hint.topic === current.topic && matches(state, hint.when)));
  return next ?? null;
}

async function suggest(project, state, level, text, model, origin, previous, memory, avoid) {
  if (!levels.includes(level) || typeof text !== "string" || text.length > 300) fail(400, "检查提示级别和问题长度");
  const adaptive = memory && adaptiveCandidates(project, state, level, text, previous, memory, avoid);
  const shortlist = adaptive?.shortlist ?? candidates(project, state, level, text, previous);
  const best = shortlist[0] ?? null;
  const decide = (hint, mode, reason) => ({
    hint, mode, trace: { policy: 1, reason, candidates: shortlist.map(item => item.id), selected: hint?.id ?? null, ...(adaptive ? { adaptive: { reason: adaptive.reason, considered: adaptive.candidates } } : {}) },
  });
  if (!model || !best || (adaptive && shortlist.length === 1)) return decide(best, "rules", best ? "ranked" : "empty");
  const refs = new Set(shortlist.flatMap(hint => hint.refs));
  try {
    const result = await model([
      { role: "system", content: prompt },
      { role: "user", content: JSON.stringify({
        project: project.name, goal: project.goal, state, level, text, origin,
        candidates: shortlist.map(({ id, text, level, refs }) => ({ id, text, level, refs })),
        evidence: Object.fromEntries([...refs].map(id => [id, project.evidence[id]])),
      }) },
    ]);
    if (result && Object.keys(result).length === 1 && Object.hasOwn(result, "hintId")) {
      if (result.hintId === null) return decide(best, "fallback", "abstain");
      const hint = shortlist.find(item => item.id === result.hintId);
      if (hint) return decide(hint, "model", "validated");
    }
  } catch { return decide(best, "fallback", "unavailable"); }
  return decide(best, "fallback", "invalid");
}

export function createPlatform({
  projects = local("./projects"), database = local("./.local"), model, demo = false,
} = {}) {
  const stores = new Map();
  let inFlight = 0;
  let playtests, design;
  function records() { return playtests ??= openPlaytests(join(database,"escape-playtests.sqlite")); }
  function research() { return design ??= openDesign(join(database,"design-research.sqlite"),records()); }
  if (demo) seedDesignDemo(records(),research(),database);

  async function generate(...args) {
    if (!args[4]) return suggest(...args);
    if (inFlight >= 2) {
      args[4] = undefined;
      const result = await suggest(...args);
      return { ...result, mode: "fallback", trace: { ...result.trace, reason: "busy" } };
    }
    inFlight++;
    // A stuck adapter must not delay gameplay or free its slot before settling.
    const pending = suggest(...args).finally(() => { inFlight--; });
    let timer;
    try {
      const response = await Promise.race([pending, new Promise(resolve => {
        timer = setTimeout(resolve, 350);
      })]);
      if (response) return response;
      args[4] = undefined;
      const fallback = await suggest(...args);
      return { ...fallback, mode: "fallback", trace: { ...fallback.trace, reason: "timeout" } };
    } finally { clearTimeout(timer); }
  }

  const app = createServer(async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Content-Security-Policy", "default-src 'self'; frame-ancestors 'none'");
    const json = (status, result) => res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" }).end(JSON.stringify(result));
    try {
      const host = req.headers.host;
      if (!["127.0.0.1:", "localhost:"].some(prefix => host === prefix + req.socket.localPort) ||
          (req.headers.origin && req.headers.origin !== "http://" + host)) fail(403, "只接受本机同源请求");
      if(req.method==="GET"&&req.url==="/api/projects/cards/codex"){
        json(200,JSON.parse(readFileSync(local("./data/cards-codex.json"),"utf8")));
        return;
      }
      const cardArt=/^\/card-art\/([a-z][a-z0-9_-]{0,39})\.png$/.exec(req.url);
      if(req.method==="GET"&&cardArt){
        let body;
        try { body=readFileSync(local("./public/card-art/"+cardArt[1]+".png")); }
        catch(error){ if(error.code==="ENOENT")fail(404,"卡图不存在"); throw error; }
        res.writeHead(200, {"Content-Type":"image/png","Cache-Control":"public, max-age=3600"}).end(body);
        return;
      }
      const cover = /^\/covers\/([a-z][a-z0-9_-]{0,39})\.png$/.exec(req.url);
      if(req.method==="GET"&&cover){
        let body;
        try { body=readFileSync(local("./public/covers/"+cover[1]+".png")); }
        catch(error){ if(error.code==="ENOENT")fail(404,"封面不存在"); throw error; }
        res.writeHead(200, {"Content-Type":"image/png","Cache-Control":"public, max-age=300"}).end(body);
        return;
      }
      if (req.method === "GET" && assets.has(req.url)) {
        const [body, type] = assets.get(req.url);
        res.writeHead(200, { "Content-Type": type + "; charset=utf-8" }).end(body);
        return;
      }
      if (req.method === "GET" && req.url === "/api/workspace") {
        json(200, { workspace: 2, design: true, demo });
        return;
      }
      if (req.method === "GET" && req.url === "/api/projects") {
        json(200, listProjects(projects));
        return;
      }
      const designRoute = /^\/api\/projects\/escape\/design(?:\/(feedback|classify|remove|draft|experiment|evaluate|remove-experiment))?$/.exec(req.url);
      if(designRoute){
        const operation=designRoute[1], store=research();
        if(!operation && req.method==="GET") json(200,{...store.overview(), demo});
        else if(operation && req.method==="POST"){
          const body=await readBody(req);
          let result;
          switch(operation){
            case "feedback": result=store.feedback(body); break;
            case "classify": result=store.classify(body.id,body); break;
            case "remove": store.remove(body.id); result={removed:true}; break;
            case "draft": result=store.draft(body); break;
            case "experiment": result=store.experiment(body); break;
            case "remove-experiment": store.removeExperiment(body); result={removed:true}; break;
            case "evaluate": result=store.evaluate(body.id); break;
          }
          json(200,result);
        } else fail(405,"请求方法错误");
        return;
      }
      const playtestRoute = /^\/api\/projects\/escape\/playtests(?:\/(comparison|insights|[0-9a-f-]{36})(?:\/(reproduction|classification|control|related|ask))?)?$/.exec(req.url);
      if (playtestRoute) {
        const [, id, subroute] = playtestRoute;
        playtests ??= openPlaytests(join(database, "escape-playtests.sqlite"));
        if (id === "insights") {
          if (req.method !== "GET" || subroute) fail(405, "仅允许读取聚合数据");
          json(200, playtests.insights());
        } else if (subroute === "ask" && id !== "comparison" && req.method === "POST") {
          json(200, answer(playtests, id, await readBody(req)));
        } else if (subroute === "related" && req.method === "GET" && id !== "comparison") {
          json(200, playtests.related(id));
        } else if (subroute === "control" && req.method === "GET" && id !== "comparison") {
          json(200, playtests.control(id));
        } else if (subroute === "reproduction" && id !== "comparison") {
          if (req.method === "GET") json(200, playtests.getReproduction(id));
          else if (req.method === "POST") json(200, playtests.saveReproduction(id, await readBody(req)));
          else fail(405, "请求方法错误");
        } else if (subroute === "classification" && id !== "comparison" && req.method === "POST") {
          json(200, playtests.classify(id, await readBody(req)));
        } else if (req.method === "GET" && !subroute) {
          json(200, id === "comparison" ? playtests.comparison() : id ? playtests.get(id) : playtests.list());
        } else if (req.method === "POST" && !id) {
          json(200, playtests.accept(await readBody(req, 262144)));
        } else {
          fail(405, "请求方法错误");
        }
        return;
      }
      const match = /^\/api\/projects\/([a-z][a-z0-9_-]{0,39})\/(state|action|player-action|hint|review|feedback|reset|engine-hint|autoplay|forget-memory)$/.exec(req.url);
      if (!match) fail(404, "接口不存在");
      const [, id, action] = match;
      if (req.method !== (action === "state" ? "GET" : "POST")) fail(405, "请求方法错误");
      const body = action === "state" ? {} : await readBody(req);
      let project;
      try { project = loadProject(projects, id); }
      catch (error) { fail(error.code === "ENOENT" ? 404 : 422, "项目配置无法读取或校验失败"); }

      if (action === "autoplay") {
        json(200, autoplay(project, body));
        return;
      }

      if (action === "engine-hint") {
        if (!body.state || typeof body.state !== "object" || Array.isArray(body.state) ||
            Object.keys(body.state).length !== Object.keys(project.fields).length ||
            Object.entries(project.fields).some(([field, spec]) => typeof body.state[field] !== "string" || !Object.hasOwn(spec.values, body.state[field])) ||
            !Number.isSafeInteger(body.revision) || body.revision < 1) fail(400, "引擎快照或修订号无效");
        const result = await generate(project, body.state, body.level, body.text ?? "", model, "engine");
        if (loadProject(projects, id).tag !== project.tag) fail(409, "项目配置已更新，请重试");
        json(200, { ...result, revision: body.revision, projectVersion: project.version });
        return;
      }

      if (!stores.has(id)) stores.set(id, openStore(join(database, id + ".sqlite")));
      const store = stores.get(id);
      const saved = store.load();
      const generation = saved?.generation ?? 0;
      const stored = saved?.snapshot;
      let state = normalize(project, stored?.state);
      let memory = readMemory(stored, project.tag);
      let proposal = stored?.tag === project.tag ? stored.proposal : null;
      const token = version => id + ":" + version + ":" + project.tag;
      const choices = () => project.actions.filter(item => matches(state, item.when));
      const moreLevel = () => proposal?.status === "revealed" ? nextHintLevel(project, state, proposal.hint) : null;
      function view(version, events) {
        return {
          id, name: project.name, goal: project.goal, version: project.version, state,
          fields: project.fields, evidence: project.evidence, token: token(version), events,
          activity: store.summary(), memory: memorySummary(memory), actions: choices().map(({ id, label, developerOnly }) => ({ id, label, ...(developerOnly ? { developerOnly } : {}) })),
          lobby: project.lobby && {
            stage: project.lobby.phases.find(x=>matches(state,x.when)),
            finish: project.lobby.finish.find(x=>matches(state,x.when)), moves: project.lobby.moves,
          },
          proposal: proposal && {
            status: proposal.status, mode: proposal.mode,
            trace: proposal.status === "revealed" ? proposal.trace : undefined,
            level: proposal.hint?.level,
            hint: proposal.status === "revealed" ? proposal.hint : null,
            nextLevel: moreLevel(), feedback: proposal.feedback ?? null,
          },
        };
      }

      if (action === "state") {
        json(200, view(generation, saved?.events ?? []));
        return;
      }
      if (body.token !== token(generation)) fail(409, "项目状态或配置已更新，请重试");
      const events = [];
      if (stored && stored.tag !== project.tag) events.push({ kind: "config", label: "使用已更新的项目配置", version: project.version });
      if (action === "forget-memory") {
        memory = { ...newMemory(), tag: project.tag };
        proposal = null;
      } else if (["action","player-action","reset"].includes(action)) {
        const choice = action === "reset" ? null : choices().find(item => item.id === body.id && (action !== "player-action" || !item.developerOnly));
        if (action !== "reset" && !choice) fail(409, "当前不能执行该操作");
        if (proposal?.status === "pending") events.push({ kind: "stale", label: "旧提示失效" });
        if (choice && proposal?.status === "revealed") {
          events.push({ kind: "action_after_hint", label: "查看提示后操作", hintId: proposal.hint.id, actionId: choice.id });
        }
        const nextState = action === "reset" ? normalize(project) : { ...state, ...choice.set };
        if (action === "reset") memoryEvent(memory, "resets");
        if (action === "player-action") {
          memoryEvent(memory, "actions");
          if (proposal?.status === "revealed" && !matches(state, choice.set)) memoryEvent(memory, "stateChangesAfterHint", proposal.hint);
          const before = project.lobby?.finish.find(item => matches(state, item.when));
          const after = project.lobby?.finish.find(item => matches(nextState, item.when));
          if (!before && after) memoryEvent(memory, after.status === "success" ? "wins" : "losses");
        }
        state = nextState;
        proposal = null;
        events.push({ kind: action === "player-action" ? "action" : action, label: choice?.label ?? "重置演示" });
      } else if (action === "hint") {
        const previous = body.more === true && proposal?.status === "revealed" ? proposal.hint : undefined;
        const level = body.more === true ? moreLevel() : body.level;
        if (body.more === true && level === null) fail(409, "当前没有更具体的提示");
        const text = previous ? previous.topic ?? "" : body.text ?? "";
        const adaptive = body.adaptive === true;
        const avoid = adaptive && body.alternate === true && proposal?.status === "revealed" && proposal.hint.level === level ? proposal.hint.id : undefined;
        const result = await generate(project, state, level, text, model, "demo", previous, adaptive ? memory : undefined, avoid);
        memoryEvent(memory, "requests");
        if (loadProject(projects, id).tag !== project.tag) fail(409, "项目配置已更新，请重试");
        proposal = { ...result, status: result.hint ? "pending" : "empty" };
        events.push({ kind: "hint", label: "请求提示", hintId: result.hint?.id, mode: result.mode, level });
      } else if (action === "feedback") {
        if (proposal?.status !== "revealed" || proposal.feedback) fail(409, "只有已查看且未评价的提示可以评价");
        if (!["helpful", "unhelpful"].includes(body.rating)) fail(400, "请选择有帮助或没帮助");
        proposal.feedback = body.rating;
        memoryEvent(memory, body.rating, proposal.hint);
        events.push({
          kind: body.rating, label: body.rating === "helpful" ? "提示有帮助" : "提示没帮助",
          hintId: proposal.hint.id, level: proposal.hint.level, mode: proposal.mode,
        });
      } else {
        if (proposal?.status !== "pending") fail(409, "提示已处理或失效");
        if (!["reveal", "dismiss"].includes(body.decision)) fail(400, "请选择查看或跳过");
        proposal.status = body.decision === "reveal" ? "revealed" : "dismissed";
        memoryEvent(memory, body.decision === "reveal" ? "reveals" : "dismissals", proposal.hint);
        events.push({ kind: proposal.status, label: body.decision === "reveal" ? "查看提示" : "跳过提示", hintId: proposal.hint.id });
      }
      const stamped = events.map(event => ({ ...event, at: new Date().toISOString(), projectVersion: project.version }));
      const next = store.save(generation, { state, proposal, tag: project.tag, memory }, stamped);
      if (next === null) fail(409, "另一个请求已更新进度，请重试");
      json(200, view(next, store.load().events));
    } catch (error) {
      json(error.status ?? 500, { error: error.status ? error.message : "请求失败，请检查服务控制台与配置" });
      if (!error.status) console.error(error.message);
    }
  });
  app.on("close", () => {
    for (const store of stores.values()) store.close();
    design?.close();
    playtests?.close();
  });
  return app;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const demo = process.argv.includes("--demo");
  const port = Number(process.env.PORT ?? (demo ? 8790 : 8789));
  const model = process.env.OLLAMA_MODEL ? ollamaModel(process.env.OLLAMA_MODEL) : undefined;
  const app = createPlatform({ model, demo, ...(demo ? {database:local("./.local/design-demo-v1")} : {}) });
  app.listen(port, "127.0.0.1", () => {
    const url = "http://127.0.0.1:" + app.address().port + "/";
    console.log("Game Agent Platform: " + url);
    if (process.argv.includes("--open") && process.platform === "win32") {
      import("node:child_process").then(({ execFile }) => execFile("rundll32.exe", ["url.dll,FileProtocolHandler", url], { windowsHide: true }));
    }
  });
}




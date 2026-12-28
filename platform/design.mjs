import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

export const topics = {
  guidance: { title:"引导与可见性", action:"只改变一个视觉或空间线索，观察玩家能否在无需求助的情况下找到目标。", metric:"pickup" },
  mechanism: { title:"机关与规则理解", action:"先保持机关时序，比较有无清晰反馈时玩家对规则的理解与推进。", metric:"open" },
  interaction: { title:"操作与反馈", action:"只调整一个交互参数或反馈，复测操作命中和下一阶段达成。", metric:"slot" },
  pacing: { title:"节奏与难度", action:"保留机关结构，单独调整时长或提示时点，记录各组的达成与未知结果。", metric:"exit" },
  delight: { title:"值得保留的体验", action:"记录正向时刻及其触发条件，在下一版延续并观察是否复现。", metric:"exit" },
  other: { title:"待人工分类", action:"审核原话与关联位置，补充研究问题和可检验的预期。", metric:"exit" }
};
const kinds = ["blocked","confused","enjoyed","suggestion"];
const status = ["draft","testing","reviewed"];
const stages = { pickup:"carry", slot:"door", open:"open", exit:"exit" };
const interview = {
  guidance:"当时你准备去哪里？哪一处信息让你这么判断？",
  mechanism:"当时你以为这个机关接下来会怎样？什么让你改变了判断？",
  interaction:"你刚才想完成什么动作？按下后你留意到了什么变化？",
  pacing:"从哪一步开始你觉得需要加快、等待或重试？",
  delight:"哪一刻让你想继续玩？当时你做了什么？",
  other:"请回忆刚才那个时刻。你先注意到什么，然后做了什么？"
};
const metricNames = { pickup:"拾取雕像", slot:"成功入槽", open:"观测到开门", exit:"越过出口" };
const error = (message, status = 400) => Object.assign(Error(message), { status });
function wording(value, max, required = false) {
  if (typeof value !== "string" || value.length > max || required && !value.trim()) throw error("请检查文字长度和必填字段");
  return value.trim();
}
function topicFor(kind, words) {
  if(kind === "enjoyed") return "delight";
  if(/栅门|压力板|机关|锁住|关[上闭]|开[门启]/u.test(words)) return "mechanism";
  if(/交互|按键|准星|按了|没反应|对准|命中/u.test(words)) return "interaction";
  if(/找不到|看不|提示|方向|以为|在哪|线索/u.test(words)) return "guidance";
  if(/时间|节奏|太难|太久|太快|重来|太短/u.test(words)) return "pacing";
  return "other";
}
function stageFor(report, at) {
  if (report.timeline.some(e => e.kind === "exit_crossed" && e.at <= at)) return "exit";
  const next = report.timeline.findLast(e => e.at <= at);
  return next.state.door === "open" ? "open" : next.state.statue === "slot" ? "door"
    : next.state.statue === "carried" ? "carry" : "find";
}
function identity(r) {
  return [r.map, r.automated ? "automated" : "manual", r.schema ?? 1, r.ruleVersion ?? "", r.batchId ?? "", r.buildLabel ?? ""];
}
function cohortKey(r) { return JSON.stringify(identity(r)); }

export function openDesign(file, playtests) {
  if (file !== ":memory:") mkdirSync(dirname(file), { recursive:true });
  const db = new DatabaseSync(file);
  db.exec(`
    PRAGMA busy_timeout=2500;
    CREATE TABLE IF NOT EXISTS design_feedback (id TEXT PRIMARY KEY, payload TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS design_experiment (id TEXT PRIMARY KEY, payload TEXT NOT NULL);
  `);
  const items = name => db.prepare("SELECT payload FROM design_" + name + " ORDER BY rowid DESC").all().map(row=>JSON.parse(row.payload));
  function set(name, value) {
    db.prepare("INSERT INTO design_" + name + " VALUES (?,?) ON CONFLICT(id) DO UPDATE SET payload=excluded.payload")
      .run(value.id,JSON.stringify(value));
    return value;
  }
  function one(name,id) {
    const row = db.prepare("SELECT payload FROM design_" + name + " WHERE id=?").get(id);
    if(!row) throw error("记录不存在",404);
    return JSON.parse(row.payload);
  }
  function feedback(data) {
    if(data.consent !== true) throw error("请确认自愿提交");
    if(!kinds.includes(data.kind)) throw error("请选择反馈类型");
    const note = wording(data.note ?? "",600);
    const expected = wording(data.expected ?? "",300);
    if(typeof data.sessionId !== "string") throw error("请选择关联会话");
    const r = playtests.get(data.sessionId);
    const first = r.timeline[0].at;
    const last = r.timeline.at(-1).at;
    if(!Number.isFinite(data.at) || data.at < first || data.at > last) throw error("标记时间必须落在记录范围内");
    return set("feedback", {id:randomUUID(), sessionId:r.id, at:data.at, kind:data.kind, note, expected,
      topic:topicFor(data.kind,note+" "+expected), reviewed:false, createdAt:new Date().toISOString(), revision:1});
  }
  function classify(id,{topic,revision}) {
    if(!Object.hasOwn(topics,topic)) throw error("请选择有效主题");
    const row = one("feedback",id);
    if(row.revision !== revision) throw error("反馈有更新，请重新加载",409);
    return set("feedback", {...row,topic,reviewed:true,revision:row.revision+1});
  }
  function overview() {
    const summaries=playtests.list().map(row=>({...row, schema:row.schema??1}));
    const ids=new Set(summaries.map(r=>r.id));
    const reports=new Map();
    const cohorts = new Map(), receipts = [];
    for(const r of summaries){
      const key = cohortKey(r);
      if(!cohorts.has(key)) cohorts.set(key,{key,map:r.map,source:r.automated?"automated":"manual", schema:r.schema??1,
        rule:r.ruleVersion??"",batch:r.batchId??"",build:r.buildLabel??"",count:0});
      cohorts.get(key).count++;
    }
    for(const row of items("feedback")){
      if(!ids.has(row.sessionId))continue;
      if(!reports.has(row.sessionId))reports.set(row.sessionId,playtests.get(row.sessionId));
      const r = reports.get(row.sessionId);
      const event = r.timeline.findLast(e=>e.at<=row.at);
      receipts.push({...row,scope:cohortKey(r),stage:stageFor(r,row.at),event:event.label,eventAt:event.at, state:event.state,
        partial:r.truncated, build:r.buildLabel, outcome:r.outcome, rule:r.ruleVersion??""});
    }
    return {cohorts:[...cohorts.values()], receipts, experiments:items("experiment")};
  }
  function draft({scope,topic}) {
    if(!Object.hasOwn(topics,topic)) throw error("请选择主题");
    const view=overview();
    const cohort=view.cohorts.find(c=>c.key===scope);
    if(!cohort) throw error("当前批次不存在");
    const entries=view.receipts.filter(r=>r.scope===scope&&r.topic===topic);
    if(!entries.length) throw error("该批次没有此类反馈");
    const ids=[...new Set(entries.map(r=>r.sessionId))];
    const signal=topics[topic];
    const seen = entries.map(x=>x.note+" "+x.expected).join("\n");
    let proposal = signal.action, metric=signal.metric;
    let hypotheses = ["反馈可能来自关卡呈现或操作条件。先核对有相同观察但顺利推进的会话。"];
    if(topic==="mechanism"){
      hypotheses = [
        "规则理解。玩家可能以为机关状态会持续，需对照原话与状态变化。",
        "执行窗口。即使知道规则，路线、等待与操作时长也可能造成阻断。"
      ];
      if(/栅门|压力板|回升/u.test(seen)){
        proposal="保持栅门时序和路线，单独增加回升前的提示。对比越过出口比例，再用场后追问区分规则理解与执行时间。";
        metric="exit";
      }
    }else if(topic==="delight"){
      hypotheses=["正向反馈可能来自自力解决的过程，也可能来自机关的视听响应。对照原话后选一个体验维度复验。"];
    }
    return {title:signal.title+"复验", proposal, metric, hypotheses, question:interview[topic],
      reason:"本批 "+cohort.count+" 场中，"+ids.length+" 场有归入本主题的自愿反馈。主题属于待复核线索。",
      evidence:entries.slice(0,6).map(({id,sessionId,at,note,event,reviewed})=>({id,sessionId,at,note,event,reviewed}))};
  }
  function experiment(data) {
    const old = data.id ? one("experiment",data.id) : null;
    if(old && old.revision!==data.revision) throw error("实验有更新，请重新加载",409);
    if(!Object.hasOwn(topics,data.topic) || !Object.hasOwn(stages,data.metric) || !status.includes(data.status)) throw error("请选择主题、指标与状态");
    if(!Array.isArray(data.evidence)||data.evidence.length<1||data.evidence.length>20 ||
      !data.evidence.every(x=>typeof x==="string"&&x.length===36)) throw error("请选择反馈证据");
    const base = wording(data.base,350,true), variant = wording(data.variant ?? "",350);
    const list=overview().cohorts;
    const a=list.find(x=>x.key===base), b=list.find(x=>x.key===variant);
    if(!a) throw error("基线批次不存在");
    if(variant && (!a.build || !a.rule || !b?.build || !b.rule || a.map!==b.map || a.source!==b.source ||
        a.schema!==b.schema || a.rule!==b.rule || a.build===b.build)) throw error("对照需同关卡、来源、格式和规则，构建号须不同");
    const evidence = [...new Set(data.evidence)];
    for(const id of evidence){
      const source=one("feedback",id);
      if(cohortKey(playtests.get(source.sessionId))!==base) throw error("证据须来自基线批次");
    }
    if(data.status==="reviewed" && (!b || !wording(data.conclusion ?? "",800,true))) throw error("完成复验需关联对照并填写人工结论");
    return set("experiment",{id:old?.id??randomUUID(), revision:(old?.revision??0)+1, title:wording(data.title,100,true),
      topic:data.topic, proposal:wording(data.proposal,900,true), metric:data.metric, base, variant, evidence,
      status:data.status, question:wording(data.question ?? interview[data.topic],240), conclusion:wording(data.conclusion??"",800), updatedAt:new Date().toISOString()});
  }
  function evaluate(id) {
    const plan=one("experiment",id);
    const names=[plan.base,plan.variant].filter(Boolean);
    const groups=names.map(key=>({key,total:0,advance:0,failed:0,unknown:0,excluded:0,ids:[]}));
    for(const row of playtests.list()){
      const bucket=groups.find(x=>x.key===cohortKey(row));
      if(!bucket)continue;
      const r=playtests.get(row.id);
      bucket.total++;
      if(!r.path.eligible){ bucket.excluded++;continue; }
      const record=r.path.rows.find(x=>x.key===stages[plan.metric]);
      if(record?.at!==null&&record?.at!==undefined){bucket.advance++;bucket.ids.push({id:r.id,at:record.at});}
      else if(r.outcome==="unknown" || r.outcome==="completed")bucket.unknown++;
      else bucket.failed++;
    }
    return { metric:metricNames[plan.metric], groups };
  }
  return { feedback, classify, overview, draft, experiment, evaluate,
    removeExperiment({id,revision}){
      const row=one("experiment",id);
      if(row.revision!==revision)throw error("实验有更新，请重新加载",409);
      db.prepare("DELETE FROM design_experiment WHERE id=?").run(id);
    }, remove(id){one("feedback",id);
      if(items("experiment").some(x=>x.evidence.includes(id))) throw error("该反馈已用于实验，请先从实验移除证据",409);
      db.prepare("DELETE FROM design_feedback WHERE id=?").run(id);
    }, close:()=>db.close() };
}

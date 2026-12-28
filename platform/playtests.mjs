import { summarize, milestones } from "./insights.mjs";
import { sensorData, analyzeMovement, diagnose } from "./behavior.mjs";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";

const sessionId = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const kinds = ["start", "interact", "state", "hint_requested", "hint_shown", "exit_crossed", "end"];
const stageNames = {
  find: "寻找雕像",
  carry: "寻找并使用匹配锁槽",
  door: "等待出口门打开",
  open: "出口门已打开",
};
const stageAt = state => state.door === "open" ? "open"
  : state.statue === "slot" ? "door" : state.statue === "carried" ? "carry" : "find";
const conflicts = (status, message) => Object.assign(new Error(message), { status });
const text = (value, limit) => typeof value === "string" && value.length > 0 && value.length <= limit;

function validate(body) {
  const { id, startedAt, map, build, events, truncated, automated = false } = body;
  if (typeof id !== "string" || !sessionId.test(id) || !text(startedAt, 40) ||
      !Number.isFinite(Date.parse(startedAt)) || !text(map, 200) || !text(build, 200) ||
      typeof truncated !== "boolean" || typeof automated !== "boolean" || !Array.isArray(events) || events.length < 2 || events.length > 500 ||
      events[0]?.kind !== "start" || events.at(-1)?.kind !== "end") {
    throw conflicts(400, "试玩会话格式无效");
  }

  let previous = 0;
  const normalized = events.map((event, index) => {
    if (!event || typeof event !== "object") throw conflicts(400, "事件必须是对象");
    const { at, kind, state, detail, level } = event ?? {};
    if (!Number.isFinite(at) || at < previous || at > 86_400_000 ||
        !kinds.includes(kind) || (kind === "start" && index !== 0) ||
        (kind === "end" && index !== events.length - 1) ||
        !["room", "carried", "slot"].includes(state?.statue) ||
        !["closed", "open"].includes(state?.door) ||
        !["unknown", "triggered"].includes(state?.plate) ||
        (kind === "interact" && !["miss", "pickup", "lock", "other"].includes(detail)) ||
        (kind === "end" && !["manual", "level_exit", "quit", "restart", "load"].includes(detail)) ||
        (detail !== undefined && !text(detail, 500)) ||
        (level !== undefined && ![1, 2, 3].includes(level))) {
      throw conflicts(400, "试玩事件、时间顺序或密室状态无效");
    }
    previous = at;
    return { at, kind, state: { statue: state.statue, door: state.door, plate: state.plate }, detail, level };
  });
  const tags = {};
  for (const key of ["batchId","buildId","ruleVersion","attemptId"]) {
    if (body[key] !== undefined) {
      if (!text(body[key],80) || !body[key].trim()) throw conflicts(400, "无效的会话标识 " + key);
      tags[key] = body[key].trim();
    }
  }
  return { id, startedAt, map, build, truncated, automated, events: normalized, ...tags, ...sensorData(body,normalized) };
}

export function describeEvent(event, prior) {
  const { kind, state, detail, level } = event;
  switch (kind) {
    case "start": return "开始记录";
    case "exit_crossed": return "越过出口";
    case "end": return { manual: "停止录制", quit: "主动退出", restart: "重新开始", load: "读取存档", level_exit: "离开关卡" }[detail];
    case "interact": return { miss: "交互未命中", pickup: "尝试拾取物件", lock: "尝试操作锁槽", other: "尝试操作其他物件" }[detail] ?? "尝试交互";
    case "hint_requested": return "请求第 " + (level ?? "未知") + " 级提示";
    case "hint_shown": return "展示第 " + (level ?? "未知") + " 级提示" + (detail ? "（" + detail + "）" : "");
    case "state": {
      const changes = [];
      if (state.statue !== prior?.statue) changes.push({ room: "雕像回到房间", carried: "雕像在手中", slot: "雕像已入槽" }[state.statue]);
      if (state.door !== prior?.door) changes.push(state.door === "open" ? "出口门打开" : "出口门关闭");
      if (state.plate !== prior?.plate && state.plate === "triggered") changes.push("压力板触发");
      return changes.join("、") || "刷新关卡状态";
    }
  }
}

function report(session) {
  const { events, ...metadata } = session;
  const first = events[0];
  const last = events.at(-1);
  const observed = session.truncated ? events.slice(0, -1) : events;
  const coverageEnd = observed.at(-1).at;
  const clock = (event, stage) => (stage === "door" ? event.simMs : event.activeMs) ?? event.at;
  const openedAt = events.find(event => event.state.door === "open")?.at ?? null;
  const stages = [];
  let passage;
  for (const event of observed) {
    const stage = stageAt(event.state);
    if (passage?.stage !== stage) {
      if (passage) {
        passage.end = event.at;
        passage.duration = clock(event,passage.stage) - passage.offset;
      }
      passage = { stage, label: stageNames[stage], start: event.at, end: coverageEnd, offset:clock(event,stage), duration:clock(observed.at(-1),stage)-clock(event,stage), interactions: 0, hintsRequested: 0, hintsShown: 0 };
      stages.push(passage);
    }
    if (event.kind === "interact") passage.interactions++;
    if (event.kind === "hint_requested") passage.hintsRequested++;
    if (event.kind === "hint_shown") passage.hintsShown++;
  }
  const timeline = events.map((event, index) => ({ ...event, label: describeEvent(event, events[index - 1]?.state) }));

  const findings = stages
    .filter(step => step.stage !== "open")
    .map(step => {
      const {duration} = step;
      if (step.stage === "door" && duration >= 8000) {
        return {
          ...step, duration, kind: "door_delay",
          observation: "雕像已入槽，连续记录中出口门至少 8 秒未达到开启位置。",
          check: "检查锁槽触发是否传到门的移动组件，并核对实际移动目标和所需时间。",
        };
      }
      if (step.stage !== "door" && (duration >= 20000 || step.interactions >= 3)) {
        return {
          ...step, duration, kind: "slow_progress",
          observation: "该步骤持续至少 20 秒或记录到至少 3 次交互。",
          check: step.stage === "find" ? "检查雕像的可见性和拾取提示。"
            : "检查雕像与锁槽的对应线索，以及交互反馈是否清楚。",
        };
      }
      return null;
    })
    .filter(Boolean)
    .sort((a, b) => Number(b.kind === "door_delay") - Number(a.kind === "door_delay") || b.duration - a.duration);

  const result = {
    ...metadata, movement:analyzeMovement(session.samples), activeDuration: last.activeMs === undefined ? null : last.activeMs-first.activeMs,
    outcome: events.some(e => e.kind === "exit_crossed") ? "completed"
      : ["quit", "restart", "load"].includes(last.detail) ? last.detail : "unknown",
    hintReview: evaluateHints(observed), duration: last.at - first.at, openedAt,
    finalState: last.state, lastStage: stageNames[stageAt(last.state)],
    stages, findings, timeline,
  };
  result.diagnosis = diagnose(result);
  result.path = milestones(result);
  return result;
}

// Only an observed next milestone can resolve a hint. Never infer intent from silence.
function evaluateHints(events) {
  const order = ["find", "carry", "door", "open", "exit"];
  const reviews = [];
  let active;
  for (const e of events) {
    const stage = e.kind === "exit_crossed" ? "exit" : stageAt(e.state);
    if (active) {
      const elapsed = (e.activeMs ?? e.at) - active.clock;
      if (elapsed > 60000) active.result = "expired";
      else if (stage === active.target) {
        active.result = "advanced";
        active.elapsed = elapsed;
      } else if (stage !== active.stage) active.result = "unknown";
      else if (elapsed === 60000) active.result = "expired";
      else if (e.kind === "hint_shown" && e.detail && e.detail === active.id && e.level === active.level) continue;
      else if (e.kind === "hint_shown") active.result = "unknown";
      else continue;
      active = null;
    }
    if (e.kind === "hint_shown") {
      active = { at: e.at, clock:e.activeMs ?? e.at, id: e.detail, level: e.level, stage,
        target: order[order.indexOf(stage) + 1], result: "unknown" };
      reviews.push(active);
    }
  }
  return reviews;
}

function median(values) {
  if (!values.length) return null;
  values.sort((a, b) => a - b);
  const middle = Math.floor(values.length / 2);
  return values.length % 2 ? values[middle] : (values[middle - 1] + values[middle]) / 2;
}

export function openPlaytests(file) {
  mkdirSync(dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec("PRAGMA busy_timeout = 2500");
  db.exec("CREATE TABLE IF NOT EXISTS playtest (id TEXT PRIMARY KEY, started_at TEXT NOT NULL, payload TEXT NOT NULL)");
  db.exec(`
    CREATE TABLE IF NOT EXISTS playtest_classification (
      id TEXT PRIMARY KEY, build_label TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS playtest_reproduction (
      id TEXT PRIMARY KEY, notes TEXT NOT NULL, status TEXT NOT NULL,
      revision INTEGER NOT NULL
    );
  `);
  db.exec("CREATE TABLE IF NOT EXISTS playtest_retest (id TEXT PRIMARY KEY, target TEXT NOT NULL)");
  const retest = db.prepare("SELECT target FROM playtest_retest WHERE id = ?");
  const insert = db.prepare("INSERT OR IGNORE INTO playtest VALUES (?, ?, ?)");
  const read = db.prepare("SELECT payload FROM playtest WHERE id = ?");
  const list = db.prepare(`
    SELECT p.id, p.started_at AS startedAt, json_extract(p.payload, '$.map') AS map,
      json_extract(p.payload, '$.automated') AS automated, json_extract(p.payload, '$.truncated') AS truncated,
      json_extract(p.payload, '$.build') AS build,
      json_extract(p.payload, '$.batchId') AS batchId,
      json_extract(p.payload, '$.schema') AS schema,
      json_extract(p.payload, '$.ruleVersion') AS ruleVersion,
      coalesce(json_extract(p.payload, '$.buildId'), c.build_label) AS buildLabel
    FROM playtest p LEFT JOIN playtest_classification c ON p.id = c.id
    ORDER BY julianday(p.started_at) DESC, p.id DESC
  `);
  const classification = db.prepare("SELECT build_label AS buildLabel FROM playtest_classification WHERE id = ?");
  const setClassification = db.prepare(`
    INSERT INTO playtest_classification VALUES (?, ?)
    ON CONFLICT(id) DO UPDATE SET build_label = excluded.build_label
  `);
  const clearClassification = db.prepare("DELETE FROM playtest_classification WHERE id = ?");
  const findReproduction = db.prepare("SELECT notes, status, revision FROM playtest_reproduction WHERE id = ?");
  const insertReproduction = db.prepare("INSERT OR IGNORE INTO playtest_reproduction VALUES (?, ?, ?, 1)");
  const updateReproduction = db.prepare(`
    UPDATE playtest_reproduction SET notes = ?, status = ?, revision = revision + 1 WHERE id = ? AND revision = ?
  `);
  function get(id) {
    const row = read.get(id);
    if (!row) throw conflicts(404, "找不到这份试玩报告");
    const value = report(JSON.parse(row.payload));
    return { ...value, buildLabel: value.buildId ?? classification.get(id)?.buildLabel ?? null };
  }
  function getReproduction(id) {
    const result = get(id);
    const finding = result.findings[0];
    const from = finding?.start ?? result.timeline[0].at;
    const to = finding?.end ?? result.timeline.at(-1).at;
    return {
      id, map: result.map, build: result.build, buildLabel: result.buildLabel,
      title: finding?.label ?? result.lastStage, from, to,
      observation: finding?.observation ?? ("会话结束阶段：" + result.lastStage),
      check: finding?.check ?? "按证据时间线核对关卡状态。",
      timeline: result.timeline.filter(event => event.at >= from && event.at <= to),
      saved: findReproduction.get(id) ?? null, retestId: retest.get(id)?.target ?? null,
    };
  }
  function comparison() {
    const groups = new Map();
    let excluded = 0;
    const exclusions = { unlabeled: 0, truncated: 0 };
    const cohort = list.all();
    for (const item of cohort) {
      const value = get(item.id);
      if (value.truncated || !value.buildLabel) {
        exclusions[value.buildLabel ? "truncated" : "unlabeled"]++;
        excluded++;
        continue;
      }
      const key = JSON.stringify([value.schema ?? 1,value.map, value.automated, value.buildLabel, value.batchId, value.ruleVersion]);
      let group = groups.get(key);
      if (!group) {
        group = { schema: value.schema ?? 1, batchId: value.batchId, ruleVersion: value.ruleVersion, map: value.map, automated: value.automated, buildLabel: value.buildLabel, ids: [], issues: {}, reached: { find: 0, carry: 0, door: 0, open: 0 },
          hints: { advanced: 0, expired: 0, unknown: 0 }, completed: 0, unknown: 0,
          count: 0, opened: 0, flagged: 0, durations: [], doorTimes: [] };
        groups.set(key, group);
      }
      group.count++;
      group.ids.push(item.id);
      for (const stage of new Set(value.stages.map(step => step.stage))) group.reached[stage]++;
      for (const stage of new Set(value.findings.map(step => step.stage))) {
        (group.issues[stage] ??= []).push(item.id);
      }
      for (const review of value.hintReview) group.hints[review.result]++;
      if (value.outcome === "completed") group.completed++;
      if (value.outcome === "unknown") group.unknown++;
      if (value.openedAt !== null) group.opened++;
      if (value.findings.length) group.flagged++;
      group.durations.push(value.duration);
      const times = value.stages.filter(step => step.stage === "door");
      if (times.length) group.doorTimes.push(times.reduce((total, step) => total + step.duration, 0));
    }
    return {
      total: cohort.length, exclusions, excluded,
      groups: [...groups.values()].map(({ durations, doorTimes, ...group }) => ({
        ...group, medianDuration: median(durations), medianDoorTime: median(doorTimes), doorSampleSize: doorTimes.length,
      })),
    };
  }
  return {
    accept(body) {
      const session = validate(body);
      const payload = JSON.stringify(session);
      if (!insert.run(session.id, session.startedAt, payload).changes && read.get(session.id).payload !== payload) {
        throw conflicts(409, "该试玩 ID 已对应另一份记录");
      }
      return get(session.id);
    },
    get,
    comparison,
    insights() {
      function* all() {
        for (const row of list.all()) yield get(row.id);
      }
      return summarize(all());
    },
    related(id) {
      const source = get(id);
      const signal = source.findings[0];
      if (!signal) return [];
      const cases = [];
      for (const row of db.prepare(`
        SELECT r.id, r.notes, t.target FROM playtest_reproduction r
        JOIN playtest_retest t ON t.id = r.id
        WHERE r.status = 'verified' AND r.id <> ? AND t.target <> ?
      `).all(id, id)) {
        const before = get(row.id);
        const after = get(row.target);
        const issue = before.findings[0];
        if (before.schema !== source.schema || after.schema !== source.schema || before.map !== source.map || before.automated !== source.automated || before.truncated ||
            before.ruleVersion !== source.ruleVersion || after.ruleVersion !== source.ruleVersion ||
            after.automated !== source.automated || !after.buildLabel ||
            issue?.kind !== signal.kind || issue.stage !== signal.stage) continue;
        const reached = after.stages.some(s => s.stage === signal.stage);
        const recurring = after.findings.some(x => x.stage === signal.stage && x.kind === signal.kind);
        const next = { find: "carry", carry: "door", door: "open" }[signal.stage];
        const advanced = after.stages.some((step, i) => step.stage === signal.stage && after.stages[i+1]?.stage === next);
        cases.push({ ...row, startedAt: before.startedAt, build: after.buildLabel,
          result: recurring ? "recurring" : reached && advanced ? "advanced" : "unknown" });
      }
      return cases.sort((a,b) => Date.parse(b.startedAt) - Date.parse(a.startedAt)).slice(0,5);
    },
    control(id) {
      const original = get(id);
      if (!original.buildLabel) return null;
      for (const row of list.all()) {
        if (row.id === id || row.map !== original.map || Boolean(row.automated) !== original.automated ||
            row.buildLabel !== original.buildLabel || (row.ruleVersion ?? undefined) !== original.ruleVersion) continue;
        const candidate = get(row.id);
        if (candidate.schema !== original.schema) continue;
        if (!candidate.truncated && candidate.openedAt !== null && !candidate.findings.length &&
            candidate.stages.some((step,i) => step.stage === "door" && candidate.stages[i+1]?.stage === "open")) return candidate;
      }
      return null;
    },
    getReproduction,
    saveReproduction(id, { notes, status, revision, retestId = null }) {
      const source = get(id);
      if (status === "verified" && !retestId) throw conflicts(400, "已复验需要关联另一场记录");
      if (retestId) {
        if (typeof retestId !== "string" || !sessionId.test(retestId)) throw conflicts(400, "无效的复验记录");
        const target = get(retestId);
        if (id === retestId || source.map !== target.map || target.truncated || !target.buildLabel)
          throw conflicts(400, "请选择同关卡、已标记构建且未截断的另一场记录");
      }
      if (typeof notes !== "string" || notes.length > 2000 ||
          !["draft", "review", "verified"].includes(status) || !Number.isSafeInteger(revision) || revision < 0) {
        throw conflicts(400, "复现卡字段无效");
      }
      db.exec("BEGIN IMMEDIATE");
      try {
        const result = revision === 0 ? insertReproduction.run(id, notes, status)
          : updateReproduction.run(notes, status, id, revision);
        if (!result.changes) throw conflicts(409, "复现卡已更新，请重新打开");
        if (retestId) db.prepare("INSERT OR REPLACE INTO playtest_retest VALUES (?, ?)").run(id, retestId);
        else db.prepare("DELETE FROM playtest_retest WHERE id = ?").run(id);
        db.exec("COMMIT");
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
      return getReproduction(id);
    },
    classify(id, { buildLabel }) {
      if (get(id).buildId) throw conflicts(409, "原始构建号不可覆盖");
      if (typeof buildLabel !== "string" || buildLabel.trim().length > 80) throw conflicts(400, "项目构建标签无效");
      if (buildLabel.trim()) setClassification.run(id, buildLabel.trim());
      else clearClassification.run(id);
      return get(id);
    },
    list: () => list.all(),
    close: () => db.close(),
  };
}
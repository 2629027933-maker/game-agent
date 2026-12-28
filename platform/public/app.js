"use strict";

const playtestsPath = "/escape/playtests";
const el = (tag, content, className) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (content != null) node.textContent = content;
  return node;
};
const screen = document.getElementById("screen");
const navigation = document.getElementById("navigation");
const notice = document.getElementById("notice");
const pages = {
  design: "反馈设计台", insights: "批次洞察", home: "项目工作台", sessions: "试玩会话", report: "诊断报告",
  hints: "提示调试", autoplay: "自动试玩", repro: "复现卡", compare: "版本对比",
};
let projects = [], sessions = [], report, reproduction, comparison, game;
let page = "home", projectId = "escape", selectedEvent = 0, filter = "all", shown = 40;
let busy = false, routeRevision = 0, compareMap = "", compareSource = "manual";
const seconds = ms => ms == null ? "—" : (ms / 1000).toFixed(1) + " 秒";
const timestamp = ms => {
  const tenths = Math.floor(ms / 100);
  return String(Math.floor(tenths / 600)).padStart(2, "0") + ":" +
    String(Math.floor(tenths / 10) % 60).padStart(2, "0") + "." + tenths % 10;
};
const date = value => new Date(value).toLocaleString("zh-CN");
const stateRows = state => [
  ["雕像", { room: "在房间", carried: "在手中", slot: "已入槽" }[state.statue]],
  ["出口门", state.door === "open" ? "已打开" : "关闭"],
  ["压力板", state.plate === "triggered" ? "已触发" : "未观察到触发"],
];
const eventNames = {
  start: "录制", end: "录制", state: "状态变化", interact: "玩家交互",
  exit_crossed: "越过出口", hint_requested: "提示请求", hint_shown: "提示展示",
};

async function request(path, body) {
  const response = await fetch("/api/projects" + path, body === undefined ? undefined : {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  const result = await response.json();
  if (!response.ok) throw Object.assign(new Error(result.error), { status: response.status });
  return result;
}
function message(value = "") {
  notice.textContent = value;
  notice.hidden = !value;
}
async function work(operation) {
  if (busy) return;
  busy = true;
  screen.setAttribute("aria-busy", "true");
  const controls = [...screen.querySelectorAll("button, input, select, textarea")].filter(control => !control.disabled);
  controls.forEach(control => { control.disabled = true; });
  message();
  try { await operation(); }
  catch (error) { message(error.message); }
  finally {
    busy = false;
    controls.forEach(control => { control.disabled = false; });
    screen.removeAttribute("aria-busy");
  }
}
function button(label, fn, primary = false) {
  const item = el("button", label, primary ? "primary" : "");
  item.type = "button";
  item.addEventListener("click", fn);
  return item;
}
function actions(...items) {
  const row = el("div", null, "actions");
  row.append(...items);
  return row;
}
function details(rows) {
  const list = el("dl");
  for (const [label, value] of rows) list.append(el("dt", label), el("dd", value ?? "—"));
  return list;
}
function card(title, nodes, subtitle) {
  const section = el("section", null, "card"), header = el("div", null, "card-heading");
  header.append(el("h2", title));
  if (subtitle) header.append(el("small", subtitle));
  section.append(header, ...nodes);
  return section;
}
function badge(label, warning = false) { return el("span", label, "badge" + (warning ? " warning" : "")); }
function heading(crumb, title, ...metadata) {
  const section = el("header"), line = el("div", null, "meta");
  line.append(...metadata.map(item => typeof item === "string" ? el("span", item) : item));
  section.append(el("p", crumb, "crumb muted"), el("h1", title), line);
  return section;
}
function selector(label, options, value, change) {
  const field = el("label", label), select = el("select");
  for (const [key, name] of options) {
    const option = el("option", name);
    option.value = key;
    select.append(option);
  }
  select.value = value;
  select.addEventListener("change", () => change(select.value));
  field.append(select);
  return field;
}
function field(label, value, max, multiline = false) {
  const wrapper = el("label", label), input = el(multiline ? "textarea" : "input");
  input.value = value ?? "";
  input.maxLength = max;
  wrapper.append(input);
  return { wrapper, input };
}
function section(className, ...items) {
  const container = el("div", null, className);
  container.append(...items);
  return container;
}
function navigate(target) {
  const hash = "#" + target;
  if (location.hash === hash) void activate();
  else location.hash = hash;
}
function refreshSessions() { return request(playtestsPath).then(result => { sessions = result; }); }
async function activate() {
  clearInterval(playback);
  const revision = ++routeRevision;
  const [route, id, seekAt] = location.hash.slice(1).split("/");
  page = route==="player-feedback" || playerPages.has(route) ? route : Object.hasOwn(pages, route) ? route : "lobby";
  document.body.classList.toggle("portal-mode",playerPages.has(page));
  screen.replaceChildren(heading("游戏 Agent", pages[page]??({lobby:"游戏大厅",play:"载入游戏",codex:"卡牌图鉴"}[page]??"试玩反馈"), "正在载入…"));
  message();
  try {
    if (["sessions", "report", "repro"].includes(page)) {
      await refreshSessions();
      if (revision !== routeRevision) return;
    }
    if (page === "report" || page === "repro") {
      const selected = id || report?.id || sessions[0]?.id;
      if (selected) {
        const result = await request(playtestsPath + "/" + encodeURIComponent(selected));
        if (revision !== routeRevision) return;
        if (report?.id !== result.id) {
          report = result; filter = "all"; shown = 40;
          const finding = report.findings[0];
          selectedEvent = Math.max(0, report.timeline.findIndex(item =>
            finding && item.at >= finding.start && item.at <= finding.end));
        } else report = result;
        if (page === "report" && seekAt && Number.isFinite(Number(seekAt))) {
          focusStamp = Number(seekAt);
          selectedEvent = dataIndex(result, focusStamp);
          shown = Math.max(shown, selectedEvent+1);
          filter = "all";
        } else focusStamp = null;
        if (page === "repro") {
          const card = await request(playtestsPath + "/" + result.id + "/reproduction");
          if (revision !== routeRevision) return;
          reproduction = card;
        }
      }
    }
    if(page === "codex"){
      const entries=await loadCodex();
      if(revision!==routeRevision)return;
      codexCards=entries;
    }
    if(page === "play"){
      const selected=lobbyCatalog().find(p=>p.id===id);
      game=null;
      if(selected){
        const currentGame=await request("/"+selected.id+"/state");
        if(revision!==routeRevision)return;
        projectId=selected.id;game=currentGame;setVisit(selected.id);
      }
    }
    if (page === "hints") {
      if (id && projects.some(item => item.id === id && !item.error)) projectId = id;
      if (projects.some(item => item.id === projectId && !item.error)) {
        const result = await request("/" + projectId + "/state");
        if (revision !== routeRevision) return;
        game = result;
      } else game = null;
    }
    if (page === "player-feedback") {
      const item=await request(playtestsPath+"/"+encodeURIComponent(id??""));
      if(revision!==routeRevision)return;
      captureReport=item;
      captureAt=seekAt!==undefined&&Number.isFinite(Number(seekAt)) ? Number(seekAt) : item.timeline.at(-1).at;
    }
    if (page === "design") await designActivate(id);
    if (page === "insights") {
      const groups = await request(playtestsPath + "/insights");
      if (revision !== routeRevision) return;
      cohorts = groups;
    }
    if (page === "compare") {
      const result = await request(playtestsPath + "/comparison");
      if (revision !== routeRevision) return;
      comparison = result;
    }
    if (revision === routeRevision) {
      render();
      if(page === "report" && focusStamp !== null) screen.querySelector(".room")?.scrollIntoView({block:"center"});
    }
  } catch (error) {
    if (revision === routeRevision) {
      message(error.message);
      screen.replaceChildren(heading("游戏 Agent", pages[page]), actions(button("重试", activate, true)));
    }
  }
}
function render() {
  clearInterval(playback);
  if(playerPages.has(page)){
    screen.replaceChildren(page==="lobby"?lobbyView():page==="codex"?codexView():playerView());
    if(page==="codex")repaintCodex();
    return;
  }
  if(page==="player-feedback"){screen.replaceChildren(playerFeedbackView());return;}
  navigation.replaceChildren(...Object.entries(pages).map(([key, label]) => {
    const link = el("a", label);
    link.href = "#" + key;
    if (key === page) link.setAttribute("aria-current", "page");
    return link;
  }));
  const views = { designView, insightsView, home, sessionsView, reportView, hintsView, autoplayView, reproView, compareView };
  screen.replaceChildren(...views[{ design:"designView", insights:"insightsView", home: "home", sessions: "sessionsView", report: "reportView",
    hints: "hintsView", autoplay: "autoplayView", repro: "reproView", compare: "compareView" }[page]]());
}
function home() {
  return [heading("游戏 Agent / 项目", "项目工作台", "网页演示与本机 UE 试玩诊断"),
    section("columns region", ...projects.map(item => card(item.name ?? item.id, [
      el("p", item.error ?? (item.id === "escape" ? "UE 主关卡 · 分级提示和试玩诊断" : "网页演示 · 分级提示"), "muted"),
      !item.error ? actions(button("打开玩家提示", () => navigate("hints/" + item.id), true),
        button("自动试玩", () => { autoProject = item.id; navigate("autoplay"); }),
        ...(item.id === "escape" ? [button("试玩会话", () => navigate("sessions"))] : [])) : el("p", "检查项目配置后刷新。"),
    ])))];
}
let batchScope = null;
let sessionPage = 0, sessionSource = "all", sessionBuild = "", playback;
function sessionsView() {
  const builds = [...new Set(sessions.map(x => x.buildLabel).filter(Boolean))];
  if (!builds.includes(sessionBuild)) sessionBuild = "";
  const rows = sessions.filter(x => (sessionSource === "all" || Boolean(x.automated) === (sessionSource === "auto")) &&
    (!sessionBuild || sessionBuild === x.buildLabel));
  const size = 20, pages = Math.ceil(rows.length / size);
  sessionPage = Math.max(0, Math.min(sessionPage, pages - 1));
  const importLabel = el("label", "导入 UE 原始 JSON"), input = el("input");
  input.type = "file";
  input.multiple = true;
  input.accept = ".json,application/json";
  input.addEventListener("change", () => {
    const files = [...input.files];
    input.value = "";
    if (!files.length) return;
    void work(async () => {
      const failures = [], saved = [];
      const initialRoute = routeRevision;
      const ids = new Set(sessions.map(item=>item.id));
      let existing = 0;
      for (const file of files) {
        try {
          if (file.size>262144) throw Error("超过 256 KiB");
          const body = JSON.parse((await file.text()).replace(/^\uFEFF/,""));
          if (file.name.endsWith(".partial.json") && files.some(other=>other.name===file.name.replace(".partial.json",".json"))) {
            failures.push(file.name+" · 有终稿，已跳过恢复文件"); continue;
          }
          const item = await request(playtestsPath,body);
          if(ids.has(item.id)) existing++;
          ids.add(item.id);
          saved.push(item.id);
        } catch(e) {failures.push(file.name + " · " + e.message);}
      }
      await refreshSessions();
      if (initialRoute !== routeRevision) return;
      if (files.length===1 && saved.length) return navigate("report/"+saved[0]);
      sessionPage=0; sessionSource="all"; sessionBuild=""; render();
      message("新导入 "+(saved.length-existing)+" 场，已有 "+existing+" 场，未导入 "+failures.length+" 份。"+failures.slice(0,6).join(" / "));
    });
  });
  importLabel.append(input);
  return [heading("雕像密室 / 试玩", "试玩会话", "筛选 " + rows.length + " / 全部 " + sessions.length + " 场"),
    actions(selector("来源", [["all","全部"],["manual","UE 试玩"],["auto","自动化验收"]], sessionSource,
      value => { sessionSource = value; sessionPage = 0; render(); }),
      selector("项目构建", [["","全部"], ...builds.map(x => [x,x])], sessionBuild,
        value => { sessionBuild = value; sessionPage = 0; render(); }),
      ...(sessionPage ? [button("上一页", () => { sessionPage--; render(); })] : []),
      el("span", (pages ? sessionPage + 1 : 0) + " / " + pages),
      ...(sessionPage + 1 < pages ? [button("下一页", () => { sessionPage++; render(); })] : []),
      button("刷新会话", () => work(async () => { await refreshSessions(); render(); }))),
    section("stack", card("录制与导入", [
      el("p", "首次 F7 查看录制说明，再按 F7 开始，结束时再按 F7。可多选导入 Saved/Playtests 下的 JSON。"),
      importLabel,
    ]), ...rows.slice(sessionPage * size, (sessionPage + 1) * size).map(item => card((item.automated ? "自动化验收 · " : "UE 试玩 · ") + item.map, [
      el("p", date(item.startedAt) + " · " + (item.buildLabel || item.build), "muted"),
      actions(button("查看报告", () => navigate("report/" + item.id), true)),
    ], item.id.slice(0, 8))), ...(!rows.length ? [el("p", "当前没有匹配记录。请调整筛选或导入记录。", "muted")] : []))];
}
function downloadReport(data) {
  const lines = ["试玩报告 · " + data.map, "会话 " + data.id, "结果 " + resultText(data.outcome),
    "有效时长 " + seconds(data.activeDuration), "空间覆盖 " + seconds(data.movement.coveredMs),
    ...data.diagnosis.map(d => timestamp(d.at) + " " + d.title + " · " + d.observed + " 建议 " + d.action), date(data.startedAt), "项目构建：" + (data.buildLabel ?? "未标记"),
    "运行环境：" + data.build, "会话来源：" + (data.automated ? "UE 自动化验收" : "UE 试玩"),
    "全程：" + seconds(data.duration), "最后阶段：" + data.lastStage,
    ...data.findings.map(item => item.label + "：" + item.observation + " " + item.check),
    ...data.timeline.map(item => timestamp(item.at) + " · " + item.label + " · " +
      stateRows(item.state).map(([label, value]) => label + " " + value).join(" / "))];
  const url = URL.createObjectURL(new Blob([lines.join("\n")], { type: "text/plain;charset=utf-8" }));
  const link = el("a");
  link.href = url;
  link.download = "escape-playtest-" + data.id + ".txt";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function reportView() {
  if (!report) return [heading("雕像密室 / 试玩", "诊断报告"), actions(button("前往试玩会话", () => navigate("sessions"), true))];
  const data = report, finding = data.findings[0], current = data.timeline[selectedEvent] ?? data.timeline[0];
  const candidates = data.timeline.map((item, index) => ({ item, index })).filter(({ item }) =>
    filter === "all" || (filter === "hint" ? item.kind.startsWith("hint_") : item.kind === filter));
  const list = el("div", null, "events");
  for (const { item, index } of candidates.slice(0, shown)) {
    const control = button("", () => {
      focusStamp = null; selectedEvent = index;
      render();
      screen.querySelector('[data-event="' + index + '"]')?.focus();
    });
    control.dataset.event = index;
    control.setAttribute("aria-pressed", String(index === selectedEvent));
    const description = el("span");
    description.append(el("b", item.label), el("small", eventNames[item.kind]));
    control.append(el("span", null, "dot"), description, el("time", timestamp(item.at), "num"));
    list.append(control);
  }
  if (!candidates.length) list.append(el("p", "此会话没有该类型的事件。", "muted"));
  const build = field("项目构建标签（版本对比用）", data.buildLabel, 80);
  const form = el("form");
  const save = el("button", "保存标签");
  save.type = "submit";
  if (data.buildId) form.append(el("p", "原始构建号 · " + data.buildId));
  else form.append(build.wrapper, save);
  form.addEventListener("submit", event => {
    event.preventDefault();
    void work(async () => {
      const updated = await request(playtestsPath + "/" + data.id + "/classification", { buildLabel: build.input.value });
      if (report?.id === updated.id) report = updated;
      if (page === "report") render();
      message("已保存构建标签。");
    });
  });
  const stages = data.stages.map(stage => {
    const phase = el("div", null, "phase");
    phase.append(el("span", stage.label), el("span", seconds(stage.duration), "num"));
    return phase;
  });
  const observations = data.findings.map(item => section("region", el("h3", item.label),
    el("p", timestamp(item.start) + "–" + timestamp(item.end) + " · " + item.observation),
    el("p", item.check, "muted")));
  return [
    heading("雕像密室 / 试玩会话 / 诊断报告", finding ? finding.label : data.openedAt !== null ? "出口门已打开" : "试玩已结束",
      badge(finding ? "待复核" : "已记录", Boolean(finding)), data.map, "全程 " + seconds(data.duration),
      data.automated ? "UE 自动化验收" : "UE 试玩", date(data.startedAt)),
    actions(button("切换会话", () => navigate("sessions")), button("下载报告", () => downloadReport(data)),
      button("记录玩家反馈", () => intakeDialog(data.id,current.at)),
      button("玩家反馈页", () => navigate("player-feedback/"+data.id+"/"+current.at)),
      button("打开复现卡", () => navigate("repro/" + data.id), true)),
    casePanel(data),
    replayPanel(data),
    ...((data.samples?.length || data.samplesTruncated) ? [motionPanel(data)] : []),
    ...(finding ? [relatedPanel(data)] : []),
    card("提示后续观察", [
      el("p", (data.schema === 2 ? "60 秒有效游戏时间" : "60 秒墙钟窗口") + " · 同级同 ID 重看不延期 · 仅说明先后顺序", "muted"),
      ...data.hintReview.map(row => el("p", timestamp(row.at) + " · " + (row.id || "无提示 ID") + " · " +
        (row.result === "advanced" ? seconds(row.elapsed) + " 后进入下一阶段"
          : row.result === "expired" ? "窗口内未观察到推进" : "观察不足"))),
      ...(!data.hintReview.length ? [el("p", "没有可用的提示展示证据")] : []),
    ]),
    card("会话摘要", [el("p", "结果 · " + ({completed:"已过出口",quit:"主动退出",load:"读档",restart:"重开",unknown:"未知"})[data.outcome]), el("p", finding?.observation ?? (data.openedAt === null ? "结束时阶段：" + data.lastStage
      : "在 " + timestamp(data.openedAt) + " 观测到出口门打开。")), el("p", data.build, "muted"),
      ...(data.truncated ? [el("p", "记录已截断，阶段耗时仅覆盖保留的事件。", "muted")] : [])]),
    section("columns region", card("事件时间线", [
      selector("事件类型", [["all","全部事件"],["state","状态变化"],["interact","玩家交互"],["hint","提示请求与展示"]], filter, value => {
        filter = value;
        shown = 40;
        const first = data.timeline.findIndex(item => value === "all" || (value === "hint" ? item.kind.startsWith("hint_") : item.kind === value));
        if (first !== -1) selectedEvent = first;
        render();
        screen.querySelector("select")?.focus();
      }),
      list, ...(candidates.length > shown ? [actions(button("再显示 40 条", () => { shown += 40; render(); }))] : []),
    ], "相对录制开始"), section("stack",
      card("事件证据", [el("p", timestamp(current.at) + " · " + current.label),
        details([...stateRows(current.state), ["提示级别", current.level], ["事件类别", eventNames[current.kind]]])]),
      card("阶段耗时", stages),
      card("优先复核", observations.length ? observations : [el("p", "本次未达到卡点标记条件。", "muted")]),
      card("构建归类", [el("p", "使用你实际部署的项目版本，例如 demo-04。未填写的会话不进入跨构建对比。", "muted"), form]))),
  ];
}
async function gamePost(action, data = {}) {
  const current = game;
  try {
    const result = await request("/" + current.id + "/" + action, { token: current.token, ...data });
    if (page === "hints" && projectId === result.id) { game = result; render(); }
  } catch (error) {
    if (error.status === 409 && page === "hints" && projectId === current.id) {
      game = await request("/" + current.id + "/state");
      render();
    }
    throw error;
  }
}
function hintsView() {
  const choices = projects.filter(item => !item.error).map(item => [item.id, item.name]);
  if (!game) return [heading("游戏 Agent / 网页演示", "玩家提示"), el("p", "没有可运行的项目。")];
  const { proposal } = game;
  const level = el("select"), levelLabel = el("label", "剧透级别");
  for (const [value, label] of [[1,"1 · 探索方向"],[2,"2 · 具体线索"],[3,"3 · 下一步"]]) {
    const option = el("option", label); option.value = value; level.append(option);
  }
  levelLabel.append(level);
  const question = field("问题（选填）", "", 300), prompt = el("form");
  const submit = el("button", "准备提示", "primary"); submit.type = "submit";
  prompt.append(levelLabel, question.wrapper, submit);
  prompt.addEventListener("submit", event => {
    event.preventDefault();
    void work(() => gamePost("hint", { level: Number(level.value), text: question.input.value }));
  });
  const promptNotes = [];
  if (proposal?.status === "pending") promptNotes.push(el("p", proposal.level === 3 ? "下一条会直接给出解法，确定查看吗？" : "提示已准备好。"), actions(
    button("查看提示", () => work(() => gamePost("review", { decision: "reveal" })), true),
    button("跳过", () => work(() => gamePost("review", { decision: "dismiss" })))));
  if (proposal?.hint) promptNotes.push(el("p", "第 " + proposal.hint.level + " 级 · " + proposal.hint.text),
    el("small", "证据 " + proposal.hint.refs.join("、")),
    ...(proposal.trace ? [el("p", "选择依据 · " + proposal.mode + " / " + proposal.trace.reason +
      " · 候选 " + proposal.trace.candidates.join("、") + " → " + proposal.trace.selected, "muted")] : []),
    actions(...(proposal.nextLevel != null ? [button("更具体一点", () => work(() => gamePost("hint", { more: true })))] : []),
      ...(proposal.feedback ? [badge(proposal.feedback === "helpful" ? "已记录：有帮助" : "已记录：没帮助")] :
        [button("有帮助", () => work(() => gamePost("feedback", { rating: "helpful" }))),
          button("没帮助", () => work(() => gamePost("feedback", { rating: "unhelpful" })))])));
  if (proposal?.status === "empty" || proposal?.status === "dismissed") promptNotes.push(el("p",
    proposal.status === "empty" ? "当前没有适用的提示。" : "已跳过。", "muted"));
  const source = el("details");
  source.append(el("summary", "证据来源（含剧透）"));
  const sourceEntries = el("ul");
  for (const [id, item] of Object.entries(game.evidence)) sourceEntries.append(el("li", id + " · " + item.text));
  source.append(sourceEntries);
  const history = el("details");
  history.append(el("summary", "网页试玩活动"));
  const eventList = el("ul");
  for (const item of [...game.events].reverse()) eventList.append(el("li", date(item.at) + " · " + item.label));
  history.append(eventList);
  return [heading("游戏 Agent / 网页演示", "玩家提示", game.name, game.goal),
    selector("游戏项目", choices, game.id, id => navigate("hints/" + id)),
    section("columns region", card("关卡状态", [details(Object.entries(game.fields).map(([key, item]) => [item.label, item.values[game.state[key]]])),
      actions(...game.actions.map(action => button(action.label, () => work(() => gamePost("action", { id: action.id }))))),
      actions(button("重开当前演示", () => work(() => gamePost("reset")))), history]),
      card("请求提示", [prompt, ...promptNotes, source]))];
}
function reproView() {
  if (!reproduction || !report) return [heading("雕像密室 / 复现", "复现卡"), actions(button("先选择一场会话", () => navigate("sessions"), true))];
  const item = reproduction, notes = field("复现步骤与复核备注", item.saved?.notes, 2000, true);
  const status = el("select"), statusLabel = el("label", "处理状态");
  for (const [id, name] of [["draft","草稿"],["review","待复验"],["verified","已复验"]]) {
    const option = el("option", name); option.value = id; status.append(option);
  }
  status.value = item.saved?.status ?? "draft";
  statusLabel.append(status);
  const form = el("form"), save = el("button", "保存复现卡", "primary");
  save.type = "submit";
  const target = selector("关联复验会话", [["", "尚未关联"], ...sessions
    .filter(x => x.map === item.map && x.id !== item.id && x.buildLabel && !x.truncated)
    .map(x => [x.id, x.buildLabel + " · " + (x.automated ? "自动化" : "真人") + " · " + x.id.slice(0,8)])],
    item.retestId || "", () => {});
  form.append(notes.wrapper, statusLabel, target, save);
  if (item.retestId) form.append(button("查看复验报告", () => navigate("report/" + item.retestId)));
  form.addEventListener("submit", event => {
    event.preventDefault();
    void work(async () => {
      const current = await request(playtestsPath + "/" + item.id + "/reproduction", {
        notes: notes.input.value, status: status.value, retestId: target.querySelector("select").value || null, revision: item.saved?.revision ?? 0,
      });
      if (page === "repro" && reproduction?.id === current.id) { reproduction = current; render(); }
      message("复现卡已保存。");
    });
  });
  return [heading("雕像密室 / 复现卡", item.title, item.buildLabel ?? item.build),
    actions(button("回到原始会话", () => navigate("report/" + item.id))),
    section("columns region", section("stack",
      card("观察与建议", [el("p", item.observation), el("p", item.check, "muted")], timestamp(item.from) + "–" + timestamp(item.to)),
      card("原始事件", item.timeline.slice(0, 40).map(event => el("p", timestamp(event.at) + " · " + event.label)))),
      card("记录复现结果", [form]))];
}
function compareView() {
  const data = comparison ?? { groups: [], excluded: 0 }, maps = [...new Set(data.groups.map(group => group.map))];
  if (!maps.includes(compareMap)) compareMap = maps[0] ?? "";
  const pool = data.groups.filter(group => group.map === compareMap && group.automated === (compareSource === "automated"));
  const scopes = [...new Set(pool.map(g => JSON.stringify([g.batchId,g.ruleVersion,g.schema])))];
  if (!scopes.includes(batchScope)) batchScope = scopes[0];
  const groups = pool.filter(g => JSON.stringify([g.batchId,g.ruleVersion,g.schema]) === batchScope);
  const summary = new Set(groups.map(g=>g.buildLabel)).size < 2 ? "当前组合需要至少两个已标记的项目构建。" : "按同一关卡与记录来源列出项目构建。";
  return [heading("雕像密室 / 跨构建", "版本对比", "使用报告中填写的项目构建标签"),
    card("比较口径", [el("p", summary), el("p", "全库 " + data.total + " 场 · 纳入 " + (data.total - data.excluded) + " · 未标记 " + data.exclusions.unlabeled + " · 其余截断 " + data.exclusions.truncated + "。按会话计，旧数据未记录的结果保持未知。", "muted"),
      actions(...(maps.length ? [selector("关卡", maps.map(map => [map,map]), compareMap, value => { compareMap = value; render(); })] : []),
        ...(scopes.length ? [selector("批次 / 规则", scopes.map(key => {
          const [batch, rule, schema] = JSON.parse(key);
          return [key, (batch ?? "批次未知") + " / " + (rule ?? "规则未知 · 仅供描述") + (schema === 2 ? " · 游戏时钟" : " · 墙钟")];
        }), batchScope, value => { batchScope = value; render(); })] : []),
        selector("记录来源", [["manual","UE 试玩"],["automated","自动化验收"]], compareSource, value => { compareSource = value; render(); }),
        button("前往试玩会话", () => navigate("sessions")))]),
    section("columns region", ...groups.map(group => card(group.buildLabel, [details([
      ["会话数", group.count], ["观察到持有 / 入槽", group.reached.carry + " / " + group.reached.door],
      ["过出口 / 结果未知", group.completed + " / " + group.unknown],
      ["提示后推进 / 超时 / 未知", [group.hints.advanced, group.hints.expired, group.hints.unknown].join(" / ")], ["观测到开门", group.opened + " / " + group.count],
      ["触发复核规则", group.flagged + " / " + group.count], ["全程中位数", seconds(group.medianDuration)],
      ["等待门阶段中位数", seconds(group.medianDoorTime)], ["等待门阶段样本", group.doorSampleSize],
    ]), ...Object.entries(group.issues).sort((a,b) => b[1].length - a[1].length)
      .map(([key, ids]) => evidenceLinks(({find:"寻找雕像",carry:"匹配锁槽",door:"等待开门"})[key], ids)),
      evidenceLinks("全部证据", group.ids)])))];
}
window.addEventListener("hashchange", () => { void activate(); });
(async () => {
  try {
    const [catalog,workspace] = await Promise.all([request(""),fetch("/api/workspace").then(r=>r.json())]);
    projects=catalog;lobbyDemo=workspace.demo===true;
    const valid = projects.filter(item => !item.error);
    if (!valid.some(item => item.id === projectId) && valid.length) projectId = valid[0].id;
    if (!location.hash) history.replaceState(null, "", "#lobby");
    await activate();
  } catch (error) {
    message(error.message);
    screen.replaceChildren(heading("游戏 Agent", "工作台加载失败"), actions(button("重新加载", () => location.reload())));
  }
})();

function drawScene(cv,state,labels=true){
if(!cv)return;
const c=cv.getContext('2d'),w=cv.width,h=cv.height;c.clearRect(0,0,w,h);c.save();c.scale(2,2);c.translate(32,33);c.scale(.93,.93);
let seed=984;const rand=()=>((seed=seed*16807%2147483647)/2147483647),P=(x,y,z=0)=>[460+(x-y)*43,65+(x+y)*19-z*39];
const path=(pts,f,s,l=1)=>{c.beginPath();pts.forEach(([x,y],j)=>j?c.lineTo(x,y):c.moveTo(x,y));if(f){c.closePath();c.fillStyle=f;c.fill()}if(s){c.lineWidth=l;c.strokeStyle=s;c.stroke()}};
function glow(x,y,d,color){const g=c.createRadialGradient(x,y,0,x,y,d);g.addColorStop(0,color);g.addColorStop(1,'transparent');c.fillStyle=g;c.fillRect(x-d,y-d,2*d,2*d)}
function line(a,b,color,width=1){path([a,b],null,color,width)}
function box(x,y,z,a,b,H,top='#536077',left='#2d3548',right='#232b3b',edge='#8997b333'){
let B=[P(x,y,z),P(x+a,y,z),P(x+a,y+b,z),P(x,y+b,z)],T=B.map(([u,v])=>[u,v-H*39]);
path([T[1],T[2],B[2],B[1]],right,'#090f1e99');path([T[2],T[3],B[3],B[2]],left,'#090f1e99');path(T,top,edge);line(T[1],T[2],edge);line(T[2],T[3],edge)}
function diamond(x,y,z,d,f,s){path([P(x-d,y,z),P(x,y-d,z),P(x+d,y,z),P(x,y+d,z)],f,s,1.6)}
function statue(x,y,z){
let [u,v]=P(x,y,z);c.save();c.translate(u,v);path([[-12,0],[-7,-25],[-11,-39],[-4,-46],[-5,-54],[0,-58],[6,-55],[6,-48],[2,-44],[10,-38],[9,-21],[6,-18],[13,0],[0,4]],'#7c766a','#e0b77d');path([[-11,-38],[-3,-46],[4,-43],[-4,-25],[-10,0],[-3,-27]],'#f4d398');path([[4,-43],[10,-38],[9,-24],[6,-18],[12,0],[3,-3],[-1,-25]],'#474652');path([[-5,-54],[0,-58],[6,-55],[-1,-52],[-4,-46]],'#ffe3b4');c.restore()}
for(let i=-20;i<23;i++){line(P(-15,i,-1),P(25,i,-1),'#7b9dda10');line(P(i,-15,-1),P(i,25,-1),'#7b9dda10')}
for(let i=0;i<180;i++){let x=rand()*920,y=rand()*480;c.fillStyle='#a9caff44';c.fillRect(x,y,1,1)}
for(let i=0;i<10;i++)for(let j=0;j<10;j++){
let v=Math.floor(55+rand()*13),inset=i>=3&&i<=6&&j>=3&&j<=6;
box(i,j,-.67,.988,.988,.67,inset?'#50566a':'rgb('+v+','+(v+8)+','+(v+23)+')','#252b41','#151f31');
if(i==j||i+j==9)diamond(i+.5,j+.5,.015,.19,'#2f3647','#6a7388');
}
for(let i=0;i<10;i++){box(i,9.84,-.35,1,.18,.34);box(9.84,i,-.35,.18,1,.34)}
for(let d of [3.37,3.16,1.1])diamond(5,5,.03,d,'#ffffff02','#ab966e');
for(let i=0;i<4;i++)for(let j=0;j<10;j++){
if(j<9)box(-.14,j,i*.45,.52,1,.44,i==3?'#66748b':'#4b5670','#343b51','#252f43');
if(j<4||j>5)box(j,-.14,i*.45,1,.52,.44,i==3?'#67718a':'#495572','#36405a','#202b42')}
function pillar(x,y,H){
box(x-.49,y-.49,0,.98,.98,.21);
box(x-.4,y-.4,.21,.8,.8,.18,'#71798b');
box(x-.31,y-.31,.39,.62,.62,H-.6,'#616980','#424b61','#303950');
for(let n of [.48,H-.5])box(x-.34,y-.34,n,.68,.68,.09,'#84785b','#64513d','#534a46');
box(x-.44,y-.44,H-.25,.88,.88,.2);box(x-.49,y-.49,H-.05,.98,.98,.12,'#68728a');
diamond(x,y,H+.08,.4,'#475068','#a38c67')}
function fire(x,y){
box(x-.16,y-.16,0,.32,.32,.85,'#98815f','#514453','#342d42');box(x-.27,y-.27,.85,.54,.54,.15,'#ffae50','#885439','#4b3740');
let [u,v]=P(x,y,1);glow(u,v,79,'#ff8034bd');glow(u,v-6,30,'#ffa02f');path([[u-6,v],[u-9,v-15],[u-4,v-12],[u,v-28],[u+8,v-9],[u+6,v]],'#ffb348');path([[u-4,v],[u-1,v-15],[u+4,v]],'#fff6bc');for(let j=0;j<9;j++)c.fillStyle='#ffb458',c.fillRect(u+rand()*20-10,v-rand()*42,1.6,1.6)}
pillar(.29,.29,2.4);pillar(.29,4.4,2.5);pillar(.29,8.95,2.7);pillar(9.44,.29,2.5);
let picked=state.statue!=='room', placed=state.statue==='slot', open=state.door==='open';
for(let j=0;j<3;j++)box(3.74,.22+j*.36,0,2.54,.43,.36-j*.12,'#747787');
box(3.8,.1,.33,2.4,.32,2.3,'#746c62','#121f2d');
for(let x of [3.83,6.15])pillar(x,.44,2.95);
let gate=open?'#82f9ed':'#8dbed6';
path([P(4.19,.53,.36),P(4.19,.53,2.57),P(5.8,.53,2.57),P(5.8,.53,.36)],open?'#57cabe':'#142d40',gate,2);
for(let k=0;k<5;k++)line(P(4.24+k*.37,.53,.39),P(4.24+k*.37,.53,2.5),open?'#bffffdaa':'#476178',1.4);
path([P(4.64,.54,1.5),P(5,.54,2.1),P(5.36,.54,1.5),P(5,.54,.9)],'#24404a',gate,2);
box(3.46,.05,2.85,3.1,.82,.27,'#757b88','#4b5361');let [gx,gy]=P(5,.55,1.5);glow(gx,gy,open?115:56,open?'#59ffeda6':'#56cbfa77');
fire(3.1,1.12);fire(7,1.12);fire(1,7.7);fire(8.95,7.7);
for(let [x,y] of [[1,2],[1.3,2.4],[1.5,8.5],[8.5,2.2],[7,8.6],[7.4,8.7],[2.6,8.6]]){box(x,y,0,.31,.29,.2);box(x+.32,y+.2,0,.16,.21,.11)}
function plinth(x,y,has){
box(x-.61,y-.61,0,1.22,1.22,.14);box(x-.4,y-.4,.14,.8,.8,.6,'#625f62','#565868','#353e50');box(x-.51,y-.51,.74,1.02,1.02,.15,'#877f76');diamond(x,y,.91,.59,'#362f32',has?'#ffb965':'#e4b775');if(has)statue(x,y,.94)}
plinth(2.5,6.1,!picked);plinth(6.7,3.9,placed);
function tag(x,y,z,name,col){let [u,v]=P(x,y,z);c.font='bold 14px Microsoft YaHei';let l=c.measureText(name).width+29;line([u,v],[u,v-19],col);c.fillStyle=col;c.beginPath();c.arc(u,v,3,0,7);c.fill();c.fillStyle='#0d121eea';c.beginPath();c.roundRect(u-l/2,v-47,l,28,6);c.fill();c.strokeStyle=col+'88';c.lineWidth=1;c.stroke();c.fillStyle=col;c.textAlign='center';c.fillText(name,u,v-28)}
if(labels){
tag(2.5,6.1,2.58,picked?'底座 · 已拾取':'雕像 · 可拾取','#fbd6a8');
tag(6.7,3.9,2.58,placed?'锁槽 · 已入槽':'锁槽 · 空置',placed?'#6ff2cc':'#d0dbed');
tag(5,.4,3.23,open?'出口门 · 已开启':'出口门 · 关闭',open?'#74ffdc':'#ffc382');
}
c.restore()}


function evidenceLinks(title, ids) {
  const list = el("details");
  list.append(el("summary", title + " · " + ids.length + " 场"));
  list.addEventListener("toggle", () => {
    if (list.open && list.children.length === 1) {
      list.append(actions(...ids.map(id => button(id.slice(0, 8), () => navigate("report/" + id)))));
    }
  });
  return list;
}

function replayPanel(data) {
  const canvas = el("canvas"), label = el("p"), slider = el("input"), evidence = el("div");
  canvas.width = 1840;
  canvas.height = 1000;
  canvas.className = "room";
  slider.type = "range";
  slider.min = 0;
  slider.max = data.timeline.length - 1;
  slider.setAttribute("aria-label", "按事件跳转");
  const play = button("播放", () => {
    if (play.textContent === "暂停") { pause(); return; }
    if (Number(slider.value) === data.timeline.length - 1) move(0);
    play.textContent = "暂停";
    playback = setInterval(() => {
      move(Number(slider.value) + 1);
      if (Number(slider.value) === data.timeline.length - 1) pause();
    }, 900);
  });
  function pause() { clearInterval(playback); play.textContent = "播放"; }
  function move(index) {
    slider.value = index;
    const event = data.timeline[Number(slider.value)];
    label.textContent = timestamp(event.at) + " · " + event.label + " · " +
      stateRows(event.state).map(pair => pair.join(" ")).join(" / ");
    canvas.setAttribute("aria-label", label.textContent);
    drawScene(canvas, event.state);
    document.getElementById("movement")?.seekAt?.(event.at);
  }
  slider.addEventListener("input", () => { pause(); move(slider.value); });
  move(selectedEvent);
  const control = button("同构建开门对照", () => work(async () => {
    const other = await request(playtestsPath + "/" + data.id + "/control");
    if (!other) {
      evidence.replaceChildren(el("p", data.buildLabel ? "暂无同关卡、同来源、记录完整且未触发复核的开门样本。" : "请先保存项目构建标签。"));
      return;
    }
    const delay = row => row.stages.find((step, i) => step.stage === "door" && row.stages[i+1]?.stage === "open");
    evidence.replaceChildren(details([["本场入槽至开门",seconds(delay(data)?.duration)],
      ["对照入槽至开门",seconds(delay(other)?.duration)]]),
      button("打开对照 " + other.id.slice(0,8), () => navigate("report/" + other.id)));
  }));
  return card("场景回放", [canvas, label, slider, actions(
    button("上一事件", () => { pause(); move(Number(slider.value)-1); }), play,
    button("下一事件", () => { pause(); move(Number(slider.value)+1); }),
    button("查看此事件", () => {
      selectedEvent = Number(slider.value); shown = Math.max(shown, selectedEvent + 1); filter = "all";
      render();
      screen.querySelector('[data-event="' + selectedEvent + '"]')?.focus();
    }), control), evidence], "按事件逐帧示意 · 非录像，间隔不代表实际用时");
}

function relatedPanel(data) {
  const results = el("div");
  const load = button("查找相似复验记录", () => work(async () => {
    const rows = await request(playtestsPath + "/" + data.id + "/related");
    results.replaceChildren(...rows.map(row => section("region",
      el("h3", row.build + " · " + ({recurring:"再次触发",advanced:"已推进且未再触发",unknown:"缺少推进证据"})[row.result]),
      el("p", row.notes || "无复验备注"),
      actions(button("原始记录", () => navigate("report/" + row.id)),
        button("复验记录", () => navigate("report/" + row.target))))));
    if (!rows.length) results.append(el("p", "没有匹配的已复验案例。"));
  }));
  return card("历史案例", [load, results], "同关卡、来源、规则版本和首要复核项 · 最多 5 条");
}

let autoProject = "escape", autoPersona = "strategist", autoRuns = 6, autoSeed = 42, autoReport;
function autoplayView() {
  const valid = projects.filter(item => !item.error);
  if (!valid.some(item => item.id === autoProject)) autoProject = valid[0]?.id;
  const labels = { strategist: "策略型 · 最短通关规划", novice: "新手型 · 随机合法操作", explorer: "探索型 · 优先未探索分支" };
  const outcomes = { success: "成功", failed: "游戏失败", deadEnd: "无可用动作", stepLimit: "达到步数限制", incomplete: "搜索范围不足" };
  const count = field("试玩次数（1–20）", autoRuns, 2);
  count.input.type = "number"; count.input.min = 1; count.input.max = 20;
  count.input.addEventListener("change", () => { autoRuns = Number(count.input.value); });
  const seed = field("随机种子", autoSeed, 10);
  seed.input.type = "number"; seed.input.min = 0; seed.input.max = 4294967295;
  seed.input.addEventListener("change", () => { autoSeed = Number(seed.input.value); });
  const start = button("开始自动试玩", () => work(async () => {
    const route = routeRevision;
    autoRuns = Number(count.input.value); autoSeed = Number(seed.input.value);
    const result = await request("/" + autoProject + "/autoplay", { persona: autoPersona, runs: autoRuns, seed: autoSeed });
    if (route !== routeRevision) return;
    autoReport = result; render();
  }), true);
  start.disabled = !autoProject;
  const nodes = [heading("开发者工作台 / 自动试玩", "自动试玩", "有限状态模拟 · 独立于玩家存档"),
    card("试玩设置", [section("columns", selector("游戏", valid.map(item => [item.id, item.name]), autoProject, value => { autoProject = value; autoReport = null; render(); }),
      selector("智能体策略", Object.entries(labels), autoPersona, value => { autoPersona = value; }), count.wrapper, seed.wrapper),
      el("p", "智能体通过配置声明的合法动作推进游戏；策略型寻找最短成功路线，探索型跨场覆盖更多分支。"), actions(start)])];
  if (!autoReport || autoReport.project !== autoProject) return nodes;
  const r = autoReport;
  const summary = [ ["试玩策略", labels[r.persona]], ["试玩场数", r.runs], ["随机种子", r.seed],
    ["最短成功步数", r.shortestSuccess ?? "未发现"], ["状态覆盖", r.coverage.states + " / " + r.coverage.knownStates],
    ["动作覆盖", r.coverage.transitions + " / " + r.coverage.knownTransitions], ["搜索完整性", r.coverage.complete ? "完整" : "达到搜索上限"] ];
  for (const [key, value] of Object.entries(r.totals)) summary.push([outcomes[key], value]);
  const download = button("下载 JSON 报告", () => {
    const url = URL.createObjectURL(new Blob([JSON.stringify(r, null, 2)], { type: "application/json" }));
    const anchor = el("a"); anchor.href = url; anchor.download = r.project + "-autoplay.json"; anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
  nodes.push(card("批次结果", [details(summary), el("p", "已访问且缺少一级提示的非终局状态：" + r.missingHints.length), actions(download)]));
  for (const session of r.sessions) {
    const disclosure = el("details");
    disclosure.append(el("summary", "第 " + session.run + " 场 · " + outcomes[session.outcome] + " · " + session.steps.length + " 步"));
    const trace = el("ol");
    for (const step of session.steps) trace.append(el("li", step.action + " → " + JSON.stringify(step.after)));
    disclosure.append(trace, el("p", "最终状态：" + JSON.stringify(session.finalState)));
    nodes.push(card("试玩轨迹", [disclosure]));
  }
  return nodes;
}

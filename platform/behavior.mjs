// v2 transport: centimetres and degrees. Position samples never replace authored UE events.
const invalid = message => { throw Object.assign(new Error(message), { status: 400 }); };
const stages = ["find","carry","door","open"];
export function sensorData(body, timeline) {
  if (body.schema !== undefined && ![1,2].includes(body.schema)) invalid("不支持的记录版本");
  if (body.schema !== 2) {
    if (body.samples !== undefined || body.events.some(e=>e.activeMs !== undefined || e.simMs !== undefined))
      invalid("位置和活动时间要求 schema 2");
    return {};
  }
  let active = 0, sim = 0;
  for (let i=0; i<timeline.length; ++i) {
    const {activeMs,simMs} = body.events[i];
    if (![activeMs,simMs].every(Number.isFinite) || activeMs < active || simMs < sim ||
        activeMs > simMs + 1 || simMs > 86400000) invalid("游戏时钟缺失、越界或倒退");
    active = activeMs; sim = simMs;
    Object.assign(timeline[i], {activeMs,simMs});
  }
  if (!Array.isArray(body.samples) || body.samples.length > 1200 ||
      typeof body.samplesTruncated !== "boolean") invalid("空间采样不完整或超过上限");
  let previous = -1, clock = -1;
  const samples = body.samples.map(a => {
    if (!Array.isArray(a) || a.length !== 12 || !a.every(Number.isFinite)) invalid("无效的空间采样");
    const [ms,played,x,y,z,yaw,pitch,target,tx,ty,tz,view] = a;
    if (ms < timeline[0].at - 1 || ms < previous || ms > timeline.at(-1).at + 1 ||
        played < 0 || played < clock || played > active + 1 || Math.abs(yaw)>180 || Math.abs(pitch)>90 ||
        ![0,1,2,3].includes(target) || ![-1,0,1,2].includes(view) || (!target && view !== -1) ||
        [x,y,z,tx,ty,tz].some(v=>Math.abs(v)>1e7)) invalid("空间采样时序或坐标无效");
    previous = ms; clock = played;
    return a;
  });
  return { schema:2, samples, samplesTruncated:body.samplesTruncated };
}

export function analyzeMovement(samples = []) {
  let distance = 0, coveredMs = 0, gaps = 0;
  const focus = Array.from({length:4},()=>({samples:0,near:0,clear:0,blocked:0,outside:0,minCm:null}));
  const cells = new Map();
  for (const [index,s] of samples.entries()) {
    const [at,active,x,y,z,,,target,tx,ty,tz,view] = s;
    if (target && view !== -1) {
      const f = focus[target];
      const d = Math.round(Math.hypot(tx-x,ty-y,tz-z));
      f.samples++;
      f.minCm = Math.min(f.minCm ?? Infinity,d);
      if (d <= 300) {
        f.near++;
        if (view === 2) f.clear++;
        else if (view === 1) f.blocked++;
        else f.outside++;
      }
    }
    if (!index) continue;
    const last = samples[index-1];
    const dt = active - last[1], dist = Math.hypot(x-last[2],y-last[3]);
    if (dt<=0 || at-last[0]>2500 || dt>2500 || dist>dt*1.5+100) {gaps++;continue;}
    coveredMs += dt;
    distance += dist;
    const cx = Math.floor(last[2]/100), cy = Math.floor(last[3]/100), key = cx + ":" + cy;
    const cell = cells.get(key) ?? {x:cx,y:cy,ms:0};
    cell.ms += dt;
    cells.set(key,cell);
  }
  return { coveredMs, distanceCm:Math.round(distance), gaps, focus, cells:[...cells.values()] };
}

export function diagnose(report) {
  const evidence = [];
  const add = (kind,title,observed,action,at) => evidence.push({kind,title,observed,action,at});
  for (const step of report.findings) {
    const target = stages.indexOf(step.stage)+1;
    if (step.stage==="door") {
      add("mechanism","核对开门链路",step.observation,step.check,step.start);
      continue;
    }
    const slice = (report.samples ?? []).filter(s=>s[0]>=step.start && s[0]<=step.end);
    const f = analyzeMovement(slice).focus[target];
    const label = target === 1 ? "雕像" : "锁槽";
    const attempts = report.timeline.filter(e=>e.at>=step.start && e.at<step.end && e.kind==="interact");
    const misses = attempts.filter(e=>e.detail==="miss").length;
    if (f.near>=3 && !f.clear) {
      add("sight",label+"附近缺少清晰视线",
        "3 米内 "+f.near+" 次采样中，视锥外 "+f.outside+" 次，中心射线受挡 "+f.blocked+" 次。",
        f.blocked>f.outside ? "检查遮挡和交互点位置，再从相同位置复测。" : "从玩家靠近方向检查轮廓和视觉引导。",step.start);
    } else if (f.clear>=2 && misses>=2) {
      add("interaction",label+"附近出现交互落空",
        "本阶段有 "+f.clear+" 次近距离中心射线通畅，另记录 "+misses+" 次交互未命中。",
        "分别检查交互距离、通道和准星反馈。不能据此判定每次交互都针对该物件。",step.start);
    } else add("review",step.label,step.observation,step.check,step.start);
  }
  return evidence;
}

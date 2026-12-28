// Only observations enter the funnel. A held item at recording start is not an observed pickup.
const sequence = ["find", "carry", "door", "open", "exit"];
const labels = ["在房间开始","拾取雕像","放入锁槽","门已开启","越过出口"];
const advice = [
  "核对首次视角、光照与可拾取标记。",
  "检查底座形状和交互范围，回看未命中的交互。",
  "对照正常场次，核对锁槽信号、目标位置和开门耗时。",
  "核对出口触发区域与后续引导。"
];

export function milestones(report) {
  const clock = report.timeline[0].at;
  const rows = sequence.map((key,i) => ({key,label:labels[i],at:null}));
  let next = 0;
  for (const step of report.stages) {
    if (sequence[next] === step.stage) rows[next++].at = step.start;
    if (next === 4) break;
  }
  if (report.stages[0].stage !== "find") return { eligible:false, reason:"midway", rows:[] };
  const cross = report.timeline.find(e=>e.kind==="exit_crossed");
  if (cross && next === 4 && cross.at>=rows[3].at) rows[next++].at=cross.at;
  if (cross && next !== 5 || report.stages.some(s=>sequence.indexOf(s.stage)>=next))
    return { eligible:false, reason:"gap", rows };
  return {eligible:!report.truncated,reason:report.truncated?"cut":null,rows,start:clock};
}

export function summarize(records) {
  const groups = new Map();
  for(const r of records){
    const tuple = [r.map,r.automated,r.batchId??null,r.buildLabel??null,r.ruleVersion??null,r.schema??1];
    const key = JSON.stringify(tuple);
    if(!groups.has(key)) groups.set(key,{
      key, map:r.map, automated:r.automated, batch:r.batchId, build:r.buildLabel, rule:r.ruleVersion, schema:r.schema??1,
      total:0,complete:0,unknown:0,withHints:0,withSpace:0,withPartialSpace:0,
      outcomes:{completed:0,quit:0,restart:0,load:0,unknown:0},eligible:0,
      excluded:{midway:0,gap:0,cut:0},stages:labels.map(label=>({label,ids:[],failed:0,unknown:0})),
      signals:new Map(),hints:new Map(),cells:new Map(),points:new Map(),ids:[],coverageMs:0,
    });
    const g = groups.get(key);
    g.total++;
    g.ids.push(r.id);
    g.outcomes[r.outcome]++;
    if(r.outcome==="completed") g.complete++;
    if(r.outcome==="unknown") g.unknown++;
    if(r.truncated){ g.excluded.cut++;continue; }
    if(r.samples?.length) {
      g.withSpace++;
      if(r.samplesTruncated) g.withPartialSpace++;
      for(const s of r.samples) if(s[7] && !g.points.has(s[7])) g.points.set(s[7],{type:s[7],x:s[8],y:s[9]});
      g.coverageMs += r.movement.coveredMs;
      for(const cell of r.movement.cells){
        const k=cell.x+":"+cell.y;
        const spot=g.cells.get(k)??{x:cell.x,y:cell.y,ms:0,visits:0};
        spot.ms+=cell.ms; spot.visits++; g.cells.set(k,spot);
      }
    }
    const path=milestones(r);
    if(!path.eligible) g.excluded[path.reason]++;
    else {
      g.eligible++;
      for(let i=0;i<path.rows.length && path.rows[i].at!==null;i++){
        const stage=g.stages[i];
        stage.ids.push(r.id);
        if(i<4 && path.rows[i+1].at===null){
          if(r.outcome==="unknown") stage.unknown++;
          else stage.failed++;
        }
      }
    }
    const seen=new Set();
    for (const [index,signal] of r.diagnosis.entries()){
      const step=r.findings[index].stage;
      const k=step+"-"+signal.kind;
      if(seen.has(k))continue;
      seen.add(k);
      const entry=g.signals.get(k)??{step,kind:signal.kind,title:signal.title,action:signal.action,ids:[],first:signal.at};
      entry.ids.push(r.id); g.signals.set(k,entry);
    }
    if(r.hintReview.length)g.withHints++;
    for(const h of r.hintReview){
      const k=JSON.stringify([h.stage,h.id,h.level]);
      const item=g.hints.get(k)??{stage:h.stage,id:h.id,level:h.level,advanced:0,expired:0,unknown:0,ids:[]};
      item[h.result]++;
      if(item.ids.at(-1)!==r.id)item.ids.push(r.id);
      g.hints.set(k,item);
    }
  }
  return [...groups.values()].map(g=>{
    const signals=[...g.signals.values()].sort((a,b)=>b.ids.length-a.ids.length || Number(b.kind==="mechanism")-Number(a.kind==="mechanism"));
    const stages=g.stages.map((stage,i)=>{
      const next=g.stages[i+1]?.ids.length??0;
      return {...stage, next, denominator:next+stage.failed, advice:advice[i]};
    });
    return {...g,stages,signals,hints:[...g.hints.values()],points:[...g.points.values()],cells:[...g.cells.values()].sort((a,b)=>b.ms-a.ms)};
  });
}

// Intent routing is local and bounded to the selected report. Never generate an ungrounded fix.
export const tools = ["overview","hint","sight","door","interaction","route","control","history","next","quality"];
export function interpret(text, prior) {
  if(typeof text!=="string"||text.length>200||!text.trim())throw Object.assign(Error("问题需为 1–200 个字符"),{status:400});
  const q=text.trim().toLowerCase();
  const follow=/^(然后呢|那怎么办|再说说|怎么改|下一步呢|有证据吗|为什么|证据呢|继续|如何验证)[？?！!。]*$/.test(q);
  if(follow && tools.includes(prior)) return {intent:prior,follow:true};
  const intent=[
    ["history",/之前|曾经|历史|类似|复验|旧案/],["control",/对照|正常|对比|比较|参照/],
    ["quality",/完整|可信|质量|丢|缺失|截断|证据不足/],["hint",/提示|线索|剧透|求助|hint/],
    ["sight",/视野|视觉|视线|看见|看到|镜头|可见|遮挡/],["interaction",/落空|交互|操作|命中|碰撞|拾取/],
    ["route",/路线|位置|走了|热力|停留|轨迹|绕路|移动/],["door",/门|机关|入槽|出口|通关/],
    ["next",/修复|调[整试]|怎么改|建议|下一步|排查|怎么办/],["overview",/总结|诊断|卡|问题|发生|概览|分析|为什么/]
  ].find(([,pattern])=>pattern.test(q))?.[0]??"unsupported";
  return {intent,follow:false};
}

export function answer(db, id, {text,prior}) {
  const r=db.get(id);
  const {intent,follow}=interpret(text,prior);
  const evidence=[];
  const add=(row,at,label)=>evidence.push({id:row.id,at,label});
  let fact="",next="";
  const duration=ms=>(ms/1000).toFixed(1)+" 秒";
  const first=r.diagnosis[0];
  const last=r.timeline.at(-1);
  switch(intent){
    case "history":{
      const cases=db.related(id);
      fact=cases.length?"找到 "+cases.length+" 份同类复验记录，其中 "+cases.filter(x=>x.result==="recurring").length+" 份仍触发规则。":"本机未找到符合条件的已复验案例。";
      next="按相同关卡和来源核对原始与复验记录。";
      for (const c of cases){add(db.get(c.id),null,"原始案例");add(db.get(c.target),null,"复验 · "+c.build)}
      break;
    }
    case "control":{
      const other=db.control(id);
      const delay=x=>x.stages.find((s,i)=>s.stage==="door"&&x.stages[i+1]?.stage==="open");
      if(other){
        const ref=delay(other), current=delay(r);
        fact="对照记录从入槽到开门用时 "+duration(ref.duration)+"。"+(current?"本场为 "+duration(current.duration)+"。":"本场缺少完整开门区间，无法计算差值。");
        add(other,ref.start,"对照入槽");if(current)add(r,current.start,"本场入槽");
      }else fact="没有找到可用的同构建开门对照。";
      next="检查地图、来源、构建与规则版本。单一对照不能作为平均值。";break;
    }
    case "hint":{
      const events=r.hintReview;
      fact="有 "+events.length+" 个提示观察窗口，"+events.filter(x=>x.result==="advanced").length+" 个在 60 秒内推进，"+events.filter(x=>x.result==="unknown").length+" 个观察不足。";
      next="对照未查看提示的同阶段记录，并询问玩家体验。先后发生不能证明提示有效。";
      events.slice(0,5).forEach(x=>add(r,x.at,x.id??"展示线索"));break;
    }
    case "sight":{
      const t=/锁槽/.test(text)?2:/雕像/.test(text)?1:r.findings[0]?.stage==="carry"?2:1;
      const f=r.movement.focus[t];
      fact=f.samples?(t===1?"雕像":"锁槽")+"附近 3 米内共 "+f.near+" 个采样，中心射线通畅 "+f.clear+" 个，受挡 "+f.blocked+" 个，视锥外 "+f.outside+" 个。":"缺少该目标的有效视角采样，不能推断玩家是否看见。";
      next="回查接近方向和遮挡。射线通畅不等于玩家注意到目标。";
      const sample=r.samples?.find(s=>s[7]===t && s[11]>=0 && Math.hypot(s[2]-s[8],s[3]-s[9],s[4]-s[10])<=300);
      if(sample)add(r,sample[0],"首次近距离采样");break;
    }
    case "route":{
      const m=r.movement;
      fact=m.coveredMs?"有效采样覆盖 "+duration(m.coveredMs)+"，平面移动约 "+(m.distanceCm/100).toFixed(1)+" 米，跳过 "+m.gaps+" 个无效或不连续区间。":"没有连续的有效空间采样。";
      next="结合位置图和同一时间的交互事件，观察停留是否发生在正确目标附近。";break;
    }
    case "door":{
      const door=r.stages.find(x=>x.stage==="door");
      fact=(door?"观察到入槽，首次等待阶段持续 "+duration(door.duration)+"。":"未观察到等待开门阶段。")+
        (r.openedAt===null?"没有开门记录。":"有开门记录。")+(r.outcome==="completed"?"有越过出口事件。":"没有越过出口的明确证据。");
      next=door?advice[2]:advice[1];
      if(door)add(r,door.start,"等待开始");
      if(r.openedAt!==null)add(r,r.openedAt,"开门");
      break;
    }
    case "interaction":{
      const interactions=r.timeline.filter(e=>e.kind==="interact"),miss=interactions.filter(e=>e.detail==="miss");
      fact="记录到 "+interactions.length+" 次交互，其中 "+miss.length+" 次未命中。";
      next="核对准星、距离和碰撞通道。命中物件也不代表操作生效。";
      miss.slice(0,5).forEach(e=>add(r,e.at,"未命中"));break;
    }
    case "quality":
      fact=(r.truncated?"事件已截断。":"未标记事件截断。")+(r.samplesTruncated?"空间采样不完整。":"")+
        (r.schema===2?"提供模拟时钟和活动时钟。":"旧格式只有相对墙钟。")+(r.outcome==="unknown"?"结局未知。":"有明确结局。");
      next="检查录制起点和结束原因，缺失的时间段不应补零。";break;
    case "overview": case "next":
      fact=first?first.title+"。"+first.observed:"未触发当前复核规则。最后阶段为"+r.lastStage+"。";
      next=first?.action??"查看末态与退出原因，不能由规则未命中推出无问题。";
      if(first)add(r,first.at,"首个待查阶段");break;
    default:
      fact="这份报告不足以回答该问题。可以询问开门、提示、交互、视线、移动、对照或历史复验。";
  }
  if(!evidence.length && intent!=="unsupported")add(r,last.at,"末态");
  return {intent,follow,fact,next,evidence,partial:r.truncated||!!r.samplesTruncated};
}

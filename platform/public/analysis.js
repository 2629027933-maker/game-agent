"use strict";
// Workbench views share only a report ID and time. No movement coordinates leave the local service.
let cohorts = [], selectedGroup = "", focusStamp = null;
const chats = new Map();
const resultText = v => ({completed:"越过出口",quit:"主动退出",restart:"重新开始",load:"读档",unknown:"结局未知"})[v] ?? "未知";
const percent = (a,b) => b ? (100*a/b).toFixed(1)+"%" : "—";
const meters = n => (n/100).toFixed(1)+" m";
const stageTitle = key=>({find:"寻找雕像",carry:"匹配锁槽",door:"等待开门",open:"前往出口"})[key]??key;
const dataIndex = (r,t) => Math.max(0,r.timeline.findLastIndex(event=>event.at<=t));
function metric(name,value,extra) {
  return section("metric",el("small",name),el("strong",value),el("small",extra));
}
function jump(id,at) {
  navigate("report/"+id+(at===null||at===undefined?"":"/"+Math.max(0,at)));
}
function cohortTitle(g) {
  return [g.automated?"自动化":"真人",g.map,g.batch||"无批次",g.build||"构建未标记",g.rule||"未知规则",g.schema===2?"游戏时钟":"墙钟"].join(" · ");
}
function exportText(name,text) {
  const url=URL.createObjectURL(new Blob([text],{type:"text/plain;charset=utf-8"}));
  const a=el("a");a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),2000);
}
function brief(g) {
  return [
    "# GameAgent 试玩评审",cohortTitle(g),"",
    "总计 "+g.total+" 场，含 "+g.excluded.cut+" 场截断。以下阶段漏斗纳入 "+g.eligible+" 场，按会话统计。",
    "明确越过出口 "+g.complete+" 场，未知结局 "+g.unknown+" 场。",
    ...g.stages.map((s,i)=>"- "+s.label+"　"+s.ids.length+" 场"+(i<4?"，可判定推进 "+s.next+"/"+s.denominator+"，观察不足 "+s.unknown:"")),
    "","## 复核清单",...g.signals.map(s=>"- "+s.title+" · "+s.ids.length+" 场。"+s.action+"\n  证据 "+s.ids.join("、")),
    "","## 提示观察",...g.hints.map(h=>"- "+stageTitle(h.stage)+" · "+(h.id??"未知")+"　推进 "+h.advanced+"，超窗 "+h.expired+"，未知 "+h.unknown),
    "","空间覆盖 "+seconds(g.coverageMs)+"。提示和推进只表明时间顺序。采样不能证明玩家注视。"
  ].join("\n");
}
function insightsView() {
  if (!cohorts.length) return [heading("试玩分析 / 本机","批次洞察"),
    card("导入第一场试玩",[el("p","从游戏的 Saved/Playtests 目录选择 JSON。真实试玩与自动化场次分开计算。"),
      actions(button("前往导入",()=>navigate("sessions"),true),button("刷新",activate))])];
  const g=cohorts.find(v=>v.key===selectedGroup)??cohorts.find(v=>!v.automated)??cohorts[0];
  selectedGroup=g.key;
  const total=cohorts.reduce((n,x)=>n+x.total,0);
  const header=heading("GAMEAGENT   /   PLAYTEST INTELLIGENCE","批次洞察",badge(g.automated?"自动化验证":"真人试玩",g.automated),g.map,"全库 "+total+" 场");
  const controls=section("scope",selector("关卡、来源与版本",cohorts.map(v=>[v.key,cohortTitle(v)]),g.key,k=>{selectedGroup=k;render();}),
    actions(button("刷新",activate),button("导出评审简报",()=>exportText("GameAgent-review.md",brief(g)),true)));
  const metrics=section("metrics",
    metric("本组记录",g.total,"漏斗纳入 "+g.eligible+" 场"),
    metric("明确过门",g.complete,"未知结局 "+g.unknown+" 场"),
    metric("有提示展示",g.withHints,"未截断 "+(g.total-g.excluded.cut)+" 场"),
    metric("有空间采样",g.withSpace,"有效片段 "+seconds(g.coverageMs)));
  const funnel = card("阶段推进",g.stages.map((s,j)=>{
    const row=section("funnelRow",section("spread",el("b",s.label),el("span",s.ids.length+" 场","num")));
    const bar=el("progress");
    bar.max=Math.max(g.eligible,1);bar.value=s.ids.length;bar.setAttribute("aria-label",s.label);
    row.append(bar);
    if (j<4) row.append(el("small","下一步 "+s.next+" / "+s.denominator+" 可判定 · "+percent(s.next,s.denominator)+" · 未知 "+s.unknown));
    return row;
  }),"按首次依序到达");
  const findings=card("优先复核",g.signals.length ? g.signals.map(s=>section("signal",
    section("spread",el("h3",s.title),badge(s.ids.length+" 场",true)),
    el("p",s.action,"muted"),actions(button("定位首场",()=>jump(s.ids[0],s.first))),
    evidenceLinks("查看关联记录",s.ids)
  )):[el("p","本组完整记录没有触发复核信号。缺失数据请查看下方质量说明。")],"按受影响会话数排序");
  const map=mapPanel(g);
  const quality=card("样本质量",[
    details([["总计 / 纳入",g.total+" / "+g.eligible],["截断排除",g.excluded.cut],["中途开始",g.excluded.midway],["阶段缺口",g.excluded.gap],
      ["空间记录截断",g.withPartialSpace],["明确退出 / 重开 / 读档",[g.outcomes.quit,g.outcomes.restart,g.outcomes.load].join(" / ")]]),
    el("p","漏斗排除中途开始、阶段缺口或事件截断。停留图使用有位置数据的完整事件记录，可含中途开始样本。","muted"),
    evidenceLinks("本组全部会话",g.ids)
  ]);
  const hintRows=g.hints.map(h=>section("signal",section("spread",el("h3",stageTitle(h.stage)+" · "+(h.id||"未标记")+" · L"+(h.level??"—")),
    badge(percent(h.advanced,h.advanced+h.expired))),el("small","60 秒内推进 "+h.advanced+" · 未推进 "+h.expired+" · 观察不足 "+h.unknown),
    evidenceLinks("查看展示证据",h.ids)));
  return [header,controls,metrics,section("columns region",funnel,findings),section("columns region",map,quality),
    card("提示后推进",hintRows.length?hintRows:[el("p","没有可用的提示展示记录。")],"未知不进入比例 · 不能推断因果")];
}

function mapPanel(g) {
  const canvas=el("canvas");
  canvas.className="spatial";
  canvas.width=1200;canvas.height=610;
  const nodes=[];
  if(g.cells.length) {
    drawMap(canvas,g.cells,g.points,[],0);
    nodes.push(canvas,el("small","每格 1 m × 1 m，金色越亮代表累计有效停留越长。相同坐标系内比较，按 UE 世界坐标投影。"));
    for(const spot of g.cells.slice(0,3)){
      nodes.push(section("spread rank",el("span","X "+spot.x+"　Y "+spot.y+" m"),el("b",seconds(spot.ms)+" · "+spot.visits+" 场")));
    }
  } else nodes.push(el("p","缺少连续的空间采样。旧记录仍可查看状态回放。"));
  return card("停留热力图",nodes,"单层 XY 投影");
}
function drawMap(canvas,cells,points,samples,index) {
  const c=canvas.getContext("2d"),w=canvas.width,h=canvas.height;
  c.fillStyle="#0c121d";c.fillRect(0,0,w,h);
  let minX=Infinity,minY=Infinity,maxX=-Infinity,maxY=-Infinity;
  function include(x,y){ minX=Math.min(minX,x);minY=Math.min(minY,y);maxX=Math.max(maxX,x);maxY=Math.max(maxY,y); }
  points.forEach(p=>include(p.x,p.y));
  samples.forEach(s=>include(s[2],s[3]));
  cells.forEach(cell=>include(100*cell.x+50,100*cell.y+50));
  if(!Number.isFinite(minX))return;
  const scale=Math.min((w-210)/Math.max(900,maxX-minX+150),(h-160)/Math.max(640,maxY-minY+150));
  const X=x=>(x-(minX+maxX)/2)*scale+w/2,Y=y=>(y-(minY+maxY)/2)*scale+h/2;
  const width=scale*100;
  c.lineWidth=1;c.strokeStyle="#202d3e";
  const stride=Math.max(1,Math.ceil(25/width))*width;
  c.beginPath();
  for(let x=(X(0)%stride+stride)%stride;x<w;x+=stride){c.moveTo(x,0);c.lineTo(x,h)}
  for(let y=(Y(0)%stride+stride)%stride;y<h;y+=stride){c.moveTo(0,y);c.lineTo(w,y)}
  c.stroke();
  const peak=cells.reduce((a,v)=>Math.max(a,v.ms),1);
  for(const v of cells) {
    c.fillStyle="rgba(255,166,81,"+(.15+.76*Math.sqrt(v.ms/peak))+")";
    c.fillRect(X(100*v.x),Y(100*v.y),Math.max(width-1,2),Math.max(width-1,2));
  }
  c.lineWidth=5;c.lineCap="round";
  for(let i=1;i<=index && i<samples.length;i++){
    const r=samples[i-1],s=samples[i],dt=s[1]-r[1];
    if(dt<=0 || dt>2500 || s[0]-r[0]>2500 || Math.hypot(s[2]-r[2],s[3]-r[3])>dt*1.5+100)continue;
    c.strokeStyle="#63dec1";c.beginPath();c.moveTo(X(r[2]),Y(r[3]));c.lineTo(X(s[2]),Y(s[3]));c.stroke();
  }
  function circle(x,y,r,color){c.fillStyle=color;c.beginPath();c.arc(x,y,r,0,Math.PI*2);c.fill()}
  c.font='bold 22px "Microsoft YaHei", sans-serif';
  const placed=[];
  for(const p of points){
    const x=X(p.x),y=Y(p.y);
    circle(x,y,9,"#ffb977");
    let labelY=y-26;
    while(placed.some(q=>Math.abs(q.x-x)<115 && Math.abs(q.y-labelY)<39))labelY+=44;
    if(labelY>h-22)labelY=y-72;
    placed.push({x,y:labelY});
    const labelX=x<w/2?x-95:x+24;
    c.fillStyle="#162133";c.fillRect(labelX-7,labelY-24,77,34);
    c.fillStyle="#ffcf99";c.fillText(["","雕像","锁槽","出口"][p.type],labelX,labelY);
  }
  const s=samples[index];
  if(s) {
    const x=X(s[2]),y=Y(s[3]),angle=s[5]*Math.PI/180;
    c.save();c.translate(x,y);c.rotate(angle);
    c.fillStyle="#67d7ff35";c.beginPath();c.moveTo(0,0);c.arc(0,0,72,-.55,.55);c.closePath();c.fill();
    circle(0,0,14,"#0c121d");circle(0,0,9,"#66e1ff");
    c.beginPath();c.moveTo(12,0);c.lineTo(32,0);c.strokeStyle="#99eaff";c.stroke();c.restore();
  }
  c.font='20px Consolas, monospace';c.fillStyle="#9baec8";c.fillText("UE   +X →   +Y ↓",20,32);
  c.fillRect(23,h-32,stride,3);c.fillText(Math.round(stride/width)+" m",23,h-42);
}
function motionPanel(r) {
  const samples=r.samples??[], m=r.movement;
  if(!samples.length)return card("玩家轨迹",[el("p","位置采样未保留。请检查录制容量。")]);
  const canvas=el("canvas"),range=el("input"),label=el("p",null,"sampleInfo");
  canvas.className="spatial"; canvas.width=1200;canvas.height=610;
  range.type="range";range.min=0;range.max=samples.length-1;range.step=1;
  range.setAttribute("aria-label","查看位置采样");
  const points=[];
  for(const s of samples)if(s[7] && !points.some(p=>p.type===s[7]))points.push({type:s[7],x:s[8],y:s[9]});
  const focus=section("focusStats");
  for(const [j,f] of m.focus.entries()){
    if(j===0 || !f.samples)continue;
    focus.append(section("signal",section("spread",el("b",["","雕像","匹配锁槽","出口区域"][j]),badge("最近 "+meters(f.minCm))),
      el("p","3 米内 "+f.near+" 次 · 通畅 "+f.clear+" · 遮挡 "+f.blocked+" · 锥外 "+f.outside,"muted")));
  }
  function show(index) {
    range.value=index;
    const s=samples[index];
    label.textContent=timestamp(s[0])+" · X "+s[2]+" / Y "+s[3]+" cm · 朝向 "+s[5]+"° · "+["无目标","雕像","锁槽","出口区域"][s[7]]+" · "+
      (["未知","视锥外","中心受挡","中心通畅"][s[11]+1]);
    drawMap(canvas,m.cells,points,samples,index);
  }
  const seek=at=>show(Math.max(0,samples.findLastIndex(s=>s[0]<=at)));
  range.oninput=()=>show(Number(range.value));
  if(focusStamp===null)show(samples.length-1);else seek(focusStamp);
  const panel=card("玩家轨迹与朝向",[
    section("columns",section("stack",canvas,range,label),
      section("stack",details([["位置样本",samples.length],["有效移动",meters(m.distanceCm)],["有效覆盖",seconds(m.coveredMs)],["跳过间隔",m.gaps]]),focus,
        el("small","金色为全场停留，绿色为已走过的连续轨迹，蓝色标记当前朝向。射线通畅不能证明玩家注意到目标。"))),
    ...(r.samplesTruncated?[badge("空间记录不完整",true)]:[])
  ],"按 UE 世界坐标投影 · 非眼动追踪");
  panel.id="movement";
  panel.seekAt=seek;
  return panel;
}

function casePanel(data) {
  const cardNodes=[], log=el("div",null,"qaLog");
  const id=data.id, history=chats.get(id)??[];
  if(!chats.has(id)){
    if(chats.size>=10)chats.delete(chats.keys().next().value);
    chats.set(id,history);
  }
  const facts=data.diagnosis;
  const top=facts[0];
  const state=data.path.rows;
  const foot=el("small","仅在本机按报告查询。刷新后清空对话，不会向模型提交提问。");
  if(state.length){
    const strip=section("milestones");
    for(const step of state){
      if(step.at===null)strip.append(section("milestone",el("b",step.label),el("small","未观察")));
      else {
        const b=button("",()=>jump(id,step.at));
        b.className="milestone done";
        b.append(el("b",step.label),el("small",timestamp(step.at)));strip.append(b);
      }
    }
    cardNodes.push(strip);
  }
  if(top)cardNodes.push(section("signal",el("h3",top.title),el("p",top.observed),el("p",top.action,"muted")));
  if(data.path.reason)cardNodes.push(el("small","此记录不纳入完整漏斗。"+({gap:"阶段不连续。",midway:"录制从中途开始。",cut:"事件已截断。"})[data.path.reason]));
  const form=el("form",null,"askForm"),input=el("input"),submit=el("button","查询","primary");
  input.maxLength=200;input.required=true;input.placeholder="例如：玩家在雕像附近看到了什么？";input.setAttribute("aria-label","询问当前报告");
  form.append(input,submit);
  function paint(){
    log.replaceChildren();
    for (const {q,a} of history.slice(-3)){
      const evidence=actions(...a.evidence.map(x=>button(x.label+(x.at===null?"":" · "+timestamp(x.at)),()=>jump(x.id,x.at))));
      log.append(section("query",el("small",q),el("p",a.follow?a.next:a.fact),
        el("p",a.follow?a.fact:a.next,"muted"),evidence,...(a.partial?[badge("样本不完整",true)]:[])));
    }
  }
  function ask(q) {
    if(!q.trim())return;
    void work(async()=>{
      const a=await request(playtestsPath+"/"+id+"/ask",{text:q,prior:history.at(-1)?.a.intent});
      history.push({q,a});
      if(history.length>8)history.shift();
      input.value="";paint();
    });
  }
  form.addEventListener("submit",e=>{e.preventDefault();ask(input.value);});
  paint();
  cardNodes.push(log,form,actions(...["门为什么没开","提示后推进了吗","视线遮挡","正常对照","历史复验"].map(q=>button(q,()=>ask(q))),
    button("清空",()=>{history.length=0;paint();})),foot);
  return card("诊断助手",cardNodes,resultText(data.outcome)+" · 基于已记录的证据");
}

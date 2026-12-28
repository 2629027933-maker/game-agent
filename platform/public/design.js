"use strict";

const designPath="/escape/design";
const themeInfo={
  guidance:["引导与可见性","视野","#6277e9"],
  mechanism:["机关与规则理解","机关","#e99551"],
  interaction:["操作与反馈","操作","#4d9cb5"],
  pacing:["节奏与难度","节奏","#b174cc"],
  delight:["值得保留的体验","体验","#34a589"],
  other:["待人工分类","待定","#8c97ac"],
};
const kindsInfo={blocked:"卡住了",confused:"没理解",enjoyed:"有意思",suggestion:"建议"};
const metricOptions=[["pickup","拾取雕像"],["slot","成功入槽"],["open","观测到开门"],["exit","越过出口"]];
const designStages={find:"寻找雕像",carry:"持有雕像",door:"等待开门",open:"出口开启",exit:"越过出口"};
const statusInfo={draft:"待设计",testing:"复验中",reviewed:"已复核"};

let researchView={cohorts:[],receipts:[],experiments:[],demo:false};
let designScope="", activeTopic="all", activeKind="all", designSearch="", designTab="overview";
let activeExperiment="", designDialog, resultsById=new Map();

async function refreshDesign() {
  researchView=await request(designPath);
  const groups=researchView.cohorts;
  if(!groups.some(c=>c.key===designScope)) {
    designScope=(groups.find(c=>c.source==="manual"&&c.build==="0.8.0")??groups.find(c=>c.source==="manual")??groups[0])?.key??"";
  }
}
async function designActivate(tab) {
  await Promise.all([refreshDesign(),refreshSessions()]);
  designTab=["overview","feedback","experiments"].includes(tab)?tab:"overview";
}
const scopeRow=()=>researchView.cohorts.find(row=>row.key===designScope);
const scopeTitle=c=>[c.batch||"未分批",c.build||"未标构建",c.source==="manual"?(researchView.demo?"模拟试玩":"真人"):"自动化"].join(" · ");
const inScope=()=>researchView.receipts.filter(x=>x.scope===designScope);
const countSessions=rows=>new Set(rows.map(r=>r.sessionId)).size;
const fmtRatio=(n,d)=>d?(100*n/d).toFixed(1)+"%":"—";
const action=(label,fn,style="")=>{const b=button(label,fn);b.classList.add("design-action");if(style)b.classList.add(style);return b;};
const groupFor=key=>researchView.cohorts.find(x=>x.key===key);
const chip=(text,theme="neutral")=>el("span",text,"research-chip "+theme);
const row=(...children)=>section("design-row",...children);
const block=(title,subtitle,body,extra)=>section("design-panel",section("surface-head",section("stack title-stack",el("h2",title),
  ...(subtitle?[el("p",subtitle)]:[])),...(extra?[extra]:[])),...body);
const stat=(label,value,note,icon,style)=>section("design-stat",section("spread",el("small",label),el("b",icon,"stat-icon "+style)),
  el("strong",String(value)),el("small",note));
function goDesign(tab) {navigate("design/"+tab);}
function designHero() {
  const content=section("hero-copy",
    section("hero-tag",el("i"),el("span",researchView.demo?"展示工作区 · 模拟数据":"项目 · 雕像密室")),
    el("h1","玩家反馈设计台"),
    el("p","跟着玩家的原话回到卡点，找到值得验证的关卡改动。"),
    actions(action("＋ 记录玩家反馈",()=>intakeDialog(),"filled"),action("查看设计实验  ↗",()=>goDesign("experiments"),"quiet"))
  );
  const room=el("canvas");room.width=1840;room.height=1000;room.setAttribute("aria-hidden","true");
  if(room.getContext("2d"))drawScene(room,{statue:"slot",door:"closed",plate:"triggered"},false);
  const art=section("hero-scene",room,section("scene-caption",el("i"),el("span","场景示意"),el("b","雕像密室")));
  return section("design-hero",art,content);
}
function designTabs(){
  return section("design-tabs",...[
    ["overview","◫","反馈概览"],["feedback","◈","证据收件箱"],["experiments","⊞","设计实验"]
  ].map(([tab,icon,name])=>{
    const b=action(icon+"  "+name,()=>goDesign(tab),designTab===tab?"current":"");
    b.setAttribute("aria-pressed",String(designTab===tab));
    return b;
  }));
}
function settingsBar(){
  const choices=researchView.cohorts.map(c=>[c.key,c.map+" · "+scopeTitle(c)]);
  return section("design-toolbar",designTabs(),
    ...(choices.length?[selector("显示批次",choices,designScope,key=>{designScope=key;activeTopic="all";activeKind="all";designSearch="";render();})]:[]));
}
function ranked(rows){
  return Object.entries(themeInfo).map(([topic,config])=>{
    const entries=rows.filter(r=>r.topic===topic);
    return {topic,config,entries,count:countSessions(entries)};
  }).filter(x=>x.count).sort((a,b)=>b.count-a.count);
}
function empty(title,detail,cta){return section("design-empty",el("h3",title),el("p",detail),...(cta?[cta]:[]));}
function themeList(groups, denominator){
  if(!groups.length)return empty("本批次暂无反馈","在会话里选择反馈时刻，主题会随新反馈更新。",action("添加第一条反馈",()=>intakeDialog(),"outline"));
  const max=Math.max(denominator,1);
  const list=section("theme-list");
  for(const v of groups){
    const control=action("",()=>{activeTopic=v.topic;goDesign("feedback");},"topic-control");
    const track=el("progress");track.value=v.count;track.max=max;track.setAttribute("aria-label",v.config[0]);
    const color=el("span",v.config[1],"topic-glyph");color.style.setProperty("--topic-color",v.config[2]);
    const summary=section("topic-main",section("spread",el("b",v.config[0]),el("small",v.count+" 场 · "+fmtRatio(v.count,denominator))),track);
    control.append(color,summary,el("span","›","chevron"));
    list.append(control);
  }
  return list;
}
function evidenceCard(r, compact=false) {
  const label=themeInfo[r.topic]?.[0]??"待人工分类";
  const quote=el("blockquote",r.note||"玩家只标记了类型，未附文字。");
  const tags=row(chip(kindsInfo[r.kind]??"反馈",r.kind==="enjoyed"?"mint":r.kind==="blocked"?"amber":"blue"),chip(r.reviewed?"人工确认":"待复核"));
  const meta=el("small",(r.build||"未标构建")+"  /  "+timestamp(r.at)+"  /  "+(designStages[r.stage]??r.stage));
  return section("evidence-tile",section("spread",tags,meta),quote,
    ...(r.expected&&!compact?[el("p","玩家预期　"+r.expected,"expected-copy")]:[]),
    section("event-row",el("span","◆","event-pin"),el("span","最近事件　"+r.event),...(r.partial?[chip("记录截断","amber")]:[])),
    section("spread proof-footer",el("small",label),action("打开证据  ↗",()=>proofDialog(r.id),"link-action")));
}
function overviewDesign(){
  const scope=scopeRow(), entries=inScope(), count=scope?.count??0;
  const themes=ranked(entries), advances=researchView.experiments.filter(x=>x.base===designScope);
  return [
    section("design-metrics",stat("本批试玩",count,scope?scopeTitle(scope):"等待导入","◇","blue"),
      stat("反馈覆盖",entries.length,countSessions(entries)+" 场有反馈","✦","violet"),
      stat("已确认反馈",entries.filter(x=>x.reviewed).length,"归类原因可人工核对","✓","mint"),
      stat("设计实验",advances.length,advances.filter(x=>x.status==="testing").length+" 项复验中","↗","amber")),
    section("design-board",
      block("反馈主题","按受影响会话排序，同场重复反馈只计一次。",[themeList(themes,count)],
        chip("本批 "+count+" 场","blue")),
      block("反馈证据","选择一条原话，核对记录时刻与引擎状态。",
        entries.length?[entries.find(r=>r.kind==="blocked"||r.kind==="confused")??entries[0], entries.find(r=>r.kind==="enjoyed")].filter(Boolean).map(r=>evidenceCard(r,true)):[empty("还没有可复核的证据","导入试玩会话，再选择对应的记录时刻。",action("查看试玩会话",()=>navigate("sessions"),"outline"))],
        action("查看全部  →",()=>{activeTopic="all";goDesign("feedback");},"link-action"))),
    block("设计实验","把反复出现的困惑转成可以验证的改动。",
      advances.length?[experimentRows(advances.slice(0,2))]:[empty("尚无实验","从一条已核对的反馈开始，记录改动与比较指标。")],
      action("实验工作区  →",()=>goDesign("experiments"),"link-action"))
  ];
}
function inboxDesign(){
  const items=inScope();
  const filtered=()=>items.filter(r=>(activeTopic==="all"||r.topic===activeTopic)&&
      (activeKind==="all"||r.kind===activeKind)&&[r.note,r.expected,r.event,r.sessionId].join(" ").toLowerCase().includes(designSearch.trim().toLowerCase()));
  const list=section("evidence-grid");
  function repaint(){
    const values=filtered();
    list.replaceChildren(...(values.length?values.map(x=>evidenceCard(x)):[empty("暂无匹配反馈","调整筛选，或选择一场记录新增反馈。")]));
    tally.textContent=values.length+" 条反馈";
  }
  const search=el("input");search.type="search";search.placeholder="搜索原话、事件或会话";search.value=designSearch;search.setAttribute("aria-label","搜索证据");
  search.addEventListener("input",()=>{designSearch=search.value;repaint();});
  const tally=el("small");
  repaint();
  return [block("证据收件箱","保留原话和玩家预期，并关联引擎事件。",[
    section("inbox-controls",search,
      selector("主题",[["all","全部"],...Object.entries(themeInfo).map(([k,v])=>[k,v[0]])],activeTopic,v=>{activeTopic=v;repaint();}),
      selector("反馈类型",[["all","全部"],...Object.entries(kindsInfo)],activeKind,v=>{activeKind=v;repaint();}),tally),list],
    action("＋ 新建反馈",()=>intakeDialog(),"filled"))];
}
function designView(){
  const branch={overview:overviewDesign,feedback:inboxDesign,experiments:experimentDesign}[designTab];
  return [section("research-surface",section("design-topbar",row(el("span","关卡设计","top-title"),el("span","/","top-divider"),
    el("span","雕像密室","top-project")),row(chip(researchView.demo?"演示数据":"本机数据","mint"),action("原工作台 ↗",()=>navigate("insights"),"link-action"))),
    designTab==="overview" ? designHero() : section("design-subhead",el("h1",designTab==="feedback"?"证据收件箱":"设计实验"),
      el("p",designTab==="feedback"?"从原话追到状态变化，核对主题和设计假设。":"对齐两个构建的观测口径，留下团队复验结论。")),
    settingsBar(),...branch())];
}

function modal(title, subtitle, draw) {
  if(!designDialog){
    designDialog=el("dialog",null,"research-dialog");
    designDialog.setAttribute("aria-labelledby","research-dialog-title");
    document.body.append(designDialog);
  }
  const head=el("h2",title);head.id="research-dialog-title";
  const close=action("×",()=>designDialog.close(),"close-modal");close.setAttribute("aria-label","关闭弹窗");
  const notice=el("p",null,"dialog-notice");notice.setAttribute("role","status");notice.hidden=true;
  const contents=el("div",null,"dialog-content");
  const busy=async (form,callback)=>{
    if(form.dataset.saving)return;
    form.dataset.saving="true";
    const elements=[...form.querySelectorAll("button,input,select,textarea")].filter(x=>!x.disabled);
    for(const item of elements)item.disabled=true;
    notice.hidden=true;
    try {await callback();}
    catch(error){notice.textContent=error.message;notice.hidden=false;}
    finally{delete form.dataset.saving;for(const item of elements)item.disabled=false;}
  };
  designDialog.replaceChildren(section("dialog-head",section("stack title-stack",head,el("p",subtitle)),close),notice,contents);
  if(!designDialog.open)designDialog.showModal();
  draw(contents, busy, notice);
}
function addSelect(form,label,options,selected){
  const input=selector(label,options,selected,()=>{});
  form.append(input);
  return input.querySelector("select");
}
function addField(form,label,value,max,multi=false,required=false){
  const x=field(label,value,max,multi);x.input.required=required;form.append(x.wrapper);return x.input;
}
function submitButton(label) {const b=el("button",label,"design-action filled");b.type="submit";return b;}
function rerenderDesign(){
  return refreshDesign().then(()=>{if(page==="design")render();});
}
function intakeDialog(sessionId,position) {
  modal("记录玩家反馈","请选择一场已导入的试玩和发生反馈的时间点。", (contents,save,notice)=>{
    const candidates=sessionId?sessions.filter(s=>s.id===sessionId):sessions;
    if(!candidates.length){
      contents.append(empty("没有试玩会话","导入一份试玩 JSON 后，即可把玩家反馈绑定到原始状态。",action("去导入",()=>{designDialog.close();navigate("sessions");},"filled")));
      return;
    }
    const form=el("form",null,"design-form");
    const records=addSelect(form,"关联会话",candidates.map(x=>[x.id,(x.buildLabel||x.build)+" · "+x.map+" · "+x.id.slice(-6)]),sessionId||candidates[0].id);
    const mark=addSelect(form,"反馈发生在",[],"");
    const markHint=el("small","正在读取会话…");form.append(markHint);
    const kind=addSelect(form,"你想标记什么？",Object.entries(kindsInfo),"blocked");
    const note=addField(form,"当时发生了什么？（可选）","",600,true);note.placeholder="例如：拿到雕像回来时，栅门挡住了路。";
    const expected=addField(form,"当时你期待发生什么？（可选）","",300,true);expected.placeholder="例如：我以为踩过压力板后门会一直开着。";
    const consent=el("input");consent.type="checkbox";consent.required=true;
    const consentLabel=row(consent,el("span","我自愿保存文字、会话和时间点，供团队复盘。"));
    consentLabel.classList.add("checkline");
    const consentWrap=el("label");consentWrap.append(consentLabel);form.append(consentWrap);
    const send=submitButton("保存这条反馈");send.disabled=true;
    form.append(actions(send,action("取消",()=>designDialog.close(),"outline")));
    contents.append(form);
    let ticket=0;
    async function loadTimeline(){
      const own=++ticket;send.disabled=true;mark.disabled=true;mark.replaceChildren();notice.hidden=true;
      try{
        const r=await request(playtestsPath+"/"+records.value);
        if(own!==ticket)return;
        const points=r.timeline.filter((e,i)=>!i||e.at!==r.timeline[i-1].at);
        if(typeof position==="number" && position>=r.timeline[0].at && position<=r.timeline.at(-1).at && !points.some(x=>x.at===position)){
          const event=r.timeline.findLast(e=>e.at<=position);
          points.push({...event,at:position});
          points.sort((a,b)=>a.at-b.at);
        }
        const choices=points.map(e=>{const o=el("option",timestamp(e.at)+" · "+e.label);o.value=e.at;return o;});
        mark.replaceChildren(...choices);
        if(position!=null && r.id===sessionId && points.some(e=>e.at===position))mark.value=position;
        else mark.selectedIndex=Math.max(0,points.findIndex(x=>x.at>0));
        markHint.textContent="反馈链接将打开该会话在此时间点的快照。";
        mark.disabled=false;send.disabled=false;
      }catch(error){if(own===ticket){notice.textContent=error.message;notice.hidden=false;}}
    }
    records.addEventListener("change",loadTimeline);void loadTimeline();
    form.addEventListener("submit",e=>{e.preventDefault();void save(form,async()=>{
      const receipt=await request(designPath+"/feedback",{sessionId:records.value,at:Number(mark.value),kind:kind.value,note:note.value,
        expected:expected.value,consent:consent.checked});
      await rerenderDesign();
      designDialog.close();
      message("已保存玩家反馈");
      if(page==="design" && researchView.receipts.some(r=>r.id===receipt.id))proofDialog(receipt.id);
    });});
  });
}
function proofDialog(id){
  const r=researchView.receipts.find(x=>x.id===id);
  if(!r)return;
  modal("设计证据",scopeTitle(groupFor(r.scope))+" · "+timestamp(r.at),(contents,save)=>{
    const topic=themeInfo[r.topic];
    contents.append(section("proof-hero",row(chip(kindsInfo[r.kind],"blue"),chip(r.reviewed?"人工确认":"自动建议","mint")),
      el("blockquote",r.note||"未附文字。"),...(r.expected?[el("p","玩家预期　"+r.expected)]:[])));
    contents.append(section("proof-facts",el("h3","引擎记录"),el("p",timestamp(r.eventAt)+" · "+r.event),
      row(...stateRows(r.state).map(([label,value])=>chip(label+" "+value))),
      el("small","最近事件与反馈相邻。事件与玩家表述共同用于复核。"),
      actions(action("查看会话时间线  ↗",()=>{designDialog.close();jump(r.sessionId,r.at);},"outline"))));
    const form=el("form",null,"design-form");
    const proposed=addSelect(form,"确认或修改设计主题",Object.entries(themeInfo).map(([key,cfg])=>[key,cfg[0]]),r.topic);
    form.append(actions(submitButton("确认主题"),action("生成实验草稿",()=>draftDialog(r.scope,r.topic),"outline"),
      action("撤回反馈",()=>{if(!window.confirm("删除这条反馈？关联的原始试玩记录将继续保留。"))return;void save(form,async()=>{
        await request(designPath+"/remove",{id});await rerenderDesign();designDialog.close();message("反馈已撤回");
      });},"danger")));
    form.addEventListener("submit",e=>{e.preventDefault();void save(form,async()=>{
      await request(designPath+"/classify",{id,topic:proposed.value,revision:r.revision});
      await rerenderDesign();proofDialog(id);
    });});
    contents.append(form,el("small","当前建议主题　"+topic[0]));
  });
}
function experimentRows(items){
  return section("experiment-list",...items.map(plan=>{
    const origin=groupFor(plan.base), next=groupFor(plan.variant);
    return section("experiment-row",el("span","↗","experiment-mark"),
      section("stack title-stack",el("b",plan.title),el("small",[origin?.build,next?.build].filter(Boolean).join(" → ")+" · "+
        (metricOptions.find(x=>x[0]===plan.metric)?.[1]??plan.metric))),
      chip(statusInfo[plan.status],plan.status==="reviewed"?"mint":"blue"),
      action("查看实验",()=>openExperiment(plan.id),"link-action"));
  }));
}
async function openExperiment(id){
  activeExperiment=id;
  await work(async()=>{resultsById.set(id,await request(designPath+"/evaluate",{id}));goDesign("experiments");});
}
async function draftDialog(scope,topic){
  modal("生成设计实验草稿","根据当前主题整理证据，目标和改动由设计师确认。",(body,save)=>{
    const form=el("div");
    const draft=action("生成可编辑草稿",()=>save(form,async()=>{
      const suggestion=await request(designPath+"/draft",{scope,topic});
      editExperiment({base:scope,variant:"",topic,title:suggestion.title,proposal:suggestion.proposal,metric:suggestion.metric,evidence:suggestion.evidence.map(e=>e.id),
        status:"draft",conclusion:"",reason:suggestion.reason,hypotheses:suggestion.hypotheses,question:suggestion.question});
    }),"filled");
    form.append(el("p","本主题　"+themeInfo[topic][0]),el("p","草稿包含原始反馈和一个可检验的改动方向。","muted"),actions(draft));
    body.append(form);
    draft.focus();
  });
}
function editExperiment(plan){
  modal(plan.id?"编辑设计实验":"确认设计实验草稿",plan.reason??"为两个构建定义一致的观察指标。",(body,save)=>{
    const base=groupFor(plan.base);
    if(!base){body.append(empty("基线批次不可用","检查原始记录是否仍保存在工作台。"));return;}
    const form=el("form",null,"design-form");
    form.append(chip("基线 "+scopeTitle(base),"blue"));
    if(!base.build||!base.rule) form.append(el("small","该批次可写草稿。版本对照需补齐构建与规则版本。"));
    if(plan.hypotheses?.length){
      form.append(section("proof-facts",el("h3","待验证的解释"),...plan.hypotheses.map(x=>el("p",x))));
    }
    const title=addField(form,"实验名称",plan.title,100,false,true);
    const proposal=addField(form,"设计改动与验证方式",plan.proposal,900,true,true);
    const question=addField(form,"场后追问（可选）",plan.question??"",240,true);
    const metric=addSelect(form,"观察指标",metricOptions,plan.metric);
    const compatible=!base.build||!base.rule?[]:researchView.cohorts.filter(c=>c.map===base.map&&c.source===base.source&&c.schema===base.schema&&c.rule===base.rule&&c.build&&c.build!==base.build);
    const variant=addSelect(form,"对照批次",[["","暂不关联"],...compatible.map(c=>[c.key,scopeTitle(c)])],plan.variant);
    const status=addSelect(form,"复核状态",Object.entries(statusInfo),plan.status);
    const conclusion=addField(form,"复验结论（已复核时必填）",plan.conclusion??"",800,true);
    const evidence=section("checklist",el("h3","引用的玩家反馈"));
    const options=researchView.receipts.filter(x=>x.scope===plan.base);
    for(const r of options){
      const input=el("input");input.type="checkbox";input.value=r.id;input.checked=plan.evidence.includes(r.id);
      const label=el("label");label.append(row(input,el("span",r.note||kindsInfo[r.kind])));label.classList.add("checkline");
      evidence.append(label);
    }
    form.append(evidence,actions(submitButton("保存实验"),action("取消",()=>designDialog.close(),"outline")));
    form.addEventListener("submit",e=>{e.preventDefault();void save(form,async()=>{
      const data={id:plan.id,revision:plan.revision,base:plan.base,topic:plan.topic,title:title.value,proposal:proposal.value,metric:metric.value,
        variant:variant.value,status:status.value,question:question.value,conclusion:conclusion.value,evidence:[...evidence.querySelectorAll("input:checked")].map(x=>x.value)};
      const result=await request(designPath+"/experiment",data);
      await refreshDesign();
      resultsById.set(result.id,await request(designPath+"/evaluate",{id:result.id}));
      designDialog.close();activeExperiment=result.id;goDesign("experiments");
      message("实验已保存");
    });});
    body.append(form);
  });
}
function experimentReport(plan){
  const result=resultsById.get(plan.id);
  const evidence=plan.evidence.map(id=>researchView.receipts.find(x=>x.id===id)).filter(Boolean);
  const exportReport=()=>{
    const lines=["# "+plan.title,"",plan.proposal,"",researchView.demo?"演示数据":"本机试玩数据",
      "观察指标　"+(result?.metric??metricOptions.find(x=>x[0]===plan.metric)?.[1]),
      ...(result?.groups??[]).map(g=>"- "+(groupFor(g.key)?scopeTitle(groupFor(g.key)):g.key)+"　达成 "+g.advance+"/"+(g.advance+g.failed)+"；未知 "+g.unknown+"；排除 "+g.excluded),
      "","## 玩家反馈",...evidence.map(x=>"- "+x.sessionId+" @ "+timestamp(x.at)+" · "+x.note.replaceAll("\n"," ")),
      "",plan.conclusion||"人工结论待补充。",plan.question ? "场后追问　"+plan.question : "","批次数据用于提出和检验假设，单凭差异不能确认因果。"];
    exportText("GameAgent-design-experiment.md",lines.join("\n"));
  };
  const columns=result?.groups.length?section("evaluation",...result.groups.map(g=>{
    const c=groupFor(g.key), bar=el("progress");bar.value=g.advance;bar.max=Math.max(1,g.advance+g.failed);
    bar.setAttribute("aria-label",result.metric);
    return section("evaluation-group",el("small",c?scopeTitle(c):"批次缺失"),el("strong",fmtRatio(g.advance,g.advance+g.failed)),bar,
      el("p","可判定 "+g.advance+" / "+(g.advance+g.failed)+" · 未知 "+g.unknown+" · 排除 "+g.excluded),
      ...(g.ids.length?[action("查看达成样本  ↗",()=>jump(g.ids[0].id,g.ids[0].at),"link-action")]:[]));
  })):el("p","等待读取复验结果。");
  return block(plan.title,plan.proposal,[
    ...(researchView.demo?[chip("展示数据 · 非真实效果","amber")]:[]),
    columns,
    ...(plan.question?[section("proof-facts",el("h3","场后追问"),el("p",plan.question))]:[]),
    el("small","比例使用已明确达成与明确未达成的记录。未知、截断或阶段不连续的记录单列。"),
    ...(plan.conclusion?[section("proof-facts",el("h3","人工复验结论"),el("p",plan.conclusion))]:[]),
    actions(action("编辑实验",()=>editExperiment(plan),"filled"),action("导出实验报告",exportReport,"outline"),
      action("删除实验",()=>{if(!window.confirm("删除此实验？反馈和试玩证据仍会保留。"))return;void work(async()=>{
        await request(designPath+"/remove-experiment",{id:plan.id,revision:plan.revision});
        resultsById.delete(plan.id);activeExperiment="";await refreshDesign();render();message("实验已删除");
      });},"danger")),
    section("evidence-grid",...evidence.map(x=>evidenceCard(x,true)))],chip(statusInfo[plan.status],"mint"));
}
function experimentDesign(){
  const existing=researchView.experiments;
  const plan=existing.find(x=>x.id===activeExperiment)??existing[0];
  if(plan?.id&&!resultsById.has(plan.id)) {
    const id=plan.id;
    resultsById.set(id,null);
    void request(designPath+"/evaluate",{id}).then(result=>{
      resultsById.set(id,result);
      if(page==="design"&&designTab==="experiments")render();
    }).catch(error=>message(error.message));
  }
  return [block("设计实验一览","对照相同关卡与规则，记录改动和人工结论。",
    existing.length?[experimentRows(existing)]:[empty("还没有设计实验","先核对一条玩家反馈，然后生成草稿。",action("打开证据收件箱",()=>goDesign("feedback"),"outline"))]),
    ...(plan?[experimentReport(plan)]:[])];
}

let captureReport, captureAt;
function playerFeedbackView() {
  const report=captureReport;
  const form=el("form",null,"player-form");
  const heading=section("player-intro",chip("雕像密室 · 自愿反馈","mint"),el("h1","告诉我们你的试玩感受"),
    el("p","选择一个记得的时刻。你的原话会和该时刻的游戏记录一起保存。"));
  const canvas=el("canvas");canvas.width=1840;canvas.height=1000;canvas.setAttribute("aria-hidden","true");
  const markers=report.timeline.filter((event,index)=>!index||event.at!==report.timeline[index-1].at);
  if(!markers.some(e=>e.at===captureAt)&&captureAt>=markers[0].at&&captureAt<=markers.at(-1).at){
    markers.push({...report.timeline[dataIndex(report,captureAt)],at:captureAt});
    markers.sort((a,b)=>a.at-b.at);
  }
  const point=addSelect(form,"你描述的是哪个时刻？",markers.map(e=>[e.at,timestamp(e.at)+(e.kind==="end"?" · 试玩结束":"")]),String(captureAt));
  if(point.selectedIndex<0)point.selectedIndex=markers.length-1;
  const group=el("fieldset",null,"reaction-pick");
  group.append(el("legend","那一刻感觉如何？"));
  for(const [kind,label] of Object.entries(kindsInfo)){
    const input=el("input");input.type="radio";input.name="reaction";input.value=kind;input.required=true;
    const labelNode=el("label");labelNode.append(input,el("span",label));
    group.append(labelNode);
  }
  form.append(group);
  const note=addField(form,"当时发生了什么？","",600,true);note.placeholder="写下你还记得的细节（可选）";
  const expected=addField(form,"当时你以为接下来会发生什么？","",300,true);expected.placeholder="用自己的话描述（可选）";
  const agree=el("input");agree.type="checkbox";agree.required=true;
  const consent=el("label",null,"checkline");consent.append(row(agree,el("span","我自愿把文字和这个试玩时刻保存在本机，供设计团队查看。")));
  const notice=el("p",null,"dialog-notice");notice.setAttribute("role","status");notice.hidden=true;
  const submit=submitButton("提交反馈");
  form.append(consent,notice,actions(submit,action("跳过",()=>navigate("report/"+report.id),"outline")));
  form.addEventListener("submit",async e=>{
    e.preventDefault();
    if(submit.disabled)return;
    submit.disabled=true;notice.hidden=true;
    try {
      await request(designPath+"/feedback",{sessionId:report.id,at:Number(point.value),kind:new FormData(form).get("reaction"),
        note:note.value,expected:expected.value,consent:agree.checked});
      form.replaceWith(empty("反馈已保存","这条记录已加入设计台的证据收件箱。",action("返回工作台",()=>goDesign("overview"),"filled")));
    }catch(error){notice.textContent=error.message;notice.hidden=false;submit.disabled=false;}
  });
  const previewMoment=()=>drawScene(canvas,report.timeline[dataIndex(report,Number(point.value))].state,false);
  point.addEventListener("change",previewMoment);
  previewMoment();
  return section("research-surface player-survey",section("survey-layout",section("survey-visual",heading,canvas),
    section("design-panel survey-note",form)));
}

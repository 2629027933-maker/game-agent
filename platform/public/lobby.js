"use strict";

const playerPages=new Set(["lobby","play","codex"]);
const artworks={escape:"/covers/escape.png",garden:"/covers/garden.png",cards:"/covers/cards.png"};
const themeFor=project=>Object.hasOwn(artworks,project.lobby?.theme)?project.lobby.theme:"default";
const icons={
  arrow:"M4 12h15m-6-6 6 6-6 6",back:"M20 12H5m6-6-6 6 6 6",play:"m9 5 11 7-11 7V5Z",
  grid:"M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z",
  time:"M12 7v5l3 2m6-2a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z",spark:"M12 2l2.8 7.2L22 12l-7.2 2.8L12 22l-2.8-7.2L2 12l7.2-2.8L12 2Z",
  shield:"M12 22c4-2 8-5 8-11V5l-8-3-8 3v6c0 6 4 9 8 11Zm-3-10 2 2 4-4",
  focus:"M12 3v4m0 10v4M3 12h4m10 0h4m-5 0a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z",
  ember:"M12 22c-6 0-9-5-7-10l4 3 1-4 2-8c4 4 7 8 7 12a7 7 0 0 1-7 7Z",
  end:"M6 6h12M6 12h12M6 18h12m-3-3 3 3-3 3",chevron:"m9 5 7 7-7 7",
  reset:"M3 11a9 9 0 1 1 3 8M3 4v7h7",check:"m5 12 4 4 10-10",
};
function lobbyIcon(name,size=18){
  const ns="http://www.w3.org/2000/svg",svg=document.createElementNS(ns,"svg"),path=document.createElementNS(ns,"path");
  svg.setAttribute("viewBox","0 0 24 24");svg.setAttribute("width",size);svg.setAttribute("height",size);
  svg.setAttribute("aria-hidden","true");path.setAttribute("d",icons[name]??icons.spark);
  for(const [key,value] of Object.entries({fill:"none",stroke:"currentColor","stroke-width":"1.65","stroke-linecap":"round","stroke-linejoin":"round"}))path.setAttribute(key,value);
  svg.append(path);
  return svg;
}
function primaryButton(label, fn, style="",icon){
  const b=button("",fn);b.className="lobby-button "+style;
  if(icon)b.append(lobbyIcon(icon));
  b.append(document.createTextNode(label));return b;
}
function portalLink(text,target,className="",icon){
  const link=el("a",null,className);link.href="#"+target;
  if(icon)link.append(lobbyIcon(icon));link.append(document.createTextNode(text));
  return link;
}
const lobbyCatalog=()=>projects.filter(p=>!p.error).sort((a,b)=>(a.lobby?.order??100)-(b.lobby?.order??100)||a.name.localeCompare(b.name,"zh"));
let spotlight="", genre="all", lobbyDemo=false;
function setVisit(id){
  try{localStorage.setItem("gameagent-last-"+(lobbyDemo?"demo":"local"),id);}catch{}
}
function lastVisited(){
  try{return localStorage.getItem("gameagent-last-"+(lobbyDemo?"demo":"local"));}catch{return null;}
}
function titleMark(){
  const mark=el("a",null,"portal-brand");mark.href="#lobby";mark.append(section("portal-logo",lobbyIcon("spark",22)),el("b","GameAgent"));
  return mark;
}
function portalHeader(active){
  const nav=el("nav",null,"portal-nav");nav.setAttribute("aria-label","玩家导航");
  const catalogLink=portalLink("游戏大厅","lobby","hall-nav","grid");
  if(active==="lobby")catalogLink.setAttribute("aria-current","page");
  const studio=portalLink("开发者后台","design","developer-link");
  nav.append(catalogLink,studio);
  return section("portal-header",titleMark(),nav);
}
function portalFooter(){
  return section("portal-footer",el("span","GameAgent"),portalLink("开发者后台","design"),
    el("span",lobbyDemo?"本机演示工作区 · 后台为模拟数据":"本机试玩 · 各游戏独立保存进度"));
}
function cover(project, style=""){
  const theme=themeFor(project), surface=section("game-art theme-"+theme+" "+style);
  const image=project.lobby?.cover ? "/covers/"+project.lobby.cover+".png" : artworks[theme];
  if(image){
    const img=el("img");img.src=image;img.alt="";img.decoding="async";
    img.addEventListener("error",()=>img.remove());surface.append(img);
  }else surface.append(lobbyIcon("grid",82));
  return surface;
}
function gameCard(project){
  const info=project.lobby??{},link=el("a",null,"game-tile");
  link.href="#play/"+project.id;
  const art=cover(project);
  art.append(el("span",info.kind??"独立游戏","game-type"));
  const details=section("tile-copy",el("h3",project.name),el("p",info.description??project.goal));
  const duration=section("tile-meta",lobbyIcon("time",14),el("span",info.duration??"按自己的节奏"));
  details.append(section("tile-foot",duration,section("enter-card",el("span","进入游戏"),lobbyIcon("arrow",17))));
  link.append(art,details);
  return link;
}
function lobbyView(){
  const all=lobbyCatalog();
  const root=section("player-portal",portalHeader("lobby"));
  if(!all.length){
    root.append(section("portal-empty",el("h1","暂时没有可玩的游戏"),el("p","请在项目配置中添加有效游戏。")),portalFooter());return root;
  }
  const last=lastVisited(), featured=all.find(x=>x.id===spotlight)??all.find(x=>x.id==="cards")??all[0];
  const saved=all.find(x=>x.id===last);
  const hero=section("portal-hero",cover(featured,"hero-cover"));
  const intro=section("hero-intro",section("featured-title",el("span",null,"mini-dot"),el("span","游戏助手")),
    el("h1","在你需要时，\n给你一点线索。"),
    el("p","选择一款游戏。GameAgent 会跟着当前进度，在你求助时给出分级提示。"),
    section("hero-buttons",portalLink(saved?"继续 "+saved.name:"试玩 "+featured.name,"play/"+(saved??featured).id,"lobby-button player-primary","play"),
      primaryButton("浏览游戏",()=>document.getElementById("game-library")?.scrollIntoView({block:"start"}),"player-secondary")));
  const marker=section("spotlight-label",el("span","当前展示"),el("b",featured.name));
  const picks=section("spotlight-picks");
  for(const p of all.slice(0,6)){
    const b=primaryButton("",()=>{spotlight=p.id;render();document.querySelector('[data-spotlight="'+p.id+'"]')?.focus();},"spotlight-dot");
    b.setAttribute("aria-label","展示"+p.name);b.setAttribute("aria-pressed",String(p.id===featured.id));b.dataset.spotlight=p.id;
    picks.append(b);
  }
  hero.append(intro,section("spotlight",marker,picks));
  const types=[...new Set(all.map(p=>p.lobby?.kind??"独立游戏"))];
  if(!types.includes(genre))genre="all";
  const library=section("portal-library");library.id="game-library";
  const filters=section("genre-tabs");
  for(const type of ["all",...types]){
    const b=primaryButton(type==="all"?"全部":type,()=>{genre=type;render();
      [...document.querySelectorAll(".genre-tabs button")].find(x=>x.dataset.genre===type)?.focus();},"genre-tab");
    b.dataset.genre=type;b.setAttribute("aria-pressed",String(genre===type));filters.append(b);
  }
  const selected=all.filter(p=>genre==="all"||(p.lobby?.kind??"独立游戏")===genre);
  library.append(section("library-head",section("library-title",el("h2","游戏库"),el("span",String(selected.length),"game-count")),filters),
    section("game-library-grid",...selected.map(gameCard)));
  root.append(el("div",null,"portal-space"),hero,library,portalFooter());return root;
}
function playStatus(data){
  const stats=data.lobby?.stage?.stats??Object.entries(data.fields).map(([key,field])=>[field.label,field.values[data.state[key]]]);
  return section("play-stats",...stats.map(([label,value])=>section("play-stat",el("small",label),el("strong",value))));
}
async function playerAct(action, body={}, visibleHint=false) {
  const initial=game, route=routeRevision;
  await work(async()=>{
    try{
      let result=await request("/"+initial.id+"/"+action,{token:initial.token,...(action==="hint"?{adaptive:true}:{}),...body});
      if(route!==routeRevision)return;
      if(visibleHint && result.proposal?.status==="pending" && result.proposal.level<3){
        result=await request("/"+initial.id+"/review",{token:result.token,decision:"reveal"});
        if(route!==routeRevision)return;
      }
      game=result;render();
      document.querySelector(visibleHint||action==="feedback"?"#player-assistant h2":"#play-heading")?.focus({preventScroll:true});
    }catch(error){
      if(error.status===409&&route===routeRevision){
        const fresh=await request("/"+initial.id+"/state");
        if(route===routeRevision){game=fresh;render();}
      }
      if(route===routeRevision)message(error.message);
    }
  });
}
function assistantView(data,finished){
  const proposal=data.proposal, panel=section("assistant-panel");panel.id="player-assistant";
  const title=el("h2","GameAgent");title.tabIndex=-1;
  panel.append(section("assistant-head",section("assistant-avatar",lobbyIcon("spark",23)),section("assistant-names",title,el("p","当前游戏 · "+data.name))));
  const answer=section("assistant-answer");answer.setAttribute("aria-live","polite");
  if(finished){
    answer.append(el("span",data.lobby.finish.status==="success"?"挑战完成":"挑战结束","answer-label"),
      el("p",data.lobby.finish.text),primaryButton("再玩一次",()=>playerAct("reset"),"player-secondary","reset"));
  }else if(proposal?.status==="pending"){
    answer.append(el("span",proposal.level===3?"解法确认":"线索已就绪","answer-label"),
      el("p",proposal.level===3?"下一条会直接给出该步骤的操作。确定查看吗？":"线索已经准备好。"),
      section("answer-actions",primaryButton(proposal.level===3?"查看解法":"查看线索",()=>playerAct("review",{decision:"reveal"},true),"player-primary"),
        primaryButton("跳过",()=>playerAct("review",{decision:"dismiss"},true),"player-secondary")));
  }else if(proposal?.hint){
    const level=proposal.hint.level;
    answer.append(el("span",["","一级 · 方向","二级 · 线索","三级 · 解法"][level],"answer-label"),el("p",proposal.hint.text));
    if(proposal.nextLevel)answer.append(primaryButton("更具体一点",()=>playerAct("hint",{more:true},true),"player-primary","arrow"));
    if (proposal.trace?.adaptive?.considered.length > 1) answer.append(primaryButton("换一个方向",()=>playerAct("hint",{level:proposal.hint.level,alternate:true},true),"player-secondary"));
    const labels={helpful:"已记录 · 有帮助",unhelpful:"已记录 · 没帮助"};
    answer.append(proposal.feedback?el("small",labels[proposal.feedback],"hint-votes"):
      section("hint-votes",primaryButton("有帮助",()=>playerAct("feedback",{rating:"helpful"}),"text-button"),
        primaryButton("没帮助",()=>playerAct("feedback",{rating:"unhelpful"}),"text-button")));
  }else {
    answer.append(el("span","按当前进度提示","answer-label"),
      el("p",proposal?.status==="empty"?"这一步暂时没有合适的线索。":
        proposal?.status==="dismissed"?"已跳过提示。你可以继续游玩，或重新请求一级线索。":"遇到卡点时，先看一个方向。你可以自行决定要不要看更具体的提示。"),
      primaryButton("给我一点线索",()=>playerAct("hint",{level:1},true),"player-primary","spark"));
  }
  panel.append(answer);
  if (!finished && proposal?.status !== "pending") {
    const question = field("想问什么？", "", 300);
    panel.append(section("recent-play", question.wrapper, primaryButton("询问助手", () => playerAct("hint", { level: 1, text: question.input.value }, true), "player-secondary")));
  }
  if (proposal?.trace?.adaptive && proposal.hint) {
    const reasons = { intent: "匹配你的问题", alternate: "切换同级提示", memory: "参考之前的提示反馈", state: "匹配当前状态" };
    panel.append(el("small", "选择依据 · " + reasons[proposal.trace.adaptive.reason], "hint-votes"));
  }
  if (data.memory) {
    const mem = data.memory;
    const profile = section("recent-play", el("h3", "本机玩家记忆"),
      el("p", `求助 ${mem.requests} 次 · 完成 ${mem.wins} 场 · 提示好评 ${mem.helpful} 次`),
      el("small", mem.preferredLevel ? `最常查看 ${mem.preferredLevel} 级提示` : "开始试玩后积累偏好"),
      primaryButton("清除记忆", () => { if (window.confirm("清除该游戏的自适应记忆？试玩记录仍会保留。")) void playerAct("forget-memory"); }, "text-button"));
    panel.append(profile);
  }
  const facts=data.events.filter(e=>e.kind==="action"||e.kind==="reset").slice(-3).reverse();
  if(facts.length)panel.append(section("recent-play",el("h3","最近操作"),...facts.map(e=>section("recent-entry",lobbyIcon("check",13),el("span",e.label)))));
  return panel;
}
function playerView(){
  const root=section("player-portal play-portal",portalHeader("play"));
  const data=game, project=lobbyCatalog().find(p=>p.id===projectId);
  if(!data||!project){
    root.append(section("portal-empty",el("h1","游戏不可用"),el("p","选择大厅里可运行的游戏。"),portalLink("回到游戏大厅","lobby","lobby-button player-primary","back")));return root;
  }
  const phase=data.lobby?.stage, ending=data.lobby?.finish;
  const breadcrumb=section("play-breadcrumb",portalLink("游戏大厅","lobby","","back"),lobbyIcon("chevron",13),el("span",data.name));
  const switcher=selector("切换游戏",lobbyCatalog().map(x=>[x.id,x.name]),project.id,id=>navigate("play/"+id));
  const scene=cover(project,"play-scene");scene.append(section("scene-text",el("span",project.lobby?.format??"网页试玩"),el("h1",data.name),el("p",data.goal)));
  const heading=el("h2",phase?.title??"当前进度");heading.id="play-heading";heading.tabIndex=-1;
  const box=section("play-control",section("play-stage-head",section("play-stage-copy",heading,el("p",phase?.detail??data.goal)),
    primaryButton("重开",()=>{if(window.confirm("重新开始这款游戏？"))void playerAct("reset");},"player-secondary","reset")),playStatus(data));
  const available=data.actions.filter(a=>!a.developerOnly);
  if(ending)box.append(el("p",ending.text,"play-result "+ending.status));
  else if(available.length){
    const cards=section(data.lobby?.moves?"hand-grid":"play-actions");
    for(const item of available){
      const move=data.lobby?.moves?.[item.id];
      if(move){
        const card=primaryButton("",()=>playerAct("player-action",{id:item.id}),"hand-card");
        card.append(section("hand-top",lobbyIcon(move.symbol,25),el("span",move.cost+" 能量")),
          el("strong",move.title),el("small",move.detail));cards.append(card);
      }else cards.append(primaryButton(item.label,()=>playerAct("player-action",{id:item.id}),"player-primary","arrow"));
    }
    box.append(cards);
  }else box.append(el("p","当前没有可用操作。你可以重开这款游戏。","play-result"));
  root.append(section("play-top",breadcrumb,switcher,...(project.id==="cards"?[codexEntry()]:[]),primaryButton("找助手",()=>{document.getElementById("player-assistant")?.scrollIntoView({block:"start"});document.querySelector("#player-assistant h2")?.focus({preventScroll:true});},"mobile-assist player-secondary","spark")),section("play-board",section("play-main",scene,box),assistantView(data,!!ending)),portalFooter());
  return root;
}

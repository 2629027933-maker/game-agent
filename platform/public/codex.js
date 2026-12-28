"use strict";

let codexCards=[], codexRole="all", codexQuery="", codexSource, codexDialog, codexVisible=[];
const roleSymbols={"远程辅助":"spark","坦克护卫":"shield","伤害输出":"ember","治疗支援":"focus","战线控制":"end"};
const hueRoles={"远程辅助":"violet","坦克护卫":"blue","伤害输出":"amber","治疗支援":"mint","战线控制":"rose"};
const formatNumber=n=>String(n).padStart(2,"0");

async function loadCodex() {
  const data=await request("/cards/codex");
  return data.cards;
}
function codexEntry(){
  const link=portalLink("卡牌图鉴","codex","lobby-button codex-entry","grid");
  link.append(el("span","15 张","codex-entry-count"));
  return link;
}
function codexImage(card, mode="tile"){
  const img=el("img");
  img.src="/card-art/"+card.id+".png";
  img.width=1024;
  img.height=1536;
  img.alt=mode==="detail"?card.alt:"";
  img.loading=mode==="tile"&&card.no>5?"lazy":"eager";
  img.decoding="async";
  return img;
}
function buildCodexTile(card) {
  const {name,no,role,tags}=card;
  const button=primaryButton("",()=>openCodexDetail(card.id),"codex-card");
  button.dataset.cardId=card.id;
  button.dataset.role=hueRoles[role];
  button.setAttribute("aria-label","卡牌 "+no+" "+name+"，查看技能");
  button.append(section("codex-art",codexImage(card),el("span",formatNumber(no),"codex-index"),
    section("codex-role",lobbyIcon(roleSymbols[role],12),el("span",role))),
    section("codex-card-body",el("h3",name),section("codex-tags",...tags.slice(0,3).map(x=>el("span",x))),
      section("codex-card-link",el("span","查看技能"),lobbyIcon("arrow",15))));
  return button;
}
function repaintCodex(){
  const list=document.getElementById("codex-list"), summary=document.getElementById("codex-summary");
  if(!list||!summary)return;
  const q=codexQuery.toLowerCase().trim();
  codexVisible=codexCards.filter(card=>(codexRole==="all"||card.role===codexRole)&&[card.no,formatNumber(card.no),card.name,card.role,
    ...card.tags,...card.skills.map(x=>x.text)].join(" ").toLowerCase().includes(q));
  summary.textContent=codexVisible.length+" / "+codexCards.length+" 张";
  list.replaceChildren(...(codexVisible.length?codexVisible.map(buildCodexTile):
    [section("codex-no-results",el("h3","未找到符合条件的卡牌"),el("p","试试搜索技能关键词，或清除筛选。"),
      primaryButton("清除筛选",()=>{codexRole="all";codexQuery="";render();
        document.getElementById("codex-query")?.focus();},"player-secondary"))]));
}
function codexView() {
  const root=section("player-portal codex-portal",portalHeader("codex"));
  const back=portalLink("返回星火回合","play/cards","codex-back","back");
  const featured=[codexCards[0],codexCards[11],codexCards[13]].filter(Boolean);
  const montage=section("codex-montage",...featured.map(c=>section("montage-art",codexImage(c,"hero"))));
  montage.setAttribute("aria-hidden","true");
  const hero=section("codex-hero",montage,section("codex-hero-copy",
    el("h1","星火卡牌图鉴"),el("p","浏览 "+codexCards.length+" 张卡牌的主动技能和被动效果。"),
    section("codex-hero-meta",lobbyIcon("grid",15),el("span","全卡牌 "+codexCards.length+" 张"))));
  const palette=section("codex-filters");
  const types=[...new Set(codexCards.map(x=>x.role))];
  for(const role of ["all",...types]){
    const button=primaryButton(role==="all"?"全部定位":role,()=>{
      codexRole=role;
      for(const control of palette.querySelectorAll("button"))control.setAttribute("aria-pressed",String(control.dataset.filter===role));
      repaintCodex();
    },"codex-filter",role==="all"?undefined:roleSymbols[role]);
    button.dataset.filter=role;
    button.setAttribute("aria-pressed",String(role===codexRole));
    palette.append(button);
  }
  const search=el("input");
  search.id="codex-query";
  search.type="search";search.value=codexQuery;
  search.placeholder="搜索卡名、印记或技能关键词";
  search.setAttribute("aria-label","搜索卡牌和技能");
  search.addEventListener("input",()=>{codexQuery=search.value;repaintCodex();});
  const total=el("span","", "codex-result-count");total.id="codex-summary";total.setAttribute("aria-live","polite");
  const list=section("codex-grid");list.id="codex-list";
  root.append(section("codex-path",back,el("span","/"),el("span","卡牌图鉴")),hero,
    section("codex-toolbar",palette,section("codex-search-wrap",search,total)),list,
    section("codex-notes",el("span","卡名与定位用于图鉴展示。技能正文沿用原设计。"),
      portalLink("返回试玩","play/cards","lobby-button player-secondary","back")),portalFooter());
  return root;
}
function openCodexDetail(id) {
  const card=codexCards.find(x=>x.id===id);
  if(!card)return;
  if(!codexDialog){
    codexDialog=el("dialog",null,"codex-detail");
    codexDialog.setAttribute("aria-labelledby","codex-detail-name");
    codexDialog.addEventListener("close",()=>{
      const tile=[...document.querySelectorAll(".codex-card")].find(x=>x.dataset.cardId===codexSource);
      (tile??document.getElementById("codex-query"))?.focus();
      codexSource=null;
    });
    codexDialog.addEventListener("click",event=>{
      if(event.target!==codexDialog)return;
      const bounds=codexDialog.getBoundingClientRect();
      if(event.clientX<bounds.left||event.clientX>bounds.right||event.clientY<bounds.top||event.clientY>bounds.bottom)codexDialog.close();
    });
    codexDialog.addEventListener("keydown",event=>{
      if(event.key==="ArrowLeft"||event.key==="ArrowRight"){
        event.preventDefault();
        moveCodexDetail(codexDialog.dataset.cardId,event.key==="ArrowLeft"?-1:1);
      }
    });
    document.body.append(codexDialog);
  }
  if(!codexDialog.open)codexSource=id;
  codexDialog.dataset.cardId=id;
  codexDialog.dataset.role=hueRoles[card.role];
  const shown=codexVisible.length?codexVisible:codexCards;
  const index=shown.findIndex(x=>x.id===id);
  const close=primaryButton("关闭",()=>codexDialog.close(),"codex-close");
  const name=el("h2",card.name);name.id="codex-detail-name";name.tabIndex=-1;
  const art=section("detail-art",codexImage(card,"detail"),
    el("span","卡牌 "+formatNumber(card.no),"detail-number"));
  const skills=section("detail-skills",...card.skills.map(({label,text},i)=>section("detail-skill",
    section("skill-symbol",lobbyIcon(i===0?"spark":i===1?"focus":"shield",19)),
    section("skill-copy",el("h3",label),el("p",text)))));
  const prev=primaryButton("上一张",()=>moveCodexDetail(id,-1),"player-secondary","back");
  const next=primaryButton("下一张",()=>moveCodexDetail(id,1),"player-secondary","arrow");
  prev.disabled=index<=0;next.disabled=index>=shown.length-1||index<0;
  const bar=section("detail-nav",prev,el("span",(index+1)+" / "+shown.length),next);
  const body=section("detail-body",section("detail-head",section("detail-meta",section("codex-role",
    lobbyIcon(roleSymbols[card.role],15),el("span",card.role)),name),close),
    section("codex-tags",...card.tags.map(x=>el("span",x))),skills,bar);
  codexDialog.replaceChildren(section("detail-layout",art,body));
  if(!codexDialog.open)codexDialog.showModal();
  name.focus({preventScroll:true});
}
function moveCodexDetail(id,delta){
  const shown=codexVisible.length?codexVisible:codexCards;
  const next=shown[shown.findIndex(x=>x.id===id)+delta];
  if(next)openCodexDetail(next.id);
}

import { test } from "node:test";
import assert from "node:assert/strict";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";
import { createPlatform } from "../server.mjs";

async function fixture(t) {
  const root = mkdtempSync(join(tmpdir(),"agent-lobby-"));
  const projects=join(root,"projects");
  cpSync(new URL("../projects",import.meta.url),projects,{recursive:true});
  const server=createPlatform({projects,database:join(root,"db")}).listen(0,"127.0.0.1");
  await once(server,"listening");
  t.after(async()=>{
    await new Promise(resolve=>server.close(resolve));
    rmSync(root,{recursive:true,force:true});
  });
  const url="http://127.0.0.1:"+server.address().port+"/api/projects";
  async function call(path="",body){
    const response=await fetch(url+path,body===undefined?{}:{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
    return [response.status,await response.json()];
  }
  const state=async id=>(await call("/"+id+"/state"))[1];
  function connect(id) {
    return async (current,path,args={})=>{
      const [status,data]=await call("/"+id+"/"+path,{token:current.token,...args});
      assert.equal(status,200,JSON.stringify(data));
      return data;
    };
  }
  return {call,state,connect,projects};
}
test("lobby lists three games, discovers a later game from configuration and isolates an invalid project",async t=>{
  const {call,projects}=await fixture(t);
  const catalog=(await call())[1];
  assert.deepEqual(catalog.map(x=>x.id).sort(),["cards","escape","garden"]);
  assert.equal(catalog.find(x=>x.id==="cards").lobby.kind,"回合策略");
  const p=JSON.parse(readFileSync(join(projects,"garden.json"),"utf8"));
  const next={...p,id:"tutorial",name:"航海教学",lobby:{...p.lobby,theme:"default",cover:"tutorial",order:40}};
  writeFileSync(join(projects,"tutorial.json"),JSON.stringify(next));
  writeFileSync(join(projects,"invalid.json"),JSON.stringify({...next,id:"invalid",lobby:{...next.lobby,cover:"../escape"}}));
  const updated=(await call())[1];
  assert.equal(updated.find(x=>x.id==="tutorial").lobby.cover,"tutorial");
  assert.ok(updated.find(x=>x.id==="invalid").error);
  assert.equal((await call("/tutorial/state"))[0],200);
});
test("card tactics allow two wins, early failure, and a reset with fresh hint context",async t=>{
  const {state,connect,call}=await fixture(t), step=connect("cards");
  let r=await state("cards");
  const play=(id)=>step(r,"player-action",{id});
  assert.equal((await call("/cards/player-action",{token:r.token,id:"ember-second-weak"}))[0],409);
  r=await play("end-ready");assert.equal(r.lobby.finish.status,"failed");
  r=await step(r,"reset");
  r=await play("guard-ready");r=await play("spark-guarded");r=await play("end-prepared");
  assert.equal(r.lobby.stage.stats.find(x=>x[0]==="守卫生命")[1],"5");
  r=await play("ember-second-weak");assert.equal(r.lobby.finish.status,"success");
  r=await step(r,"reset");
  r=await play("guard-ready");r=await play("end-guarded");r=await play("ember-second-full");
  assert.equal(r.lobby.finish.status,"failed");
  r=await step(r,"reset");
  r=await play("guard-ready");r=await play("end-guarded");r=await play("focus-second-full");
  r=await play("ember-focused");assert.equal(r.lobby.finish.status,"success");
  r=await step(r,"reset");
  assert.equal(r.state.phase,"ready");assert.equal(r.proposal,null);
});
test("per-game progress and disclosures are isolated, with developer fixtures excluded from player actions",async t=>{
  const {state,connect,call}=await fixture(t);
  const garden=connect("garden"),cards=connect("cards"),escape=connect("escape");
  let a=await state("garden"), b=await state("cards"), c=await state("escape");
  a=await garden(a,"player-action",{id:"collect"});
  a=await garden(a,"hint",{level:1});
  a=await garden(a,"review",{decision:"reveal"});
  assert.equal(a.proposal.hint.id,"valve");
  b=await cards(b,"hint",{level:1});
  assert.equal(b.proposal.hint,null);
  assert.equal((await call("/cards/review",{token:a.token,decision:"reveal"}))[0],409);
  b=await cards(b,"review",{decision:"reveal"});
  assert.equal(b.proposal.hint.id,"ready-1");
  assert.equal((await state("garden")).proposal.hint.id,"valve");
  c=await escape(c,"player-action",{id:"pick"});
  assert.equal((await call("/escape/player-action",{token:c.token,id:"fault"}))[0],409);
  assert.equal(c.actions.find(x=>x.id==="fault").developerOnly,true);
  c=await escape(c,"action",{id:"fault"});
  assert.equal(c.state.door,"closed");
});

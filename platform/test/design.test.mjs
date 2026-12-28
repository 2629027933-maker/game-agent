import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";
import { createPlatform } from "../server.mjs";
import { openPlaytests } from "../playtests.mjs";
import { openDesign } from "../design.mjs";

const room={statue:"room",door:"closed",plate:"unknown"};
const held={...room,statue:"carried"};
const slot={...held,statue:"slot"};
const open={...slot,door:"open"};
const event=(at,kind,state,detail)=>({at,kind,state,detail});
function fixture(db,i,options={}){
  const {completed=false,quit=false,truncated=false,buildId="A",ruleVersion="r1",automated=false}=options;
  const id="34000000-0000-4000-8000-"+String(i).padStart(12,"0");
  const events=[event(0,"start",room),event(300,"state",held),event(600,"state",slot),event(1000,"state",open)];
  if(completed)events.push(event(1500,"exit_crossed",open));
  events.push(event(2000,"end",open,quit?"quit":"level_exit"));
  return db.accept({id,map:"escape",build:"UE",startedAt:"2026-12-19T12:00:00Z",...(ruleVersion?{ruleVersion}:{}),
    buildId,batchId:"cohort-"+buildId,automated,truncated,events});
}
function memory(t){
  const db=openPlaytests(":memory:"); const design=openDesign(":memory:",db);
  t.after(()=>{design.close();db.close();});return {db,design};
}
const invalid={status:400};
test("feedback requires consent and a time in the original session, and can be reviewed or withdrawn",t=>{
  const {db,design}=memory(t);const r=fixture(db,1);
  const initial={sessionId:r.id,at:400,kind:"confused",note:"我以为压力板会一直开着",expected:"能看见开门信号"};
  assert.throws(()=>design.feedback(initial),invalid);
  assert.throws(()=>design.feedback({...initial,consent:true,at:2001}),invalid);
  assert.throws(()=>design.feedback({...initial,consent:true,kind:"invalid"}),invalid);
  const row=design.feedback({...initial,consent:true});
  assert.equal(row.topic,"mechanism");
  assert.equal(design.overview().receipts[0].stage,"carry");
  assert.equal(design.overview().receipts[0].eventAt,300);
  assert.equal(design.classify(row.id,{topic:"guidance",revision:1}).reviewed,true);
  assert.throws(()=>design.classify(row.id,{topic:"other",revision:1}),{status:409});
  design.remove(row.id);
  assert.equal(design.overview().receipts.length,0);
  assert.equal(db.get(r.id).id,r.id);
});
test("draft cites distinct sessions and evaluation separates known, unknown and exclusions",t=>{
  const {db,design}=memory(t);
  const base=fixture(db,1,{completed:true});
  fixture(db,2,{quit:true});fixture(db,3);fixture(db,4,{truncated:true});
  fixture(db,5,{completed:true,buildId:"B"});
  fixture(db,6,{buildId:"C",ruleVersion:"r2"});
  fixture(db,7,{buildId:"D",automated:true});
  const input={sessionId:base.id,at:800,kind:"blocked",note:"栅门回升把我拦住",consent:true};
  const source=design.feedback(input);design.feedback(input);
  const groups=design.overview().cohorts;
  const a=groups.find(x=>x.build==="A").key,b=groups.find(x=>x.build==="B").key;
  const suggestion=design.draft({scope:a,topic:"mechanism"});
  assert.ok(suggestion.reason.includes("1 场"));
  assert.equal(suggestion.metric,"exit");
  assert.equal(suggestion.evidence[0].at,800);
  assert.equal(suggestion.hypotheses.length,2);
  const plan={title:suggestion.title,proposal:suggestion.proposal,metric:suggestion.metric,
    topic:"mechanism",base:a,variant:b,evidence:[source.id],status:"testing"};
  for(const key of ["C","D"])assert.throws(()=>design.experiment({...plan,variant:groups.find(x=>x.build===key).key}),invalid);
  assert.throws(()=>design.experiment({...plan,status:"reviewed"}),invalid);
  const saved=design.experiment(plan);
  assert.throws(()=>design.remove(source.id),{status:409});
  const results=design.evaluate(saved.id);
  assert.deepEqual(results.groups.map(({total,advance,failed,unknown,excluded})=>[total,advance,failed,unknown,excluded]),[[4,1,1,1,1],[1,1,0,0,0]]);
  const reviewed=design.experiment({...saved,status:"reviewed",conclusion:"样本少，继续复核"});
  assert.throws(()=>design.removeExperiment({id:saved.id,revision:saved.revision}),{status:409});
  design.removeExperiment(reviewed);
  design.remove(source.id);
});
test("older records allow a draft without inventing a rule version",t=>{
  const {db,design}=memory(t);
  const r=fixture(db,1,{ruleVersion:null});
  const source=design.feedback({sessionId:r.id,at:500,kind:"enjoyed",consent:true});
  const saved=design.experiment({base:design.overview().cohorts[0].key,evidence:[source.id],topic:"delight",status:"draft",
    title:"保留正向体验",proposal:"保持已有反馈",metric:"exit"});
  assert.equal(saved.status,"draft");
});
test("demo HTTP routes run on loopback and preserve mutations across restart without reseeding",async t=>{
  const folder=mkdtempSync(join(tmpdir(),"gameagent-design-"));
  t.after(()=>rmSync(folder,{recursive:true,force:true}));
  async function openApp(){
    const app=createPlatform({database:folder,demo:true}).listen(0,"127.0.0.1");
    await once(app,"listening");
    const path="http://127.0.0.1:"+app.address().port+"/api/projects/escape/design";
    return { stop:()=>new Promise(resolve=>app.close(resolve)), async call(route="",body) {
      const response=await fetch(path+route,body?{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)}:{});
      assert.equal(response.status,200);
      return response.json();
    }};
  }
  let app=await openApp(), id, count;
  try{
    const view=await app.call();
    assert.equal(view.demo,true);
    assert.equal(view.cohorts.reduce((n,c)=>n+c.count,0),46);
    count=view.receipts.length;
    const sample=view.receipts.find(r=>r.topic==="mechanism");
    id=(await app.call("/feedback",{sessionId:sample.sessionId,at:sample.at,kind:"blocked",consent:true})).id;
    assert.ok((await app.call("/evaluate",{id:view.experiments[0].id})).groups[1].advance>0);
  }finally{await app.stop();}
  app=await openApp();
  try{
    const view=await app.call();
    assert.equal(view.receipts.length,count+1);
    assert.ok(view.receipts.some(r=>r.id===id));
  }finally{await app.stop();}
});

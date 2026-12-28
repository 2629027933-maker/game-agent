// Loopback-only integration rehearsal. Always uses a new SQLite directory outside live data.
import { createPlatform } from "../server.mjs";
import { once } from "node:events";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { setTimeout as wait } from "node:timers/promises";
import assert from "node:assert/strict";

const seconds = Number(process.argv[2] ?? 3600);
assert.ok(Number.isInteger(seconds) && seconds>=10 && seconds<=86400);
const database = mkdtempSync(join(tmpdir(),"agent-qa-"));
const app = createPlatform({database}).listen(0,"127.0.0.1");
await once(app,"listening");
const url = "http://127.0.0.1:"+app.address().port+"/api/projects/escape/";
const startedAt = new Date().toISOString(), t0 = performance.now();
const stats = {}, history = [], errors = [];
let sent = 0, retries = 0, maxBytes = 0;
const elapsed=()=>performance.now()-t0;
const room = {statue:"room",door:"closed",plate:"unknown"};
function simulate(j) {
  const fault=j%5===0;
  const keys = [{...room,statue:"carried"},{...room,statue:"slot"},{...room,statue:"slot",door:"open"}];
  const event = (at,kind,state,extra={})=>({at,activeMs:at,simMs:at,kind,state,...extra});
  const events = [event(0,"start",room), event(1000,"hint_shown",room,{detail:"look",level:1}),
    event(7000,"state",keys[0]), event(14000,"state",keys[1])];
  if (!fault) events.push(event(19000,"state",keys[2]),event(21000,"exit_crossed",keys[2]));
  const n = j%10===0?1200:24;
  events.push(event(n*1000,"end",fault?keys[1]:keys[2],{detail:"manual"}));
  return {schema:2,id:randomUUID(),startedAt:new Date().toISOString(),map:"main",build:"test",
    batchId:"soak",ruleVersion:"native-1",buildId:j%2?"A":"B",automated:true,truncated:false,events,
    samplesTruncated:false,samples:Array.from({length:n},(_,i)=>[i*1000,i*1000,i%20*20,40,80,15,0,1,40,40,0,2])};
}
const cohort=Array.from({length:300},(_,j)=>simulate(j));
async function call(name,route,body) {
  const raw=body && JSON.stringify(body);
  maxBytes=Math.max(maxBytes,Buffer.byteLength(raw??""));
  const start=performance.now();
  const response=await fetch(url+route,{signal:AbortSignal.timeout(15000),
    ...(raw?{method:"POST",headers:{"Content-Type":"application/json"},body:raw}:{})});
  const result=await response.json();
  assert.equal(response.status,200,JSON.stringify(result).slice(0,128));
  (stats[name]??=[]).push(performance.now()-start);
  return result;
}
function snapshot() {
  const metrics={};
  for (const [name,values] of Object.entries(stats)) {
    const sorted=[...values].sort((a,b)=>a-b);
    metrics[name]={requests:sorted.length,p95ms:+sorted[Math.ceil(sorted.length*.95)-1].toFixed(2),maxMs:+sorted.at(-1).toFixed(2)};
  }
  const state={startedAt,elapsedSec:+(elapsed()/1000).toFixed(1),sent,retries,maxBytes,metrics,errors,history};
  const json=JSON.stringify(state,null,2);
  if (process.argv[3]) writeFileSync(process.argv[3],json);
  return state;
}
async function burst(duration,retry) {
  const start=elapsed();
  await Promise.all(cohort.map(async (record,j)=>{
    await wait(Math.max(0,start+j*duration/300-elapsed()));
    const result=await call(retry?"retry":"submit","playtests",record);
    assert.equal(result.id,record.id);
    assert.equal(result.outcome,j%5?"completed":"unknown");
    retry?retries++:sent++;
  }));
}
async function audit() {
  const a=await call("comparison","playtests/comparison");
  assert.equal(a.total,300);
  assert.deepEqual(a.groups.map(g=>g.count),[150,150]);
  assert.equal(a.groups.reduce((n,g)=>g.completed+n,0),240);
  assert.equal(a.groups.reduce((n,g)=>g.flagged+n,0),60);
  history.push({at:Math.round(elapsed()/1000),rssMiB:Math.round(process.memoryUsage().rss/1048576),count:a.total});
  snapshot();
}
try {
  await burst(Math.min(10000,seconds*200),false);
  await audit();
  await burst(Math.min(60000,seconds*300),true);
  await audit();
  let n=0;
  while (elapsed()<seconds*1000) {
    const item=cohort[n%300];
    const [answer,row]=await Promise.all([call("hint","engine-hint",{state:room,level:1,revision:n+1}),
      call("read","playtests/"+item.id)]);
    assert.equal(answer.hint.id,"look");
    assert.equal(row.id,item.id);
    if(n%12===0) {
      await call("repeat","playtests",item);
      await audit();
    }
    n++;
    await wait(Math.min(5000,Math.max(0,seconds*1000-elapsed())));
  }
  await audit();
} catch(e) {
  errors.push(String(e)); process.exitCode=1;
} finally {
  await new Promise(resolve=>app.close(resolve));
  const result=snapshot();
  console.log({...result,history:result.history.length});
}

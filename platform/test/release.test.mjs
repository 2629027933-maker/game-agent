import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import { openPlaytests } from "../playtests.mjs";
import { createPlatform } from "../server.mjs";
import { loadProject } from "../projects.mjs";
import { compile } from "../policy.mjs";

const room = { statue: "room", door: "closed", plate: "unknown" };
const slot = { ...room, statue: "slot" };
const open = { ...slot, door: "open" };
const event = (at, kind, state, detail, level) => ({at, kind, state, detail, level});
function sample(events = [event(0,"start",slot), event(5000,"state",open), event(5100,"end",open,"manual")]) {
  return { id: randomUUID(), startedAt: "2026-12-17T12:00:00.000Z", map: "main",
    build: "UE5", truncated: false, automated: false, events };
}
function memory(t) {
  const db = openPlaytests(":memory:");
  t.after(() => db.close());
  return db;
}
async function engine(t, model) {
  const app = createPlatform({ model }).listen(0,"127.0.0.1");
  await once(app, "listening");
  t.after(() => new Promise(resolve => app.close(resolve)));
  return async (state, level = 1) => {
    const res = await fetch("http://127.0.0.1:" + app.address().port + "/api/projects/escape/engine-hint",
      {method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify({state,level,revision:1})});
    assert.equal(res.status,200);
    return res.json();
  };
}

test("49/50/51/300 sessions survive tied timestamps, slicing and mixed exclusions", t => {
  const db = memory(t);
  for (let i=1; i<=300; i++) {
    const r = sample();
    db.accept(r); db.classify(r.id,{buildLabel:i<=150?"A":"B"});
    if ([49,50,51,300].includes(i)) {
      assert.equal(new Set(db.list().map(x=>x.id)).size, i);
      assert.equal(db.comparison().groups.reduce((n,g)=>n+g.count,0),i);
    }
  }
  const excluded = {...sample(), truncated:true};
  db.accept(excluded); db.accept(excluded);
  const bot = {...sample(), automated:true};
  db.accept(bot); db.classify(bot.id,{buildLabel:"B"});
  const cut = {...sample(), truncated:true};
  db.accept(cut); db.classify(cut.id,{buildLabel:"A"});
  const c = db.comparison();
  assert.equal(c.total,303);
  assert.deepEqual(c.exclusions,{unlabeled:1,truncated:1});
  assert.deepEqual(c.groups.map(x=>x.count).sort((a,b)=>a-b),[1,150,150]);
  assert.equal(c.groups.flatMap(g=>g.ids).length+c.excluded,c.total);
});

test("door threshold, exploratory interaction and truncation boundaries", t => {
  const db = memory(t);
  for (const [state, edge] of [[slot,8000],[room,20000]]) {
    for (const delta of [-1,0]) {
      const r = sample([event(0,"start",state),event(edge+delta,"end",state,"manual")]);
      assert.equal(db.accept(r).findings.length,delta===0?1:0);
    }
  }
  for (const count of [2,3]) {
    const r = sample([event(0,"start",room),...Array.from({length:count},(_,i)=>event(i+1,"interact",room,"miss")),event(100,"end",room,"manual")]);
    assert.equal(db.accept(r).findings.length,count===3?1:0);
  }
  for (const n of [499,500,501]) {
    const r = sample([event(0,"start",slot), ...Array.from({length:n-2},(_,i)=>event(i+1,"state",slot)),event(9000,"end",slot,"manual")]);
    if (n===501) assert.throws(()=>db.accept(r),{status:400});
    else assert.equal(db.accept({...r,truncated:true}).findings.length,0);
  }
});

test("only explicit exit means completion, legacy end stays unknown", t => {
  const db = memory(t);
  assert.equal(db.accept(sample()).outcome,"unknown");
  for(const reason of ["quit","load","restart"]) {
    assert.equal(db.accept(sample([event(0,"start",open),event(1,"end",open,reason)])).outcome,reason);
  }
  assert.equal(db.accept(sample([event(0,"start",open),event(500,"exit_crossed",open),event(600,"end",open,"level_exit")])).outcome,"completed");
});

test("one progression resolves only the latest hint, repeats do not extend the window", t => {
  const db = memory(t);
  const shown = (at,id) => event(at,"hint_shown",room,id,1);
  const carry = {...room,statue:"carried"};
  const run = (id,at) => db.accept(sample([event(0,"start",room),shown(1,"look"),shown(500,id),
    event(at,"state",carry),event(at+1,"end",carry,"manual")])).hintReview.map(h=>h.result);
  assert.deepEqual(run("look",60001),["advanced"]);
  assert.deepEqual(run("look",60002),["expired"]);
  assert.deepEqual(run("other",60002),["unknown","advanced"]);
});

test("control matches build and source, verified retest requires separate evidence", t => {
  const db = memory(t);
  const id=db.accept(sample([event(0,"start",slot),event(8100,"end",slot,"quit")])).id;
  db.classify(id,{buildLabel:"A"});
  const other=db.accept(sample()).id;
  db.classify(other,{buildLabel:"B"});
  assert.equal(db.control(id),null);
  db.classify(other,{buildLabel:"A"});
  assert.equal(db.control(id).id,other);
  const save = retestId=>db.saveReproduction(id,{notes:"ok",status:"verified",revision:0,retestId});
  assert.throws(()=>save(id),{status:400});
  assert.throws(()=>save(null),{status:400});
  assert.equal(save(other).retestId,other);
  assert.throws(()=>save(other),{status:409});
});

test("offline table and engine agree on all 36 states and levels, including open door priority", async t => {
  const pack = compile(loadProject(fileURLToPath(new URL("../projects",import.meta.url)),"escape"));
  const call = await engine(t);
  assert.equal(pack.table.length,12);
  assert.ok(!pack.hints.plate);
  for(const row of pack.table) for(let level=1;level<=3;level++) {
    const answer=await call(row.state,level);
    const expected=row.state.door==="open"?"done":({room:["look","find-statue","take"],
      carried:["match","find-slot","insert"],slot:["fault","fault","fault"]})[row.state.statue][level-1];
    assert.equal(answer.hint.id,expected);
    assert.equal(row.levels[level-1],expected);
    assert.ok(answer.hint.level<=level);
  }
});

test("unresponsive model times out and saturated adapter falls back to rules", async t => {
  const call=await engine(t,()=>new Promise(()=>{}));
  const first=await Promise.all([call(room),call(room)]);
  assert.ok(first.every(x=>x.trace.reason==="timeout"));
  const fallback=await call(room);
  assert.equal(fallback.trace.reason,"busy");
  assert.equal(fallback.hint.id,"look");
});

test("only same-rule verified history is cited and new matching signal is not called fixed", t => {
  const db=memory(t);
  function record(ruleVersion, delay, automated=false) {
    return db.accept({...sample([event(0,"start",slot),event(delay,"state",open),event(delay+10,"end",open,"manual")]),
      ruleVersion, buildId:"release", batchId:"third", automated}).id;
  }
  const id=record("v1",8500), past=record("v1",8300), retest=record("v1",8200);
  assert.deepEqual(db.related(id),[]);
  db.saveReproduction(past,{notes:"see timeline",revision:0,status:"verified",retestId:retest});
  assert.equal(db.related(id)[0].result,"recurring");
  assert.deepEqual(db.related(record("v1",8500,true)),[]);
  assert.deepEqual(db.related(record("v2",8500)),[]);
  const success=record("v1",5000);
  db.saveReproduction(past,{notes:"retested",revision:1,status:"verified",retestId:success});
  assert.equal(db.related(id)[0].result,"advanced");
  assert.equal(db.comparison().groups.length,3);
  assert.throws(()=>db.classify(id,{buildLabel:"renamed"}),{status:409});
  assert.equal(db.control(id).id,success);
});

test("untrusted model cannot override open door, return unreviewed plate or suppress help", async t => {
  const queue=[{hintId:"take"},{hintId:"plate"},{hintId:null}];
  const call=await engine(t,async()=>queue.shift());
  assert.equal((await call({...room,door:"open"},3)).hint.id,"done");
  assert.equal((await call(room)).trace.reason,"invalid");
  assert.equal((await call(room)).hint.id,"look");
});


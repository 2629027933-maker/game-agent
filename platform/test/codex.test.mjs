import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { createPlatform } from "../server.mjs";

test("the card codex ships all fifteen distinct artworks and all three rules per card", async t => {
  const app=createPlatform().listen(0,"127.0.0.1");
  await once(app,"listening");
  t.after(()=>new Promise(resolve=>app.close(resolve)));
  const origin="http://127.0.0.1:"+app.address().port;
  const response=await fetch(origin+"/api/projects/cards/codex");
  assert.equal(response.status,200);
  const view=await response.json();
  assert.deepEqual(view,JSON.parse(readFileSync(new URL("../data/cards-codex.json",import.meta.url),"utf8")));
  assert.deepEqual(view.cards.map(x=>x.no),Array.from({length:15},(_,i)=>i+1));
  const unique=new Set(view.cards.map(x=>x.id));
  assert.equal(unique.size,15);
  for(const card of view.cards){
    assert.deepEqual(card.skills.map(x=>x.label),["技能1","技能2","被动"]);
    assert.ok(card.skills.every(x=>x.text.trim().length));
    const art=await fetch(origin+"/card-art/"+card.id+".png");
    assert.equal(art.status,200);
    assert.equal(art.headers.get("content-type"),"image/png");
    const signature=Buffer.from(await art.arrayBuffer()).subarray(0,8).toString("hex");
    assert.equal(signature,"89504e470d0a1a0a");
  }
  assert.match(view.cards[11].skills[2].text,/百分之50/);
  assert.equal((await fetch(origin+"/card-art/absent.png")).status,404);
});

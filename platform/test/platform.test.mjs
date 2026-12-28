import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempSync, cpSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createPlatform } from "../server.mjs";

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "game-platform-"));
  const projects = join(root, "projects");
  cpSync(new URL("../projects", import.meta.url), projects, { recursive: true });
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return { projects, database: join(root, "db") };
}

async function start(options) {
  const server = createPlatform(options).listen(0, "127.0.0.1");
  await once(server, "listening");
  const url = "http://127.0.0.1:" + server.address().port + "/api/projects";
  return {
    async call(path, input) {
      const response = await fetch(url + path, input && {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input),
      });
      return { status: response.status, data: await response.json() };
    },
    close: () => new Promise(resolve => server.close(resolve)),
  };
}

test("two game profiles share the service and preserve independent saves across restart", async t => {
  const options = fixture(t);
  let server = await start(options);
  try {
    const projects = await server.call("");
    assert.deepEqual(projects.data.map(project => project.id).sort(), ["cards", "escape", "garden"]);
    const room = await server.call("/escape/state");
    const garden = await server.call("/garden/state");
    const denied = await server.call("/garden/action", { token: room.data.token, id: "collect" });
    assert.equal(denied.status, 409);
    assert.equal((await server.call("/escape/action", { token: room.data.token, id: "pick" })).status, 200);
    assert.equal((await server.call("/garden/action", { token: garden.data.token, id: "collect" })).status, 200);
  } finally { await server.close(); }
  server = await start(options);
  try {
    const room = (await server.call("/escape/state")).data;
    const garden = (await server.call("/garden/state")).data;
    assert.equal(room.state.statue, "carried");
    assert.equal(garden.state.tank, "full");
    assert.deepEqual(room.activity, { action: 1 });
    assert.deepEqual(garden.activity, { action: 1 });
  } finally { await server.close(); }
});

test("configuration updates invalidate prior hints and keep compatible saves", async t => {
  const options = fixture(t);
  const server = await start(options);
  try {
    const initial = (await server.call("/escape/state")).data;
    const picked = (await server.call("/escape/action", { token: initial.token, id: "pick" })).data;
    const draft = (await server.call("/escape/hint", { token: picked.token, level: 3 })).data;
    assert.equal(draft.proposal.status, "pending");
    assert.equal(draft.proposal.hint, null);
    const path = join(options.projects, "escape.json");
    const project = JSON.parse(readFileSync(path, "utf8"));
    project.version++;
    project.hints.find(hint => hint.id === "insert").text = "新版提示：检查锁槽。";
    writeFileSync(path, JSON.stringify(project));
    assert.equal((await server.call("/escape/review", { token: draft.token, decision: "reveal" })).status, 409);
    const updated = (await server.call("/escape/state")).data;
    assert.equal(updated.state.statue, "carried");
    assert.equal(updated.proposal, null);
    const next = (await server.call("/escape/hint", { token: updated.token, level: 3 })).data;
    const reveal = (await server.call("/escape/review", { token: next.token, decision: "reveal" })).data;
    assert.equal(reveal.proposal.hint.text, "新版提示：检查锁槽。");
    assert.equal(reveal.activity.config, 1);
  } finally { await server.close(); }
});

test("a third game can be added live using only JSON; invalid projects remain isolated", async t => {
  const options = fixture(t);
  const server = await start(options);
  try {
    const example = JSON.parse(readFileSync(join(options.projects, "garden.json"), "utf8"));
    writeFileSync(join(options.projects, "new_game.json"), JSON.stringify({ ...example, id: "new_game", name: "新游戏" }));
    writeFileSync(join(options.projects, "broken.json"), "{}");
    const listed = (await server.call("")).data;
    assert.equal(listed.find(project => project.id === "new_game").name, "新游戏");
    assert.ok(listed.find(project => project.id === "broken").error);
    assert.equal((await server.call("/broken/state")).status, 422);
    assert.equal((await server.call("/new_game/state")).data.id, "new_game");
  } finally { await server.close(); }
});

test("engine requests are read-only, revision-bound and reject cross-project model output", async t => {
  const server = await start({ ...fixture(t), model: async () => ({ hintId: "take" }) });
  try {
    const result = await server.call("/garden/engine-hint", {
      revision: 19, level: 3, state: { tank: "full", valve: "closed", plant: "dry" },
    });
    assert.equal(result.data.revision, 19);
    assert.equal(result.data.mode, "fallback");
    assert.equal(result.data.hint.id, "open");
    assert.equal((await server.call("/garden/state")).data.state.tank, "empty");
  } finally { await server.close(); }
});


test("more detail advances the current puzzle one level at a time", async t => {
  const server = await start({ ...fixture(t), model: async () => ({ hintId: "look" }) });
  try {
    let view = (await server.call("/escape/state")).data;
    const post = async (action, fields) => {
      const result = await server.call("/escape/" + action, { token: view.token, ...fields });
      assert.equal(result.status, 200);
      view = result.data;
    };

    assert.equal((await server.call("/escape/hint", { token: view.token, more: true })).status, 409);
    await post("hint", { level: 1 });
    assert.equal(view.proposal.hint, null);
    await post("review", { decision: "reveal" });
    assert.equal(view.proposal.hint.id, "look");
    assert.equal(view.proposal.nextLevel, 2);
    await post("hint", { more: true, level: 3 });
    assert.equal(view.proposal.hint, null);
    await post("review", { decision: "reveal" });
    assert.equal(view.proposal.hint.id, "find-statue");
    assert.equal(view.proposal.mode, "fallback");
    await post("hint", { more: true });
    await post("review", { decision: "reveal" });
    assert.equal(view.proposal.hint.id, "take");
    assert.equal(view.proposal.nextLevel, null);
    await post("action", { id: "pick" });
    assert.equal(view.proposal, null);
    assert.equal(view.activity.action_after_hint, 1);
    assert.equal((await server.call("/escape/hint", { token: view.token, more: true })).status, 409);
    await post("hint", { level: 1 });
    await post("review", { decision: "reveal" });
    assert.equal(view.proposal.hint.id, "match");
    await post("action", { id: "fault" });
    await post("hint", { level: 1 });
    await post("review", { decision: "reveal" });
    assert.equal(view.state.door, "closed");
    assert.equal(view.proposal.hint.id, "fault");
    assert.equal(view.proposal.nextLevel, null);
  } finally { await server.close(); }
});

test("feedback is recorded once per revealed hint and stays with its project", async t => {
  const options = fixture(t);
  let server = await start(options);
  try {
    const initial = (await server.call("/garden/state")).data;
    const pending = (await server.call("/garden/hint", { token: initial.token, level: 1 })).data;
    assert.equal((await server.call("/garden/feedback", { token: pending.token, rating: "helpful" })).status, 409);
    const revealed = (await server.call("/garden/review", { token: pending.token, decision: "reveal" })).data;
    assert.equal(revealed.proposal.nextLevel, 2);
    assert.equal((await server.call("/garden/feedback", { token: revealed.token, rating: "other" })).status, 400);
    const responses = await Promise.all([
      server.call("/garden/feedback", { token: revealed.token, rating: "helpful" }),
      server.call("/garden/feedback", { token: revealed.token, rating: "helpful" }),
    ]);
    assert.deepEqual(responses.map(response => response.status).sort(), [200, 409]);
    const saved = responses.find(response => response.status === 200).data;
    assert.equal(saved.proposal.feedback, "helpful");
    assert.equal(saved.activity.helpful, 1);
    assert.deepEqual(saved.state, revealed.state);
    assert.equal((await server.call("/garden/feedback", { token: saved.token, rating: "unhelpful" })).status, 409);
  } finally { await server.close(); }
  server = await start(options);
  try {
    const garden = (await server.call("/garden/state")).data;
    const escape = (await server.call("/escape/state")).data;
    assert.equal(garden.proposal.feedback, "helpful");
    assert.equal(garden.activity.helpful, 1);
    assert.equal(escape.activity.helpful, undefined);
  } finally { await server.close(); }
});

test("escape playtest reports distinguish normal door movement from a sustained blockage", async t => {
  const options = fixture(t);
  const room = { statue: "room", door: "closed", plate: "unknown" };
  const carried = { ...room, statue: "carried" };
  const inSlot = { ...room, statue: "slot" };
  const open = { ...inSlot, door: "open" };
  const event = (at, kind, state, detail, level) => ({ at, kind, state, detail, level });
  const startEvents = [
    event(0, "start", room),
    event(100, "interact", room, "pickup"),
    event(110, "state", carried),
    event(250, "hint_requested", carried, undefined, 1),
    event(300, "hint_shown", carried, "match", 1),
    event(500, "interact", carried, "lock"),
    event(520, "state", inSlot),
  ];
  const normal = {
    id: "12345678-1234-1234-1234-123456789abc", startedAt: "2026-12-14T19:00:00.000Z",
    map: "main", build: "UE 5.6.1", automated: true, truncated: false,
    events: [...startEvents, event(4520, "state", open), event(4800, "end", open, "manual")],
  };
  const blocked = {
    ...normal, id: "12345678-1234-1234-1234-123456789abd",
    events: [...startEvents, event(9000, "end", inSlot, "manual")],
  };
  const truncated = {
    ...blocked, id: "12345678-1234-1234-1234-123456789abe", truncated: true,
  };
  let server = await start(options);
  try {
    const path = "/escape/playtests";
    const completed = await server.call(path, normal);
    assert.equal(completed.status, 200);
    assert.equal(completed.data.openedAt, 4520);
    assert.deepEqual(completed.data.findings, []);
    assert.equal(completed.data.stages[1].hintsShown, 1);
    assert.ok(completed.data.timeline.some(item => item.label.includes("出口门打开")));

    const stuck = await server.call(path, blocked);
    assert.equal(stuck.data.findings[0].kind, "door_delay");
    assert.equal(stuck.data.findings[0].duration, 8480);
    assert.equal(stuck.data.finalState.door, "closed");
    assert.equal(stuck.data.openedAt, null);
    assert.deepEqual((await server.call(path, truncated)).data.findings, []);
    assert.equal((await server.call(path, blocked)).status, 200);
    assert.equal((await server.call(path, { ...blocked, map: "other" })).status, 409);
    assert.equal((await server.call(path, { ...normal, events: [...normal.events].reverse() })).status, 400);
    assert.equal((await server.call("/garden/playtests", normal)).status, 404);
    assert.equal((await server.call("/escape/state")).data.state.statue, "room");
    const normalLabel = await server.call(path + "/" + normal.id + "/classification", { buildLabel: "demo-01" });
    assert.equal(normalLabel.data.buildLabel, "demo-01");
    await server.call(path + "/" + blocked.id + "/classification", { buildLabel: "demo-02" });
    await server.call(path + "/" + truncated.id + "/classification", { buildLabel: "demo-02" });
    const comparison = (await server.call(path + "/comparison")).data;
    assert.equal(comparison.excluded, 1);
    const group = comparison.groups.find(item => item.buildLabel === "demo-02");
    assert.equal(group.count, 1);
    assert.equal(group.opened, 0);
    assert.equal(group.flagged, 1);
    assert.equal(group.medianDoorTime, 8480);
    const reproduction = path + "/" + blocked.id + "/reproduction";
    const fresh = (await server.call(reproduction)).data;
    assert.equal(fresh.saved, null);
    assert.equal(fresh.timeline.at(-1).state.door, "closed");
    const saved = await server.call(reproduction, { notes: "检查门触发", status: "review", revision: 0 });
    assert.equal(saved.data.saved.revision, 1);
    assert.equal((await server.call(reproduction, { notes: "旧草稿", status: "draft", revision: 0 })).status, 409);
    assert.equal((await server.call(reproduction, { notes: "invalid", status: "invalid", revision: 1 })).status, 400);
  } finally { await server.close(); }
  server = await start(options);
  try {
    const sessions = (await server.call("/escape/playtests")).data;
    assert.equal(sessions.length, 3);
    const recovered = (await server.call("/escape/playtests/" + blocked.id)).data;
    assert.equal(recovered.findings[0].label, "等待出口门打开");
    assert.equal(recovered.automated, true);
    assert.equal(recovered.buildLabel, "demo-02");
    const persisted = (await server.call("/escape/playtests/" + blocked.id + "/reproduction")).data;
    assert.equal(persisted.saved.notes, "检查门触发");
  } finally { await server.close(); }
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { createPlatform } from '../server.mjs';
import { autoplay } from '../autoplay.mjs';
import { loadProject } from '../projects.mjs';
import { fileURLToPath } from 'node:url';

const folder = fileURLToPath(new URL('../projects', import.meta.url));
async function fixture(t, model) {
  const database = mkdtempSync(join(tmpdir(), 'game-agent-adaptive-'));
  let server;
  async function restart() {
    if (server) await new Promise(resolve => server.close(resolve));
    server = createPlatform({ database, model }).listen(0, '127.0.0.1');
    await once(server, 'listening');
  }
  await restart();
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    rmSync(database, { recursive: true, force: true });
  });
  async function call(path, body) {
    const res = await fetch('http://127.0.0.1:' + server.address().port + '/api/projects/' + path,
      body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    return { status: res.status, data: await res.json() };
  }
  async function step(current, action, body = {}) {
    const result = await call(current.id + '/' + action, { token: current.token, ...body });
    assert.equal(result.status, 200, JSON.stringify(result.data));
    return result.data;
  }
  return { call, step, restart };
}

test('adaptive decisions use intent, feedback and alternate hints without raising the spoiler level', async t => {
  const { call, step } = await fixture(t);
  let view = (await call('escape/state')).data;
  view = await step(view, 'hint', { level: 1, adaptive: true, text: '我找不到物件' });
  assert.equal(view.proposal.hint, null);
  view = await step(view, 'review', { decision: 'reveal' });
  assert.equal(view.proposal.hint.id, 'observe-object');
  assert.equal(view.proposal.trace.adaptive.reason, 'intent');
  assert.equal(view.proposal.hint.level, 1);
  view = await step(view, 'feedback', { rating: 'unhelpful' });
  view = await step(view, 'hint', { level: 1, adaptive: true });
  view = await step(view, 'review', { decision: 'reveal' });
  assert.equal(view.proposal.hint.id, 'look');
  assert.equal(view.proposal.trace.adaptive.reason, 'memory');
  view = await step(view, 'hint', { level: 1, adaptive: true, alternate: true });
  view = await step(view, 'review', { decision: 'reveal' });
  assert.equal(view.proposal.hint.id, 'observe-object');
  assert.equal(view.proposal.trace.adaptive.reason, 'alternate');
  view = await step(view, 'hint', { adaptive: true, more: true });
  view = await step(view, 'review', { decision: 'reveal' });
  assert.equal(view.proposal.hint.level, 2);
});

test('memory survives restart and reset, isolates games, and can be cleared without deleting activity', async t => {
  const { call, step, restart } = await fixture(t);
  let view = (await call('garden/state')).data;
  view = await step(view, 'hint', { adaptive: true, level: 1 });
  view = await step(view, 'review', { decision: 'reveal' });
  view = await step(view, 'feedback', { rating: 'helpful' });
  view = await step(view, 'player-action', { id: 'collect' });
  view = await step(view, 'player-action', { id: 'valve' });
  view = await step(view, 'player-action', { id: 'water' });
  assert.equal(view.memory.wins, 1);
  assert.equal(view.memory.stateChangesAfterHint, 1);
  view = await step(view, 'reset');
  await restart();
  view = (await call('garden/state')).data;
  assert.equal(view.memory.helpful, 1);
  assert.equal(view.memory.resets, 1);
  assert.equal(view.memory.preferredLevel, 1);
  assert.equal((await call('escape/state')).data.memory.requests, 0);
  view = await step(view, 'forget-memory');
  assert.equal(view.memory.requests, 0);
  assert.equal(view.memory.preferredLevel, null);
  assert.equal(view.activity.helpful, 1);
  assert.equal(view.state.tank, 'empty');
});

test('adaptive model cannot choose a disallowed hint and receives multiple eligible choices', async t => {
  let choices;
  const { call, step } = await fixture(t, async messages => {
    choices = JSON.parse(messages[1].content).candidates;
    return { hintId: 'take' };
  });
  let view = (await call('escape/state')).data;
  view = await step(view, 'hint', { adaptive: true, level: 1 });
  view = await step(view, 'review', { decision: 'reveal' });
  assert.equal(choices.length, 2);
  assert.equal(view.proposal.trace.reason, 'invalid');
  assert.equal(view.proposal.hint.id, 'look');
});

test('autoplay plans across every shipped game and does not mutate player data', async t => {
  const { call } = await fixture(t);
  for (const [id, best] of [['escape', 2], ['garden', 3], ['cards', 4]]) {
    const before = (await call(id + '/state')).data;
    const result = await call(id + '/autoplay', { persona: 'strategist', runs: 3, seed: 7 });
    assert.equal(result.status, 200);
    assert.equal(result.data.shortestSuccess, best);
    assert.equal(result.data.totals.success, 3);
    assert.ok(result.data.sessions.every(session => session.steps.length === best));
    assert.deepEqual((await call(id + '/state')).data, before);
  }
  assert.equal((await call('cards/autoplay', { runs: 21 })).status, 400);
});

test('explorer covers additional branches, seeded simulations reproduce, and step limit is explicit', () => {
  const cards = loadProject(folder, 'cards');
  const options = { persona: 'explorer', runs: 20, seed: 4 };
  const explorer = autoplay(cards, options);
  assert.deepEqual(explorer, autoplay(cards, options));
  assert.ok(explorer.totals.failed > 0);
  assert.ok(explorer.totals.success > 0);
  assert.ok(explorer.coverage.transitions > autoplay(cards, { ...options, persona: 'strategist' }).coverage.transitions);
  assert.equal(autoplay(cards, { runs: 1, maxSteps: 1 }).totals.stepLimit, 1);
  assert.ok(explorer.sessions.every(session => session.steps.every(step => !cards.actions.find(action => action.id === step.action).developerOnly)));
});

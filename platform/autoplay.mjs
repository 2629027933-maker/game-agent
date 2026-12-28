import { matches, normalize } from './projects.mjs';
import { candidates } from './policy.mjs';

export const personas = ['strategist', 'novice', 'explorer'];
const key = state => JSON.stringify(state);
const finish = (project, state) => project.lobby?.finish.find(item => matches(state, item.when))?.status;

function graph(project) {
  const initial = normalize(project);
  const nodes = new Map([[key(initial), { state: initial, edges: [], outcome: finish(project, initial) }]]);
  const queue = [...nodes.keys()];
  let complete = true, edgeCount = 0;
  for (const id of queue) {
    const node = nodes.get(id);
    if (node.outcome) continue;
    for (const action of project.actions.filter(item => !item.developerOnly && matches(node.state, item.when))) {
      const next = { ...node.state, ...action.set };
      const target = key(next);
      if (edgeCount >= 32768 || (!nodes.has(target) && nodes.size >= 4096)) { complete = false; continue; }
      if (!nodes.has(target)) {
        nodes.set(target, { state: next, edges: [], outcome: finish(project, next) });
        queue.push(target);
      }
      node.edges.push({ action: action.id, target });
      edgeCount++;
    }
  }
  // Reverse breadth-first search computes shortest successful path for each state.
  const parents = new Map();
  const distance = new Map();
  const goals = [];
  for (const [id, node] of nodes) {
    if (node.outcome === 'success') { distance.set(id, 0); goals.push(id); }
    for (const edge of node.edges) {
      if (!parents.has(edge.target)) parents.set(edge.target, []);
      parents.get(edge.target).push(id);
    }
  }
  for (const goal of goals) {
    for (const parent of parents.get(goal) ?? []) {
      if (!distance.has(parent)) { distance.set(parent, distance.get(goal) + 1); goals.push(parent); }
    }
  }
  return { nodes, initial: key(initial), complete, edgeCount, distance };
}

export function autoplay(project, { persona = 'strategist', runs = 6, seed = 42, maxSteps = 30 } = {}) {
  if (!personas.includes(persona) || !Number.isInteger(runs) || runs < 1 || runs > 20 ||
      !Number.isInteger(seed) || seed < 0 || seed > 4294967295 || !Number.isInteger(maxSteps) || maxSteps < 1 || maxSteps > 60) {
    throw Object.assign(new Error('检查试玩策略、次数、种子和步数（1–20 场，1–60 步）'), { status: 400 });
  }
  let rng = seed;
  const random = () => { rng = (Math.imul(rng, 1664525) + 1013904223) >>> 0; return rng / 4294967296; };
  const { nodes, initial, complete, edgeCount, distance } = graph(project);
  const visited = new Set(), edgesTaken = new Map(), sessions = [];
  const totals = { success: 0, failed: 0, deadEnd: 0, stepLimit: 0, incomplete: 0 };
  const choose = edges => edges[Math.floor(random() * edges.length)];
  const edgeKey = (id, edge) => JSON.stringify([id, edge.action]);
  for (let run = 0; run < runs; run++) {
    let id = initial, outcome;
    const steps = [];
    visited.add(id);
    for (let step = 0; step < maxSteps; step++) {
      const node = nodes.get(id);
      if (node.outcome) { outcome = node.outcome; break; }
      if (!node.edges.length) { outcome = complete ? 'deadEnd' : 'incomplete'; break; }
      let pool = node.edges;
      if (persona === 'strategist') {
        const shortest = distance.get(id);
        if (shortest !== undefined) pool = pool.filter(edge => distance.get(edge.target) === shortest - 1);
      } else if (persona === 'explorer') {
        const minimum = Math.min(...pool.map(edge => edgesTaken.get(edgeKey(id, edge)) ?? 0));
        pool = pool.filter(edge => (edgesTaken.get(edgeKey(id, edge)) ?? 0) === minimum);
      }
      const edge = choose(pool), ek = edgeKey(id, edge);
      edgesTaken.set(ek, (edgesTaken.get(ek) ?? 0) + 1);
      steps.push({ before: node.state, action: edge.action, after: nodes.get(edge.target).state });
      id = edge.target;
      visited.add(id);
    }
    outcome ??= nodes.get(id).outcome ?? 'stepLimit';
    totals[outcome]++;
    sessions.push({ run: run + 1, outcome, steps, finalState: nodes.get(id).state });
  }
  const missingHints = [...visited].filter(id => !nodes.get(id).outcome &&
    !candidates(project, nodes.get(id).state, 1, '', undefined, true).length).map(id => nodes.get(id).state);
  return { project: project.id, projectVersion: project.version, persona, seed, maxSteps, runs, totals,
    coverage: { states: visited.size, knownStates: nodes.size, transitions: edgesTaken.size, knownTransitions: edgeCount, complete },
    shortestSuccess: distance.get(initial) ?? null, missingHints, sessions };
}

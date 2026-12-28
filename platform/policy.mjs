import { matches } from "./projects.mjs";

export function candidates(project, state, level, text = "", previous, adaptive = false) {
  const hints = project.hints.filter(h => h.enabled !== false && (adaptive || !h.adaptiveOnly) && matches(state, h.when) &&
    (previous ? h.level === level && h.topic === previous.topic : h.level <= level));
  const relevant = hints.filter(h => h.topic && text.toLowerCase().includes(h.topic.toLowerCase()));
  const preferred = relevant.length ? relevant : hints.filter(h => !h.topic);
  const pool = preferred.length ? preferred : hints;
  const highest = Math.max(...pool.map(h => h.level));
  return pool.filter(h => h.level === highest);
}

// Enumerate finite state tables only. A large project must explicitly partition its state first.
export function compile(project) {
  let states = [{}];
  for (const [field, spec] of Object.entries(project.fields)) {
    const values = Object.keys(spec.values);
    if (states.length * values.length > 4096) throw Error("状态组合超过 4096，请拆分关卡");
    states = states.flatMap(state => values.map(v => ({ ...state, [field]: v })));
  }
  const table = states.map(state => ({
    state, levels: [1,2,3].map(level => candidates(project, state, level)[0]?.id ?? null),
  }));
  const hints = Object.fromEntries(project.hints.filter(h => h.enabled !== false && !h.adaptiveOnly)
    .map(({id, level, text, refs}) => [id, { level, text, refs }]));
  return { schema: 1, project: project.id, version: project.version, digest: project.tag, hints, table };
}

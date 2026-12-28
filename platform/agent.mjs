import { candidates } from './policy.mjs';

export function newMemory() {
  return { requests: 0, reveals: 0, dismissals: 0, helpful: 0, unhelpful: 0, actions: 0, resets: 0,
    wins: 0, losses: 0, stateChangesAfterHint: 0, hints: {}, levels: [0, 0, 0] };
}

// Retain aggregate history across config versions, but discard hint-specific judgments
// whose wording or meaning may have changed.
export function readMemory(stored, tag) {
  const saved = stored?.memory;
  if (!saved) return { ...newMemory(), tag };
  return { ...saved, tag, hints: saved.tag === tag ? saved.hints : {} };
}

export function memoryEvent(memory, kind, hint) {
  memory[kind]++;
  if (!hint) return;
  const record = memory.hints[hint.id] ??= { reveals: 0, helpful: 0, unhelpful: 0, stateChangesAfterHint: 0 };
  if (Object.hasOwn(record, kind)) record[kind]++;
  if (kind === 'reveals') memory.levels[hint.level - 1]++;
}

export function memorySummary(memory) {
  const { hints, tag, ...summary } = memory;
  const preferredLevel = memory.levels.some(Boolean) ? memory.levels.indexOf(Math.max(...memory.levels)) + 1 : null;
  return { ...summary, preferredLevel, frequentlyRequested: Object.entries(hints)
    .filter(([, value]) => value.reveals > 0).sort((a, b) => b[1].reveals - a[1].reveals).slice(0, 3)
    .map(([id, value]) => ({ id, ...value })) };
}

export function adaptiveCandidates(project, state, level, text, previous, memory, avoid) {
  const eligible = candidates(project, state, level, text, previous, true);
  const alternatives = avoid ? eligible.filter(hint => hint.id !== avoid) : [];
  const pool = alternatives.length ? alternatives : eligible;
  const query = text.toLowerCase();
  const keywordHits = hint => (hint.keywords ?? []).filter(word => query.includes(word.toLowerCase())).length;
  const feedback = hint => memory.hints[hint.id] ?? {};
  const score = hint => {
    const history = feedback(hint);
    return keywordHits(hint) * 10 + Math.min(history.helpful ?? 0, 3) * 2 -
      Math.min(history.unhelpful ?? 0, 3) * 4 - Math.min(history.reveals ?? 0, 3) * 0.25;
  };
  const ranked = [...pool].sort((a, b) => score(b) - score(a));
  const best = ranked[0];
  const reason = !best ? 'empty' : alternatives.length ? 'alternate' : keywordHits(best) ? 'intent' :
    ranked.length > 1 && ranked.some(hint => (feedback(hint).reveals ?? 0) > 0) ? 'memory' : 'state';
  // Keep known unhelpful candidates away from the model when a stronger choice
  // is available. Equal-ranked choices remain available for optional LLM selection.
  const shortlist = best ? ranked.filter(hint => score(hint) === score(best)) : [];
  return { shortlist, candidates: eligible.map(hint => hint.id), reason };
}

// Plays the frozen feed on up to a round: the upper player of every open match wins without losing a set.
// `last` then changes single matches, as { round, slot, ...values }.
export function playedUntil(feed, round, last = []) {
  const copy = structuredClone(feed);
  const wins = [3, 3, 4, 4, 5, 6, 7];
  copy.rounds.forEach((matches, index) => {
    if (index > 0) matches.forEach((match, slot) => {
      match.a ??= copy.rounds[index - 1][slot * 2].winner ?? null;
      match.b ??= copy.rounds[index - 1][slot * 2 + 1].winner ?? null;
    });
    if (index >= round) return;
    for (const match of matches) {
      if (match.status !== 'finished') Object.assign(match, { status: 'finished', sa: wins[index], sb: 0, winner: match.a });
    }
  });
  for (const { round: number, slot, ...values } of last) Object.assign(copy.rounds[number - 1][slot], values);
  return copy;
}

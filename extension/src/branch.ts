interface Identity {
  key: string;
  question: string;
}

// Absent nodes alone are normal in a windowed chat. A replacement requires
// a new key between known neighbours, or an edited prompt at the real tail.
// Return a half-open interval in the old index, never compare titles alone.
export function replacedBranch(
  prior: Identity[],
  visible: Identity[],
  head: boolean,
  tail: boolean,
) {
  if (!prior.length || !visible.length) return;
  const positions = new Map(prior.map((row, i) => [row.key, i]));
  if (positions.size !== prior.length || positions.has("")) return;
  const seen = new Set<string>();
  let left = head ? 0 : undefined;
  let added = false;
  let cut: { from: number; to: number } | undefined;
  for (const row of visible) {
    if (!row.key || seen.has(row.key)) return;
    seen.add(row.key);
    const index = positions.get(row.key);
    if (index === undefined) {
      added = true;
      continue;
    }
    // Reordered anchors are not reliable evidence of a new branch.
    if (left !== undefined && index < left) return;
    if (added && left !== undefined && index > left) cut = { from: left, to: index };
    added = false;
    left = index + 1;
  }
  if (cut) return cut;
  if (!tail || left === undefined || left >= prior.length) return;
  const last = visible.at(-1);
  if (added || (last && prior[left - 1]?.question !== last.question))
    return { from: left, to: prior.length };
}

/** Competition ranking (1, 2, 2, 4) of entries already sorted by value, highest first. */
export function rank<T extends { value: number }>(
  sorted: T[],
): (T & { rank: number })[] {
  let current = 0;
  return sorted.map((entry, i) => {
    if (i === 0 || entry.value !== sorted[i - 1].value) current = i + 1;
    return { ...entry, rank: current };
  });
}

/**
 * Which budget line a refill's expense belongs on.
 *
 * A gas cylinder belongs on a "Gas cylinder" (or "Gas") line when there is
 * one; failing that, on Living's "Other"; and when no line fits by name the
 * form offers to make one called after the item, in the home-running
 * category. Lines are ranked so the likely ones come first instead of the
 * user scanning thirty pills.
 */

interface LineLike {
  id: string;
  name: string;
  categoryId: string;
}

interface CategoryLike {
  id: string;
  name: string;
}

const words = (text: string) =>
  text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 3);

const HOME = /living|home|household|house/i;

export function rankLinesFor<L extends LineLike, C extends CategoryLike>(
  itemName: string,
  lines: readonly L[],
  categories: readonly C[],
): { best: L | null; exact: boolean; all: L[]; homeCategory: C | null } {
  const tokens = words(itemName);
  const name = itemName.trim().toLowerCase();
  const homeCategory = categories.find((c) => HOME.test(c.name)) ?? null;

  const score = (line: L) => {
    const lineName = line.name.trim().toLowerCase();
    if (name && lineName === name) return 100;
    const hits = words(line.name).filter((w) => tokens.includes(w)).length;
    if (hits > 0) return 10 * hits + (hits === tokens.length ? 5 : 0);
    if (/^other\b/i.test(line.name) && line.categoryId === homeCategory?.id) return 2;
    if (/^other\b/i.test(line.name)) return 1;
    return 0;
  };

  const scored = lines.map((line) => ({ line, s: score(line) }));
  const all = [...scored].sort((a, b) => b.s - a.s || a.line.name.localeCompare(b.line.name)).map((x) => x.line);
  const top = scored.reduce<{ line: L; s: number } | null>((best, x) => (x.s > (best?.s ?? 0) ? x : best), null);

  return {
    best: top?.line ?? null,
    // A line named for the item already exists — no need to offer a new one.
    exact: Boolean(top && top.s >= 15),
    all,
    homeCategory:
      homeCategory ??
      (top ? categories.find((c) => c.id === top.line.categoryId) : undefined) ??
      categories[0] ??
      null,
  };
}

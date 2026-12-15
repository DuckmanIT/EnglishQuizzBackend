const MAX_VARIANTS = 32;

/** A filter for rows where one of the fields contains the text, taken literally and in any case. */
export function textSearch<Field extends string>(
  text: string,
  fields: Field[],
) {
  const filters = caseVariants(text.normalize('NFC')).map((variant) => ({
    // Prisma passes the text to ILIKE as is, so % and _ would act as wildcards.
    contains: variant.replace(/[\\%_]/g, '\\$&'),
    mode: 'insensitive' as const,
  }));
  return {
    OR: fields.flatMap((field) =>
      filters.map(
        (filter) =>
          ({ [field]: filter }) as Partial<Record<Field, typeof filter>>,
      ),
    ),
  };
}

/**
 * ILIKE ignores the case of "ế" or "Đ" only if the database's locale knows them; with locale "C" it
 * handles A–Z alone. So every word is also tried in lower case, upper case and capitalized.
 */
export function caseVariants(text: string): string[] {
  const words = text.split(/(\s+)/).map(casings);
  const count = words.reduce((product, word) => product * word.length, 1);
  if (count > MAX_VARIANTS) {
    // Too many combinations: assume the text has one style throughout.
    return distinct([
      text,
      text.toLowerCase(),
      text.toUpperCase(),
      words.map((word) => capitalize(word[0])).join(''),
    ]);
  }
  return words.reduce<string[]>(
    (starts, word) =>
      starts.flatMap((start) => word.map((casing) => start + casing)),
    [''],
  );
}

const capitalize = (word: string) => {
  const [first = '', ...rest] = word;
  return first.toUpperCase() + rest.join('').toLowerCase();
};

const casings = (word: string) =>
  distinct([word.toLowerCase(), capitalize(word), word.toUpperCase(), word]);

/** Drops variants that differ only in A–Z, which ILIKE treats as equal everywhere. */
function distinct(variants: string[]): string[] {
  const byKey = new Map<string, string>();
  for (const variant of variants) {
    const key = variant.replace(/[A-Z]/g, (char) => char.toLowerCase());
    if (!byKey.has(key)) byKey.set(key, variant);
  }
  return [...byKey.values()];
}

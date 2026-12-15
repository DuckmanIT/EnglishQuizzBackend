/** A case-insensitive "contains" filter that takes the text literally. */
export function containsText(text: string) {
  return {
    // Prisma passes the text to ILIKE as is, so % and _ would act as wildcards.
    contains: text.normalize('NFC').replace(/[\\%_]/g, '\\$&'),
    mode: 'insensitive' as const,
  };
}

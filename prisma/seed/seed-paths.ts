import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { FIELD_MAX_LENGTH as MAX } from '../../src/cards/card-import.js';
import type { PrismaClient } from '../../src/generated/prisma/client.js';
import { PATH_GROUP_IDS } from '../../src/paths/path-groups.js';

const PATHS_DIR = join(import.meta.dirname, 'paths');

const text = (max: number) => z.string().trim().min(1).max(max);
const key = z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'must be kebab-case');

const cardSchema = z.strictObject({
  // Identity of the card within its deck; defaults to the term. Set it to the old term when
  // correcting a term, so the card is updated instead of replaced.
  key: text(MAX.term).optional(),
  term: text(MAX.term),
  partOfSpeech: text(MAX.partOfSpeech),
  phonetic: text(MAX.phonetic).regex(/^\/.+\/$/, 'must be between slashes'),
  definition: text(MAX.definition),
  // Optional: a Vietnamese sentence with the term in it, shown on the front of the card.
  context: text(MAX.context).optional(),
  example: text(MAX.example),
  exampleTrans: text(MAX.exampleTrans),
});

const pathSchema = z.strictObject({
  slug: key,
  group: z.enum(PATH_GROUP_IDS),
  title: text(100),
  description: text(500).nullable(),
  language: z.string().regex(/^[a-z]{2,3}$/),
  level: text(20).nullable(),
  difficulty: z.number().int().min(1).max(5),
  position: z.number().int().min(0),
  decks: z
    .array(
      z.strictObject({
        key,
        title: text(100),
        description: text(500).nullable(),
        cards: z.array(cardSchema).min(1).refine(uniqueKeys, 'duplicate cards'),
      }),
    )
    .min(1)
    .refine(
      (decks) => new Set(decks.map((deck) => deck.key)).size === decks.length,
      'duplicate deck keys',
    ),
});

export type SeedPath = z.infer<typeof pathSchema>;
type SeedCard = z.infer<typeof cardSchema>;

/** Reads and validates every file in prisma/seed/paths, one learning path per file. */
export function readSeedPaths(dir = PATHS_DIR): SeedPath[] {
  const files = readdirSync(dir).filter((file) => file.endsWith('.json'));
  const paths = files.sort().map((file) => {
    const raw: unknown = JSON.parse(readFileSync(join(dir, file), 'utf8'));
    return parseSeedPath(raw, file);
  });
  if (new Set(paths.map(({ slug }) => slug)).size !== paths.length) {
    throw new Error('Two seed files have the same slug');
  }
  return paths;
}

export function parseSeedPath(raw: unknown, file: string): SeedPath {
  const result = pathSchema.safeParse(raw);
  if (!result.success) {
    throw new Error(`Invalid ${file}:\n${z.prettifyError(result.error)}`);
  }
  return result.data;
}

export interface SeedReport {
  slug: string;
  created: number;
  updated: number;
  deleted: number;
  /** Cards no longer in the file but kept because someone has studied them. */
  kept: number;
}

/**
 * Creates or updates one learning path to match its file. Ids are derived from the slug and keys, so
 * running it again updates the same rows and the users' progress on them survives.
 */
export async function seedPath(
  prisma: PrismaClient,
  seed: SeedPath,
): Promise<SeedReport> {
  const report = {
    slug: seed.slug,
    created: 0,
    updated: 0,
    deleted: 0,
    kept: 0,
  };
  await prisma.$transaction(
    async (tx) => {
      const pathData = {
        title: seed.title,
        description: seed.description,
        language: seed.language,
        level: seed.level,
        groupId: seed.group,
        difficulty: seed.difficulty,
        position: seed.position,
      };
      const path = await tx.learningPath.upsert({
        where: { slug: seed.slug },
        create: { id: seedId(seed.slug), slug: seed.slug, ...pathData },
        update: pathData,
      });

      for (const [position, deck] of seed.decks.entries()) {
        const deckId = seedId(seed.slug, deck.key);
        const deckData = {
          title: deck.title,
          description: deck.description,
          frontLang: seed.language,
          backLang: 'vi',
          source: 'SYSTEM' as const,
          visibility: 'PUBLIC' as const,
        };
        await tx.deck.upsert({
          where: { id: deckId },
          create: { id: deckId, ...deckData },
          update: deckData,
        });

        const existing = new Map(
          (
            await tx.card.findMany({
              where: { deckId },
              include: {
                _count: { select: { progress: true, reviewLogs: true } },
              },
              orderBy: { position: 'asc' },
            })
          ).map((card) => [card.id, card]),
        );
        const wanted = deck.cards.map((card, index) => ({
          id: seedId(seed.slug, deck.key, cardKey(card)),
          term: card.term,
          definition: card.definition,
          phonetic: card.phonetic,
          partOfSpeech: card.partOfSpeech,
          context: card.context ?? null,
          example: card.example,
          exampleTrans: card.exampleTrans,
          position: index,
        }));

        const missing = wanted.filter(({ id }) => !existing.has(id));
        await tx.card.createMany({
          data: missing.map((card) => ({ ...card, deckId })),
        });
        report.created += missing.length;

        for (const { id, ...data } of wanted) {
          const card = existing.get(id);
          if (!card) continue;
          existing.delete(id);
          const changed = Object.entries(data).some(
            ([field, value]) => card[field as keyof typeof data] !== value,
          );
          if (!changed) continue;
          await tx.card.update({ where: { id }, data });
          report.updated += 1;
        }

        // Whatever is left is no longer in the file: deleting a studied card would erase progress.
        const leftovers = [...existing.values()];
        const studied = leftovers.filter(
          ({ _count }) => _count.progress + _count.reviewLogs > 0,
        );
        const unused = leftovers.filter((card) => !studied.includes(card));
        await tx.card.deleteMany({
          where: { id: { in: unused.map(({ id }) => id) } },
        });
        for (const [index, { id }] of studied.entries()) {
          await tx.card.update({
            where: { id },
            data: { position: wanted.length + index },
          });
        }
        report.deleted += unused.length;
        report.kept += studied.length;

        await tx.deck.update({
          where: { id: deckId },
          data: { cardCount: wanted.length + studied.length },
        });
        await tx.pathItem.upsert({
          where: { pathId_deckId: { pathId: path.id, deckId } },
          create: { pathId: path.id, deckId, position },
          update: { position },
        });
      }

      // Decks dropped from the file leave the path but are not deleted, for the same reason.
      await tx.pathItem.deleteMany({
        where: {
          pathId: path.id,
          deckId: {
            notIn: seed.decks.map((deck) => seedId(seed.slug, deck.key)),
          },
        },
      });
    },
    { maxWait: 10_000, timeout: 120_000 },
  );
  return report;
}

/** A stable UUID (v5 layout) for a path, deck or card, derived from its keys. */
export function seedId(...keys: string[]): string {
  const hash = createHash('sha1')
    .update(`englishquizz-seed:${JSON.stringify(keys)}`)
    .digest();
  hash[6] = (hash[6] & 0x0f) | 0x50;
  hash[8] = (hash[8] & 0x3f) | 0x80;
  const hex = hash.toString('hex');
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20, 32),
  ].join('-');
}

function cardKey(card: SeedCard): string {
  return (card.key ?? card.term).toLowerCase();
}

function uniqueKeys(cards: SeedCard[]): boolean {
  return new Set(cards.map(cardKey)).size === cards.length;
}

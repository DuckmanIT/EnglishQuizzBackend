// npm run db:seed — see "Lộ trình học" in README.md.
import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../src/generated/prisma/client.js';
import { readSeedPaths, seedPath } from './seed-paths.js';

const LOCAL_HOSTS = ['localhost', '127.0.0.1', '[::1]'];

async function main(): Promise<void> {
  const connectionString = process.env.DIRECT_URL || process.env.DATABASE_URL;
  if (!connectionString) throw new Error('Set DIRECT_URL or DATABASE_URL');

  const { hostname, pathname } = new URL(connectionString);
  console.log(`Seeding learning paths into ${hostname}${pathname}`);
  if (
    !LOCAL_HOSTS.includes(hostname) &&
    !process.argv.includes('--allow-remote')
  ) {
    throw new Error(
      'This is not a local database. Add --allow-remote if you really mean it.',
    );
  }

  const paths = readSeedPaths(); // validates every file before anything is written
  const prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString }),
  });
  try {
    for (const path of paths) {
      const { slug, created, updated, deleted, kept } = await seedPath(
        prisma,
        path,
      );
      console.log(
        `${slug}: ${created} cards created, ${updated} updated, ${deleted} deleted, ${kept} kept although no longer in the file`,
      );
    }
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});

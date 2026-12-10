import type { SeedClient } from './client.js';

/** Fixed IDs make the seed idempotent: running it again changes nothing. */
const NOTES = [
  {
    id: '019b0a00-0000-7000-8000-000000000001',
    title: 'Welcome',
    body: 'This note comes from prisma/seed/notes.ts. Replace the notes module with your own domain.',
  },
  {
    id: '019b0a00-0000-7000-8000-000000000002',
    title: 'Cursor pagination',
    body: 'GET /v1/notes?limit=1 returns nextCursor; pass it as ?cursor= to read the next page.',
  },
];

export async function seedNotes(prisma: SeedClient): Promise<string> {
  for (const note of NOTES) {
    await prisma.note.upsert({
      where: { id: note.id },
      create: note,
      update: {},
    });
  }
  return `notes: ${NOTES.length} example notes`;
}

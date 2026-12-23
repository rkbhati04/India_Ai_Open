import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { vector } from '@electric-sql/pglite-pgvector';
import { rankPreferences } from '../../src/services/preferences.ts';

test('offline MiniLM and pgvector rank related preferences without literal matches', async t => {
  process.chdir(fileURLToPath(new URL('../../', import.meta.url)));
  process.env.GENIE_SEMANTIC_MEMORY = 'true';
  process.env.GENIE_SEMANTIC_STRICT = 'true';
  const db = new PGlite({ extensions: { vector } });
  t.after(() => db.close());
  await db.exec('create extension if not exists vector');
  for (const store of [undefined, db]) {
    const likes = ['I like paneer tikka','I like masala dosa','I love desserts'];
    assert.deepEqual(await rankPreferences('cake and ice cream', likes, store), ['desserts']);
    assert.deepEqual(await rankPreferences('something with cottage cheese', likes, store), []);
  }
});

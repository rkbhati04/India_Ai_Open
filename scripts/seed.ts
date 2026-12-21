import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createPool } from '../src/db/pool.js';
import type { Dish, Restaurant } from '../src/domain/types.js';

const DATASET_DIR = resolve(process.cwd(), 'dataset', 'twiggy_genie_v1');
const SCHEMA_PATH = resolve(process.cwd(), 'db', 'schema.sql');

async function main() {
  const pool = createPool();
  try {
    const schemaSql = readFileSync(SCHEMA_PATH, 'utf8');
    await pool.query(schemaSql);
    console.log('Applied db/schema.sql');

    const restaurants = JSON.parse(
      readFileSync(resolve(DATASET_DIR, 'restaurants.json'), 'utf8'),
    ) as Restaurant[];

    const dishes = JSON.parse(
      readFileSync(resolve(DATASET_DIR, 'dishes.json'), 'utf8'),
    ) as Dish[];

    const client = await pool.connect();
    try {
      await client.query('BEGIN');

      await client.query(
        `insert into restaurants (id, data)
         select r.id, r.data
         from jsonb_to_recordset($1::jsonb) as r(id text, data jsonb)
         on conflict (id) do update set data = excluded.data`,
        [JSON.stringify(restaurants.map((r) => ({ id: r.id, data: r })))],
      );

      const CHUNK = 1000;
      for (let i = 0; i < dishes.length; i += CHUNK) {
        const slice = dishes.slice(i, i + CHUNK);
        await client.query(
          `insert into dishes (id, restaurant_id, data)
           select d.id, d.restaurant_id, d.data
           from jsonb_to_recordset($1::jsonb) as d(id text, restaurant_id text, data jsonb)
           on conflict (id) do update set restaurant_id = excluded.restaurant_id, data = excluded.data`,
          [
            JSON.stringify(
              slice.map((d) => ({
                id: d.id,
                restaurant_id: d.restaurant_id,
                data: d,
              })),
            ),
          ],
        );
      }

      await client.query('COMMIT');
      console.log(`Seeded ${restaurants.length} restaurants and ${dishes.length} dishes.`);
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error('Seed failed:', err);
  process.exit(1);
});

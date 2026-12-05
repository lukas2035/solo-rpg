import pg from 'pg'

/** Pojistka + založení testovací DB – testy mažou data a pouští migrace, nesmí sáhnout na DB hráče. */
export default async function setup(): Promise<void> {
  const url = new URL(process.env.DATABASE_URL ?? '')
  const name = decodeURIComponent(url.pathname.slice(1))
  if (!name.endsWith('_test')) {
    throw new Error(`Testy smí běžet jen nad databází s příponou _test, ne nad "${name}" (viz vitest.config.ts).`)
  }
  url.pathname = '/postgres'
  const client = new pg.Client({ connectionString: url.toString() })
  await client.connect()
  try {
    const { rowCount } = await client.query('SELECT 1 FROM pg_database WHERE datname = $1', [name])
    if (!rowCount) await client.query(`CREATE DATABASE "${name.replaceAll('"', '""')}"`)
  } finally {
    await client.end()
  }
}

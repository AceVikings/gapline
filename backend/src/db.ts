import pg from 'pg'
import { readFileSync } from 'node:fs'
import { config, deployment } from './config.js'

// TLS to RDS is verified against the AWS RDS CA bundle; sslmode in the URL is dropped so it cannot override this.
const dbUrl = config.databaseUrl.replace(/([?&])sslmode=[^&]*&?/, '$1').replace(/[?&]$/, '')
const ssl = config.dbSsl ? { ca: readFileSync(new URL('../certs/rds-global-bundle.pem', import.meta.url), 'utf8'), rejectUnauthorized: true } : undefined
// Each contract deployment gets its own schema (gl_<first 8 hex of the Gapline address>), so redeploying never touches older data.
export const schema = process.env.DATABASE_SCHEMA || `gl_${deployment().gapline.slice(2, 10).toLowerCase()}`
if (!/^[a-z_][a-z0-9_]*$/.test(schema)) throw new Error('bad DATABASE_SCHEMA')
export const pool = new pg.Pool({ connectionString: dbUrl, ssl, max: 10, options: `-c search_path=${schema}` })
export const q = <T = any>(text: string, params: any[] = []) => pool.query(text, params).then((r) => r.rows as T[])

export async function migrate() {
  const admin = new pg.Pool({ connectionString: dbUrl, ssl, max: 1 })
  await admin.query(`create schema if not exists ${schema}`)
  await admin.end()
  await pool.query(`
  create table if not exists kv (k text primary key, v text not null);
  create table if not exists markets (
    id int primary key, ticker text not null, stock_id text not null, vault_id int not null, kind int not null, surcharge boolean not null,
    close_time bigint not null, open_time bigint not null, last_close numeric not null, b6 numeric not null, lock6 numeric not null,
    state int not null default 0, open_price numeric, winner int, leaf int, benchmark jsonb, prior jsonb, sigma double precision,
    created_ts bigint not null, tx_hash text
  );
  create index if not exists markets_ticker on markets(ticker, close_time);
  create table if not exists trades (
    id bigserial primary key, market_id int not null, tx_hash text not null, log_index int not null, user_addr text not null,
    outcome int not null, shares6 numeric not null, cash6 numeric not null, fee6 numeric not null, ts bigint not null, block bigint not null,
    unique (tx_hash, log_index)
  );
  create index if not exists trades_market on trades(market_id, id desc);
  create index if not exists trades_user on trades(user_addr);
  create table if not exists guards (
    policy_id int primary key, market_id int not null, user_addr text not null, notional6 numeric not null, edge int not null, deep boolean not null,
    premium6 numeric not null, fee6 numeric not null, ts bigint not null, tx_hash text not null
  );
  create index if not exists guards_user on guards(user_addr);
  create table if not exists oracle_reports (
    id bigserial primary key, round_key text not null, source text not null, price numeric not null, ts bigint not null, tx_hash text not null, log_index int not null,
    unique (tx_hash, log_index)
  );
  create index if not exists oracle_reports_key on oracle_reports(round_key);
  create table if not exists oracle_rounds (
    round_key text primary key, ticker text not null, ts bigint not null, kind int not null, status text not null default 'open', price numeric, window_ends bigint, updated bigint
  );
  create table if not exists snapshots (
    id bigserial primary key, market_id int not null, ts bigint not null, expected_gap numeric, low80 numeric, high80 numeric, vao95 numeric, vao99 numeric, es99 numeric,
    confidence int, probs jsonb
  );
  create index if not exists snapshots_market on snapshots(market_id, ts);
  create table if not exists lp_events (
    id bigserial primary key, vault_id int not null, user_addr text not null, kind text not null, amount6 numeric, shares6 numeric, ts bigint not null, tx_hash text not null, log_index int not null,
    unique (tx_hash, log_index)
  );
  create table if not exists attestations (addr text primary key, ts bigint not null);
  create table if not exists claims (id bigserial primary key, market_id int not null, user_addr text not null, kind text not null, amount6 numeric not null, ts bigint not null, tx_hash text not null, log_index int not null, unique (tx_hash, log_index));
  `)
}

export const getKv = async (k: string) => (await q<{ v: string }>('select v from kv where k=$1', [k]))[0]?.v
export const setKv = (k: string, v: string) => q('insert into kv(k,v) values($1,$2) on conflict(k) do update set v=excluded.v', [k, v])

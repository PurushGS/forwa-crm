import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { env } from "../env";
import * as schema from "./schema";

const globalForDb = globalThis as unknown as { pg?: postgres.Sql };

/** Raw postgres.js client, used for cursors and bulk statements. */
export const pg = globalForDb.pg ?? postgres(env.DATABASE_URL, { max: env.DB_POOL_MAX, onnotice: () => {} });
if (process.env.NODE_ENV !== "production") globalForDb.pg = pg;

export const db = drizzle(pg, { schema });
export type Db = typeof db;
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
export type DbOrTx = Db | Tx;

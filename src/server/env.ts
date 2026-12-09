import { z } from "zod";

const schema = z.object({
  DATABASE_URL: z.string().url(),
  SESSION_SECRET: z.string().min(32),
  APP_URL: z.string().url().default("http://localhost:3000"),
  DB_POOL_MAX: z.coerce.number().int().positive().default(20),
});

export const env = schema.parse(process.env);

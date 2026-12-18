import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@prisma/client";
import { env } from "../config/env.js";

const adapter = new PrismaPg({
  connectionString: env.databaseUrl,
  ...(env.databaseSslMode === "require" || env.databaseSslMode === "verify-full"
    ? { ssl: { rejectUnauthorized: true } }
    : {})
});

export const prisma = new PrismaClient({ adapter });

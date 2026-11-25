import "dotenv/config";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@prisma/client";

const connectionString = process.env.DATABASE_URL ?? "postgresql://postgres:postgres@localhost:5432/invoiceflow?schema=public";
const adapter = new PrismaPg({ connectionString });
const prisma = new PrismaClient({ adapter });

async function main() {
  const plans = [
    {
      key: "FREE",
      name: "Free",
      description: "For getting started",
      priceCents: 0,
      currency: "usd",
      interval: "month",
      invoiceLimit: 5,
      features: {
        invoiceLimit: 5,
        analytics: false,
        customBranding: false,
        multipleUsers: false,
        teamManagement: false,
        advancedAnalytics: false
      }
    },
    {
      key: "PRO",
      name: "Pro",
      description: "For freelancers and small businesses",
      priceCents: 1500,
      currency: "usd",
      interval: "month",
      invoiceLimit: null,
      features: {
        invoiceLimit: null,
        analytics: true,
        customBranding: true,
        multipleUsers: false,
        teamManagement: false,
        advancedAnalytics: false
      }
    },
    {
      key: "BUSINESS",
      name: "Business",
      description: "For teams that need collaboration and advanced reporting",
      priceCents: 4900,
      currency: "usd",
      interval: "month",
      invoiceLimit: null,
      features: {
        invoiceLimit: null,
        analytics: true,
        customBranding: true,
        multipleUsers: true,
        teamManagement: true,
        advancedAnalytics: true
      }
    }
  ];

  for (const plan of plans) {
    await prisma.plan.upsert({
      where: { key: plan.key },
      update: plan,
      create: plan
    });
  }

  console.log("Seeded plans:", plans.map((p) => p.key).join(", "));
}

main()
  .catch((error) => {
    console.error("Seed failed", error);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });

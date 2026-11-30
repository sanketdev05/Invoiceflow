import { z } from "zod";

const iso4217Currencies = new Set(Intl.supportedValuesOf("currency"));

export const currencyCodeSchema = z.string()
  .trim()
  .regex(/^[A-Za-z]{3}$/, "Currency must be a three-letter ISO 4217 code.")
  .transform((currency) => currency.toUpperCase())
  .refine((currency) => iso4217Currencies.has(currency), "Currency must be a supported ISO 4217 code.");

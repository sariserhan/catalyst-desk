import { z } from "zod";
export const FORMULA_VERSION = "2026.1";
const fraction = z.number().min(0).max(1);
export const paramsSchema = z.object({
  minSessions: z.number().int().min(21).default(60),
  minPrice: z.number().positive().default(10),
  minDollarVolume: z.number().min(0).default(50_000_000),
  extensionLimit: z.number().positive().default(1.5),
  extensionFull: z.number().positive().default(0.5),
  minScore: z.number().min(0).max(100).default(70),
  minCoverage: z.number().min(0).max(100).default(80),
  minRewardRisk: z.number().positive().default(1.5),
  stopMultiple: z.number().positive().default(0.75),
  targetR: z.number().positive().default(2),
  openBufferMin: z.number().min(0).default(15),
  closeBufferMin: z.number().min(0).default(30),
  quoteMaxAgeS: z.number().positive().max(90).default(90),
  maxSpread: fraction.default(0.002),
  haltMaxAgeMin: z.number().positive().max(6).default(6),
  slippageBps: z.number().min(0).default(5),
  feePerSide: z.number().min(0).default(0),
  maxExposure: fraction.default(0.1),
  riskPerTrade: fraction.default(0.0025),
  dailyLossStop: fraction.default(0.005),
  reactionDelayS: z.number().min(0).default(60),
  intentTimeoutMin: z.number().positive().default(10),
  holdSessions: z.number().int().min(1).max(10).default(10),
  relVolumeMinSessions: z.number().int().min(1).default(10),
  startingBalance: z.number().positive().default(10_000),
});
export type Params = z.infer<typeof paramsSchema>;
export const DEFAULTS: Params = paramsSchema.parse({});

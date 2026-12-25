import type { LinkKind, Mention } from "@/domain/links";
import type { DocumentInput } from "@/engine/ingest";
import type { Env } from "@/server/env";
import type { Fetcher } from "./http";
export interface DirectoryRow {
  symbol: string;
  name: string;
  exchange: string;
  securityType: string;
  bankrupt: boolean;
  cik?: string | null;
}
export interface BarRow {
  symbol: string;
  start: Date;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  feed: string;
  adjustment: string;
  timeframe: "day" | "15min";
}
export interface QuoteRow {
  symbol: string;
  feed: string;
  bid: number | null;
  ask: number | null;
  last: number | null;
  at: Date;
}
export interface HaltRow {
  symbol: string;
  code: string;
  haltedAt: Date;
  resumeAt: Date | null;
}
export interface AttentionRow {
  source: string;
  symbol: string;
  mentions: number | null;
  rank: number | null;
  upvotes: number | null;
  priorMentions: number | null;
  priorRank: number | null;
  detail: Record<string, unknown>;
}
export interface FactRow {
  cik: string;
  concept: string;
  start: string | null;
  end: string;
  value: number;
  unit: string;
  form: string;
  accession: string;
  filed: string;
}
export interface ActionRow {
  symbol: string;
  kind: "split" | "dividend";
  exDate: string;
  ratio: number | null;
  cash: number | null;
}
export interface FeedRow {
  id: string;
  name: string;
  url: string;
  issuerId: string | null;
}
export interface SessionRow {
  date: string;
  openAt: Date;
  closeAt: Date;
}
export interface CikRow {
  cik: string;
  symbol: string;
  name: string;
}
export interface ProfileRow {
  cik: string;
  /** Empty when the SEC has assigned none. */
  sic: string;
}
/** A provider's own figure. Null means it gave none in US dollars, and nothing is worked out in its place. */
export interface CapRow {
  symbol: string;
  value: number | null;
  asOf: string;
}
/** A date the provider expects, not one the company has necessarily confirmed. */
export interface EarningsRow {
  symbol: string;
  date: string;
  when: "before" | "after" | null;
}
/** One listed company naming another in its own annual report. */
export interface LinkRow {
  /** The company that filed the report. */
  cik: string;
  issuerId: string;
  kind: LinkKind;
  name: string;
  sentence: string;
  url: string;
  filed: string;
}
export interface Batch {
  /** The complete list for the coming weeks, so a missing date means it was withdrawn. */
  earnings?: EarningsRow[];
  links?: LinkRow[];
  ciks?: CikRow[];
  profiles?: ProfileRow[];
  caps?: CapRow[];
  /** What a second source calls listings the exchange file leaves unexplained. Null when it cannot say either. */
  types?: { symbol: string; type: string | null }[];
  documents?: Record<string, DocumentInput[]>;
  directory?: DirectoryRow[];
  bars?: BarRow[];
  quotes?: QuoteRow[];
  halts?: HaltRow[];
  attention?: AttentionRow[];
  facts?: FactRow[];
  sessions?: SessionRow[];
  actions?: ActionRow[];
  /** Short lists shown as they are, each replacing the one before it. They live among the settings, under these names. */
  lists?: Record<string, unknown>;
  cursor?: Record<string, unknown>;
  bytes: number;
  records: number;
  unchanged?: boolean;
  /** Work remains, so run again this soon instead of waiting for the usual interval. */
  againS?: number;
  notes?: string[];
  observedAt?: Date | null;
}
export interface FocusRow {
  symbol: string;
  cik: string | null;
  capAsOf: string | null;
}
export interface Context {
  fetch: Fetcher;
  env: Env;
  now: Date;
  cursor: Record<string, unknown>;
  symbols: string[];
  ciks: string[];
  /** Watched names, then eligible ones by dollar volume. */
  focus?: FocusRow[];
  /** The focus, then everything else that may be large. Only the company values use it. */
  sized?: FocusRow[];
  /** Listings whose exchange name does not say what kind of share they are. */
  untyped?: string[];
  /** Every common-stock filer without an industry yet, focus first. */
  unprofiled?: string[];
  /** True when a headline clearly names a listed company. */
  mentions?: (title: string) => boolean;
  /** Listed companies a report names as customers, suppliers or competitors. */
  named?: (report: string) => (Mention & { issuerId: string })[];
  /** Regular trading is open, so background work should stay small. */
  busy?: boolean;
  /** Healthcare companies whose trials are followed. */
  watches: { issuerId: string; name: string }[];
  deadline: number;
  feeds?: FeedRow[];
  screen?: { price: number; dollarVolume: number };
}
export interface Adapter {
  id: string;
  label: string;
  everyS: number;
  priority: number;
  needs: (keyof Env)[];
  coverage: string;
  terms: string;
  when?: "session" | "weekday";
  run(ctx: Context): Promise<Batch>;
}

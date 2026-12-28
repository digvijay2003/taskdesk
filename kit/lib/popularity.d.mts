// Types for popularity.mjs (server/connectorpopularity.ts, server/connectorcatalog.ts).
export type Parts = { stars: number | null; downloads: number | null; domain: string | null; rank: number | null; usage: number; reach: number; popularity: number };
/** What we know of an entry to score it. */
export type Scored = { source?: string; registryName?: string; publisher?: { name?: string; domain?: string } | null; websiteUrl?: string; serviceDomain?: string };
export const KEEP_RANKS: number;
export const SHARED_HOSTS: Set<string>;
export function usageScore(stars: number | null | undefined, downloads: number | null | undefined): number;
export function reachScore(rank: number | null | undefined): number;
export function popularityOf(p: { stars?: number | null; downloads?: number | null; domain?: string | null; rank?: number | null }): Parts;
export function rankOf(domain: string | null | undefined, ranks: (d: string) => number | null | undefined): { domain: string; rank: number } | null;
export function hostOf(u: unknown): string | null;
export function trustedDomain(m: Scored): string | null;
export function packageKey(pkg: unknown): string | null;
export function repoKey(url: unknown): string | null;
export const DOMAIN_RANKS_URL: string;
export function readRanks(body: ReadableStream<Uint8Array>, opts?: { keep?: number }): Promise<{ ranks: Map<string, number>; bytes: number }>;
export function oneReachPerDomain(items: { parts: Parts; prefer?: number }[]): Parts[];
export const REACH_WEIGHT: number;
export const USAGE_FLOOR: { stars: number; downloads: number };
export const LOW_USAGE_REACH: number;
export function lowUsage(stars: number | null | undefined, downloads: number | null | undefined): boolean;
export const PICKS_SIZE: number;

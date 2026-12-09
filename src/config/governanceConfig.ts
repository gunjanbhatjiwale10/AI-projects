/**
 * Blocato® Arcade - Product Governance, Free-Access Binding Policy & Cost/Usage Scenarios
 * (v2.4: PO-001..PO-008, GOV-001..GOV-009, DEV-001, DEV-006)
 *
 * Binding constraints encoded in code and verified by automated tests:
 * - PO-001 / GOV-001: Free for everyone forever — zero payments, subscriptions, paid coins, or ads.
 * - PO-006: Decision B — Independent selectable live cricket score ticker with zero fabricated scores.
 * - PO-008: No automatic public store release authorization.
 * - GOV-003..GOV-004: Illustrative 1x / 5x / 10x usage & cost scenarios separate cash spend from
 *   free-tier quota consumption so operational planning remains transparent and honest.
 */

export const FREE_ACCESS_BINDING_POLICY = {
  version: '2.4.0',
  freeForEveryone: true,
  paymentGatewaysAllowed: false,
  paidCoinsAllowed: false,
  subscriptionsAllowed: false,
  advertisingMonetizationAllowed: false,
  payToWinAllowed: false,
  publicStoreReleaseAuthorized: false,
  cricketDecision: 'B_ACTIVE_GAME_SELECTABLE_TICKER',
  cricketFabricatedScoresAllowed: false,
  dataRetentionSummary: {
    activeAccountData: 'Retained until account deletion request',
    deletedAccountData: 'Auth + owned profile/settings/scores purged via resumable deletion lifecycle',
    offlineOutbox: 'Preserved on-device in IndexedDB until synced or explicitly dismissed by user',
    auditLogs: 'Privacy-safe operational counters without PII or secrets',
  },
} as const;

export interface CostScenarioProjection {
  scenarioId: '1x_baseline' | '5x_growth' | '10x_peak';
  label: string;
  estimatedMonthlyActiveUsers: number;
  estimatedMonthlyApiCalls: number;
  estimatedMonthlyFirestoreReads: number;
  estimatedMonthlyFirestoreWrites: number;
  estimatedMonthlyCricketProviderCalls: number;
  freeTierConsumptionSummary: string;
  estimatedCashSpendUsdRange: string;
  requiresPaidTierUpgrade: boolean;
  notes: string;
}

/**
 * GOV-003 / GOV-004: Illustrative 1x / 5x / 10x cost & free-tier scenarios.
 * Clearly separates zero-cash free-tier consumption from actual cash spend.
 */
export const ILLUSTRATIVE_COST_SCENARIOS: readonly CostScenarioProjection[] = [
  {
    scenarioId: '1x_baseline',
    label: '1x Controlled Beta Baseline (~250 MAU)',
    estimatedMonthlyActiveUsers: 250,
    estimatedMonthlyApiCalls: 60_000,
    estimatedMonthlyFirestoreReads: 120_000,
    estimatedMonthlyFirestoreWrites: 25_000,
    estimatedMonthlyCricketProviderCalls: 0,
    freeTierConsumptionSummary:
      'Within Firebase Spark/Starter & Cloud Run free-tier envelopes (centralized backend caching keeps cricket fan-out bounded).',
    estimatedCashSpendUsdRange: '$0/mo (excluding any separately approved commercial cricket feed)',
    requiresPaidTierUpgrade: false,
    notes: 'Illustrative planning estimate — verify against live staging telemetry before launch.',
  },
  {
    scenarioId: '5x_growth',
    label: '5x Regional Growth (~1,250 MAU)',
    estimatedMonthlyActiveUsers: 1_250,
    estimatedMonthlyApiCalls: 300_000,
    estimatedMonthlyFirestoreReads: 600_000,
    estimatedMonthlyFirestoreWrites: 125_000,
    estimatedMonthlyCricketProviderCalls: 130_000,
    freeTierConsumptionSummary:
      'Approaches daily Spark read/write ceilings during peak IST evening tournaments; requires Blaze billing + budget alerts.',
    estimatedCashSpendUsdRange: '$5–$25/mo infrastructure + approved cricket provider plan',
    requiresPaidTierUpgrade: true,
    notes: 'Requires PO-004 / GOV-004 budget cap approval before enabling Blaze or paid cricket provider.',
  },
  {
    scenarioId: '10x_peak',
    label: '10x Tournament Peak (~2,500+ MAU)',
    estimatedMonthlyActiveUsers: 2_500,
    estimatedMonthlyApiCalls: 600_000,
    estimatedMonthlyFirestoreReads: 1_200_000,
    estimatedMonthlyFirestoreWrites: 250_000,
    estimatedMonthlyCricketProviderCalls: 130_000,
    freeTierConsumptionSummary:
      'Exceeds free-tier Firestore/compute limits; central 30s server-side cricket caching keeps upstream cricket calls flat regardless of user count.',
    estimatedCashSpendUsdRange: '$25–$85/mo infrastructure + commercial cricket provider tier',
    requiresPaidTierUpgrade: true,
    notes: 'Hard rate limits and budget kill-switches required prior to 10x scale.',
  },
] as const;

export const GOVERNANCE_STATUS_VOCABULARY = [
  'Implemented',
  'Verified',
  'Blocked',
  'Rejected / Deferred',
] as const;

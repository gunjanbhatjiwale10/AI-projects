/**
 * Blocato® Arcade - Cricket Live Score & Country Preference Types (PRS v1.2)
 * Defines normalized feed contracts, default India / IPL / ICC preferences,
 * and country eligibility options.
 */

export type CricketCompetitionId = 'ipl' | 'icc_events' | 'bilateral' | 'domestic_other';

export type CricketMatchStatus = 'live' | 'upcoming' | 'completed';

export type CricketDataFreshness = 'fresh' | 'cached' | 'stale' | 'unavailable';

export type CricketTickerMode = 'live_only' | 'live_and_recent';

export type CricketMatchDetailMode = 'summary';

export interface CountryOption {
  code: string; // ISO-3166 alpha-2 uppercase
  name: string;
}

export interface CricketTeamOption {
  id: string;
  name: string;
  shortName: string;
  type: 'national' | 'ipl_franchise';
}

export interface CricketCompetitionOption {
  id: 'ipl' | 'icc_events';
  name: string;
  shortName: string;
  description: string;
}

export type CricketScoreEventType =
  | 'none'
  | 'runs'
  | 'four'
  | 'six'
  | 'wicket'
  | 'over_complete';

export type CricketTickerFreshness =
  | 'LIVE'
  | 'UPCOMING'
  | 'COMPLETED'
  | 'OFFLINE'
  | 'LAST_UPDATED'
  | 'UNAVAILABLE';

export interface CricketMatchEvent {
  id: string;
  type: CricketScoreEventType;
  label?: string;
  confirmedByProvider: boolean;
  timestamp: string;
}

export interface CricketSeries {
  id: string;
  name: string;
  shortName: string;
  competitionId: CricketCompetitionId;
  status: CricketMatchStatus;
  matchCount: number;
  startDate?: string;
  endDate?: string;
}

export interface CricketPreferences {
  countryCode: string;
  countryName: string;
  followedTeams: string[];
  followedCompetitions: ('ipl' | 'icc_events')[];
  showLiveTicker: boolean;
  showActiveGameTicker?: boolean;
  selectedSeriesId?: string | null;
  selectedMatchId?: string | null;
  flashDurationMs?: number; // Configurable 1000–2000ms (FE-038)
  tickerMode: CricketTickerMode;
  showCachedOfflineScores: boolean;
  matchDetailMode: CricketMatchDetailMode;
  maxTickerMatches: number;
  preferredLanguage: string;
  timezone: string;
  version: number;
  updatedAt: string;
}

export interface CricketSourceLink {
  title: string;
  uri: string;
}

export interface CricketMatch {
  id: string;
  seriesId?: string;
  seriesName?: string;
  competitionId: CricketCompetitionId;
  competitionName: string;
  competitionShortName: string;
  teamA: {
    id: string;
    name: string;
    shortName: string;
    score?: string;
    overs?: string;
  };
  teamB: {
    id: string;
    name: string;
    shortName: string;
    score?: string;
    overs?: string;
  };
  battingTeamId?: string;
  status: CricketMatchStatus;
  statusText: string;
  venue?: string;
  lastUpdatedAt: string;
  sourceProvider: string;
  lastEvent?: CricketMatchEvent;
  sourceUrls?: CricketSourceLink[];
}

export interface CricketFeaturedResponse {
  success: boolean;
  displayTicker: boolean;
  dataFreshness: CricketDataFreshness;
  lastUpdatedAt: string | null;
  matches: CricketMatch[];
  providerConfigured: boolean;
  sourceUrls?: CricketSourceLink[];
}

export interface CricketMatchSummaryResponse {
  success: boolean;
  dataFreshness: CricketDataFreshness;
  lastUpdatedAt: string | null;
  match: CricketMatch | null;
  providerConfigured: boolean;
  providerName?: string;
  sourceUrls?: CricketSourceLink[];
}

export interface CricketSeriesListResponse {
  success: boolean;
  featureEnabled: boolean;
  providerConfigured: boolean;
  dataFreshness: CricketDataFreshness;
  lastUpdatedAt: string | null;
  series: CricketSeries[];
  providerName?: string;
  sourceUrls?: CricketSourceLink[];
}

export interface CricketSeriesMatchesResponse {
  success: boolean;
  featureEnabled: boolean;
  providerConfigured: boolean;
  seriesId: string;
  dataFreshness: CricketDataFreshness;
  lastUpdatedAt: string | null;
  matches: CricketMatch[];
  providerName?: string;
  sourceUrls?: CricketSourceLink[];
}

export interface CricketStatusResponse {
  featureEnabled: boolean;
  providerConfigured: boolean;
  providerName: string;
  mode: 'active_game_selectable_decision_b';
  note: string;
}

export const SUPPORTED_COUNTRIES: CountryOption[] = [
  { code: 'IN', name: 'India' },
  { code: 'AU', name: 'Australia' },
  { code: 'GB', name: 'United Kingdom' },
  { code: 'US', name: 'United States' },
  { code: 'NZ', name: 'New Zealand' },
  { code: 'ZA', name: 'South Africa' },
  { code: 'PK', name: 'Pakistan' },
  { code: 'LK', name: 'Sri Lanka' },
  { code: 'BD', name: 'Bangladesh' },
  { code: 'AF', name: 'Afghanistan' },
  { code: 'AE', name: 'United Arab Emirates' },
  { code: 'CA', name: 'Canada' },
  { code: 'SG', name: 'Singapore' },
  { code: 'JP', name: 'Japan' },
  { code: 'DE', name: 'Germany' },
  { code: 'FR', name: 'France' },
  { code: 'BR', name: 'Brazil' },
  { code: 'IE', name: 'Ireland' },
  { code: 'NL', name: 'Netherlands' },
  { code: 'ZW', name: 'Zimbabwe' },
];

export const SUPPORTED_CRICKET_COMPETITIONS: CricketCompetitionOption[] = [
  {
    id: 'ipl',
    name: 'Indian Premier League (IPL)',
    shortName: 'IPL',
    description: 'All live matches across participating IPL franchises',
  },
  {
    id: 'icc_events',
    name: 'ICC Events (India)',
    shortName: 'ICC',
    description: 'Live India national team matches in ICC tournaments',
  },
];

export const SUPPORTED_CRICKET_TEAMS: CricketTeamOption[] = [
  { id: 'india', name: 'India', shortName: 'IND', type: 'national' },
  { id: 'csk', name: 'Chennai Super Kings', shortName: 'CSK', type: 'ipl_franchise' },
  { id: 'mi', name: 'Mumbai Indians', shortName: 'MI', type: 'ipl_franchise' },
  { id: 'rcb', name: 'Royal Challengers Bengaluru', shortName: 'RCB', type: 'ipl_franchise' },
  { id: 'kkr', name: 'Kolkata Knight Riders', shortName: 'KKR', type: 'ipl_franchise' },
  { id: 'srh', name: 'Sunrisers Hyderabad', shortName: 'SRH', type: 'ipl_franchise' },
  { id: 'rr', name: 'Rajasthan Royals', shortName: 'RR', type: 'ipl_franchise' },
  { id: 'dc', name: 'Delhi Capitals', shortName: 'DC', type: 'ipl_franchise' },
  { id: 'pbks', name: 'Punjab Kings', shortName: 'PBKS', type: 'ipl_franchise' },
  { id: 'gt', name: 'Gujarat Titans', shortName: 'GT', type: 'ipl_franchise' },
  { id: 'lsg', name: 'Lucknow Super Giants', shortName: 'LSG', type: 'ipl_franchise' },
];

export const DEFAULT_CRICKET_PREFERENCES: CricketPreferences = {
  countryCode: 'IN',
  countryName: 'India',
  followedTeams: ['india'],
  followedCompetitions: ['ipl', 'icc_events'],
  showLiveTicker: true,
  showActiveGameTicker: true,
  selectedSeriesId: null,
  selectedMatchId: null,
  flashDurationMs: 1500,
  tickerMode: 'live_only',
  showCachedOfflineScores: true,
  matchDetailMode: 'summary',
  maxTickerMatches: 5,
  preferredLanguage: 'en',
  timezone: 'Asia/Kolkata',
  version: 1,
  updatedAt: new Date(0).toISOString(),
};

export function findCountryByCode(code?: string): CountryOption {
  const normalized = (code || 'IN').trim().toUpperCase();
  return (
    SUPPORTED_COUNTRIES.find((c) => c.code === normalized) ||
    SUPPORTED_COUNTRIES[0]
  );
}

const COUNTRY_CRICKET_KEYWORDS: Record<string, string[]> = {
  IN: [
    'india',
    'ind',
    'mumbai',
    'chennai',
    'bengaluru',
    'bangalore',
    'kolkata',
    'hyderabad',
    'rajasthan',
    'delhi',
    'punjab',
    'gujarat',
    'lucknow',
    'ahmedabad',
    'ipl',
  ],
  AU: ['australia', 'aus', 'melbourne', 'sydney', 'brisbane', 'perth', 'adelaide', 'hobart'],
  GB: ['england', 'eng', 'scotland', 'wales', 'united kingdom', 'uk'],
  US: ['united states', 'usa', 'america'],
  NZ: ['new zealand', 'nz', 'blackcaps', 'auckland', 'canterbury', 'wellington', 'otago'],
  ZA: ['south africa', 'rsa', 'proteas', 'johannesburg', 'cape town', 'pretoria', 'durban'],
  PK: ['pakistan', 'pak', 'lahore', 'karachi', 'islamabad', 'peshawar', 'multan', 'quetta'],
  LK: ['sri lanka', 'sl', 'colombo', 'kandy', 'galle'],
  BD: ['bangladesh', 'ban', 'dhaka', 'chattogram', 'sylhet'],
  AF: ['afghanistan', 'afg', 'kabul'],
  AE: ['united arab emirates', 'uae', 'dubai', 'sharjah', 'abu dhabi', 'emirates'],
  CA: ['canada', 'can', 'toronto'],
  SG: ['singapore', 'sgp'],
  JP: ['japan', 'jpn'],
  DE: ['germany', 'ger'],
  FR: ['france', 'fra'],
  BR: ['brazil', 'bra'],
  IE: ['ireland', 'ire', 'dublin', 'belfast'],
  NL: ['netherlands', 'ned', 'holland'],
  ZW: ['zimbabwe', 'zim', 'mountaineers', 'tuskers', 'mashonaland', 'southern rocks', 'rhinos', 'harare', 'bulawayo'],
};

function matchesKeywordToken(haystack: string, keyword: string): boolean {
  if (keyword.length <= 3) {
    const escaped = keyword.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(^|[^a-z])${escaped}([^a-z]|$)`, 'i').test(haystack);
  }
  return haystack.includes(keyword);
}

/**
 * Determines whether a cricket match involves the player's selected country
 * (national men's/women's/A/U19 teams or flagship domestic franchises).
 */
export function matchInvolvesCountry(match: CricketMatch, countryCode?: string): boolean {
  if (!match || !countryCode) return false;
  const code = countryCode.trim().toUpperCase();
  const keywords = COUNTRY_CRICKET_KEYWORDS[code];
  if (!keywords || keywords.length === 0) return false;

  const haystack = [
    match.teamA?.name || '',
    match.teamA?.shortName || '',
    match.teamB?.name || '',
    match.teamB?.shortName || '',
    match.seriesName || '',
    match.competitionName || '',
  ]
    .join(' ')
    .toLowerCase();

  return keywords.some((kw) => matchesKeywordToken(haystack, kw));
}

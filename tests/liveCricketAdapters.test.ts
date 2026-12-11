import { describe, expect, it, vi } from 'vitest';
import {
  CompositeLiveCricketAdapter,
  CricApiCricketAdapter,
  GeminiSearchCricketAdapter,
  createAutoCricketAdapter,
  extractJsonPayloadFromText,
  normalizeCricApiMatch,
  parseGeminiGroundedMatches,
} from '../src/server/liveCricketAdapters';
import type { CricketMatch } from '../src/types/cricket';
import type { CricketProviderAdapter } from '../src/server/cricketService';

describe('Live Cricket Adapters (CricAPI + Gemini Search Grounding)', () => {
  it('normalizes CricAPI currentMatches payloads accurately with zero fabrication', () => {
    const match = normalizeCricApiMatch(
      {
        id: 'match-ipl-101',
        name: 'Mumbai Indians vs Chennai Super Kings, 12th Match',
        matchType: 't20',
        status: 'MI need 18 runs in 12 balls',
        venue: 'Wankhede Stadium, Mumbai',
        teams: ['Mumbai Indians', 'Chennai Super Kings'],
        teamInfo: [
          { name: 'Mumbai Indians', shortname: 'MI' },
          { name: 'Chennai Super Kings', shortname: 'CSK' },
        ],
        score: [
          { r: 192, w: 6, o: 20, inning: 'Chennai Super Kings Inning 1' },
          { r: 175, w: 4, o: 18, inning: 'Mumbai Indians Inning 1' },
        ],
        matchStarted: true,
        matchEnded: false,
      },
      '2026-04-12T16:30:00.000Z'
    );

    expect(match).not.toBeNull();
    expect(match?.status).toBe('live');
    expect(match?.teamA.shortName).toBe('MI');
    expect(match?.teamA.score).toBe('175/4');
    expect(match?.teamA.overs).toBe('18');
    expect(match?.teamB.shortName).toBe('CSK');
    expect(match?.teamB.score).toBe('192/6');
  });

  it('extracts JSON from markdown-fenced Gemini search responses and attaches verified grounding URLs', () => {
    const rawText = [
      'Here are the live matches:',
      '```json',
      JSON.stringify({
        matches: [
          {
            id: 'ind-aus-2026',
            seriesName: 'ICC Champions Trophy',
            teamAName: 'India',
            teamAShort: 'IND',
            teamAScore: '248/4',
            teamAOvers: '41.2',
            teamBName: 'Australia',
            teamBShort: 'AUS',
            teamBScore: '',
            teamBOvers: '',
            status: 'live',
            statusText: 'IND batting · 41.2 overs',
            venue: 'MCG, Melbourne',
          },
        ],
      }),
      '```',
    ].join('\n');

    expect(extractJsonPayloadFromText(rawText)).not.toBeNull();
    const sources = [
      { title: 'ESPNcricinfo Live', uri: 'https://www.espncricinfo.com/live-cricket-score' },
    ];
    const parsed = parseGeminiGroundedMatches(rawText, sources, '2026-04-12T16:30:00.000Z');

    expect(parsed).toHaveLength(1);
    expect(parsed[0].competitionId).toBe('icc_events');
    expect(parsed[0].teamA.score).toBe('248/4');
    expect(parsed[0].sourceUrls).toEqual(sources);
  });

  it('never fabricates matches when Gemini search returns empty or unparseable output', () => {
    expect(parseGeminiGroundedMatches('No live matches right now.', [], '2026-04-12T16:30:00.000Z')).toEqual([]);
    expect(parseGeminiGroundedMatches('{"matches":[]}', [], '2026-04-12T16:30:00.000Z')).toEqual([]);
  });

  it('falls back from Tier 1 primary adapter to Tier 2 Gemini adapter on failure or empty result', async () => {
    const fallbackMatch: CricketMatch = {
      id: 'fallback-1',
      seriesId: 'ipl',
      seriesName: 'Indian Premier League',
      competitionId: 'ipl',
      competitionName: 'Indian Premier League',
      competitionShortName: 'IPL',
      teamA: {
        id: 'rcb',
        name: 'Royal Challengers Bengaluru',
        shortName: 'RCB',
        score: '142/2',
        overs: '15.0',
      },
      teamB: {
        id: 'kkr',
        name: 'Kolkata Knight Riders',
        shortName: 'KKR',
      },
      status: 'live',
      statusText: 'RCB 142/2 (15.0 ov)',
      lastUpdatedAt: '2026-04-12T15:30:00.000Z',
      sourceProvider: 'gemini_search',
      sourceUrls: [{ title: 'Cricbuzz', uri: 'https://www.cricbuzz.com/' }],
    };

    const failingPrimary: CricketProviderAdapter = {
      name: 'cricapi',
      isConfigured: () => true,
      fetchLiveMatches: vi.fn().mockRejectedValue(new Error('quota exceeded')),
      fetchMatchSummary: vi.fn().mockResolvedValue(null),
    };
    const healthyFallback: CricketProviderAdapter = {
      name: 'gemini_search',
      isConfigured: () => true,
      fetchLiveMatches: vi.fn().mockResolvedValue([fallbackMatch]),
      fetchMatchSummary: vi.fn().mockResolvedValue(fallbackMatch),
    };

    const composite = new CompositeLiveCricketAdapter(failingPrimary, healthyFallback);
    const res = await composite.fetchLiveMatches();
    expect(res).toEqual([fallbackMatch]);
    expect(composite.name).toBe('cricapi+gemini_search');
  });

  it('auto-selects adapters cleanly based on available server env vars without exposing secrets', () => {
    expect(createAutoCricketAdapter({})).toBeNull();
    expect(createAutoCricketAdapter({ GEMINI_API_KEY: 'test-gemini' })).toBeInstanceOf(
      GeminiSearchCricketAdapter
    );
    expect(createAutoCricketAdapter({ CRICKET_API_KEY: 'test-cric' })).toBeInstanceOf(
      CricApiCricketAdapter
    );
    expect(
      createAutoCricketAdapter({
        CRICKET_API_KEY: 'test-cric',
        GEMINI_API_KEY: 'test-gemini',
      })
    ).toBeInstanceOf(CompositeLiveCricketAdapter);
  });

  it('parses ESPNcricinfo live RSS XML and matches active live games for selected countries (IN, AU, GB, ZA)', async () => {
    const { parseCricinfoRssXml } = await import('../src/server/liveCricketAdapters');
    const { CricketFeedService } = await import('../src/server/cricketService');
    const { matchInvolvesCountry } = await import('../src/types/cricket');

    const sampleXml = `<?xml version="1.0" encoding="UTF-8"?>
      <rss version="2.0"><channel>
        <pubDate>Fri, 11 Dec 2026 08:44:03 +0000</pubDate>
        <item>
          <title>Australia 379/10  v New Zealand 340/6 *</title>
          <link>http://www.cricinfo.com/ci/engine/match/1528711.html?CMP=OTC-RSS</link>
        </item>
        <item>
          <title>South Africa Women 276/10  v India Women 406/8 *</title>
          <link>http://www.cricinfo.com/ci/engine/match/1543896.html?CMP=OTC-RSS</link>
        </item>
      </channel></rss>`;

    const matches = parseCricinfoRssXml(sampleXml, '2026-12-11T08:45:00.000Z');
    expect(matches).toHaveLength(2);
    expect(matches[0].status).toBe('live');
    expect(matches[0].teamA.score).toBe('379/10');
    expect(matches[0].teamB.score).toBe('340/6');
    expect(matches[0].sourceUrls?.[0].uri).toBe('https://www.espncricinfo.com/ci/engine/match/1528711.html');

    expect(matchInvolvesCountry(matches[0], 'AU')).toBe(true);
    expect(matchInvolvesCountry(matches[0], 'NZ')).toBe(true);
    expect(matchInvolvesCountry(matches[0], 'IN')).toBe(false);
    expect(matchInvolvesCountry(matches[1], 'IN')).toBe(true);
    expect(matchInvolvesCountry(matches[1], 'ZA')).toBe(true);

    const svc = new CricketFeedService({
      name: 'cricinfo_rss',
      isConfigured: () => true,
      fetchLiveMatches: async () => matches,
      fetchMatchSummary: async (id) => matches.find((m) => m.id === id) ?? null,
    });

    const inSeries = await svc.getSeriesList('IN');
    expect(inSeries.series[0].id).toBe('country_in');
    expect(inSeries.series[0].status).toBe('live');

    const inMatches = await svc.getSeriesMatches('country_in', 'IN');
    expect(inMatches.matches.map((m) => m.id)).toEqual(['espn_1543896']);

    const auFeatured = await svc.getFeaturedMatches({ countryCode: 'AU' });
    expect(auFeatured.displayTicker).toBe(true);
    expect(auFeatured.matches[0].id).toBe('espn_1528711');
  });
});

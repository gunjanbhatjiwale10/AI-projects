/**
 * Blocato® Arcade — Canonical Score Submission Request/Response Contract (v2.6: WS-08 DEV-077..DEV-082)
 *
 * Single version-controlled schema consumed by BOTH the client (`cloudService.ts` / `syncQueue.ts`)
 * and the Express backend (`POST /api/sessions/verify`).
 *
 * Guarantees:
 * - Strict field-level validation with structured `{ field, constraint, code, message }` errors.
 * - No silent global validation bypass; no arbitrary unvalidated strings.
 * - Safe legacy payload adaptation (`AT-SYNC-003`) that preserves score/session identity and
 *   original `idempotencyKey` without ever rewriting score values.
 * - Redacted payload summarization (`DEV-077` / `OPS-001`) that strips tokens, secrets, nonces,
 *   signing keys, and personal data before logging or UI display.
 */

import type { GameMode, Rotation, TetrominoType } from '../types/tetris.ts';
import type { ClearEvent, PiecePlacement } from '../server/antiCheat.ts';
import type { SlowMotionEvent } from '../utils/gameplayEnhancements.ts';
import type { BoostActivationEvent, RescueBrickEvent } from '../utils/v27Gameplay.ts';

export const SCORE_SUBMISSION_SCHEMA_VERSION = 'score-submit-v2.6' as const;
export const SUPPORTED_SCORE_SUBMISSION_SCHEMA_VERSIONS = [
  'score-submit-v2.7',
  'score-submit-v2.6',
  'score-submit-v2.5',
  'legacy-v1',
] as const;

export type ScoreSubmissionSchemaVersion =
  (typeof SUPPORTED_SCORE_SUBMISSION_SCHEMA_VERSIONS)[number];

export const SCORE_SUBMISSION_LIMITS = {
  idempotencyKeyMinLen: 4,
  idempotencyKeyMaxLen: 128,
  idempotencyKeyPattern: /^[a-zA-Z0-9_\-]{4,128}$/,
  sessionIdMinLen: 6,
  sessionIdMaxLen: 128,
  sessionIdPattern: /^[a-zA-Z0-9_\-]{6,128}$/,
  nonceMinLen: 8,
  nonceMaxLen: 128,
  noncePattern: /^[a-zA-Z0-9_\-]{8,128}$/,
  signaturePattern: /^[a-f0-9]{64}$/,
  isoDatePattern: /^\d{4}-\d{2}-\d{2}$/,
  isoTimestampPattern: /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?(Z|[+-]\d{2}:\d{2})$/,
  playerNameMaxLen: 30,
  avatarMaxLen: 2500,
  maxScore: 50_000_000,
  maxLines: 100_000,
  minLevel: 1,
  maxLevel: 99,
  maxElapsedMs: 86_400_000,
  maxPiecesDropped: 20_000,
  maxEvents: 6_000,
  maxPlacements: 6_000,
  maxSlowMotionEvents: 100,
  minYear: 2020,
  maxYear: 2100,
} as const;

const VALID_GAME_MODES = new Set<GameMode>(['marathon', 'sprint', 'ultra', 'zen']);
const VALID_PIECE_TYPES = new Set<TetrominoType>(['I', 'J', 'L', 'O', 'S', 'T', 'Z']);
const VALID_ROTATIONS = new Set<Rotation>([0, 1, 2, 3]);
const CONTROL_CHAR_REGEX = /[\u0000-\u001F\u007F]/;

export interface FieldValidationIssue {
  field: string;
  constraint: string;
  code: string;
  message: string;
}

export interface CanonicalScoreSubmissionRequest {
  schemaVersion: ScoreSubmissionSchemaVersion;
  idempotencyKey: string;
  sessionId?: string;
  nonce?: string;
  mode: GameMode;
  claimedScore: number;
  claimedLines: number;
  claimedLevel: number;
  elapsedMs: number;
  piecesDropped: number;
  playerName: string;
  avatar: string;
  date: string;
  events: ClearEvent[];
  placements?: PiecePlacement[];
  slowMotionEvents?: SlowMotionEvent[];
  boostEvents?: BoostActivationEvent[];
  rescueBrickEvents?: RescueBrickEvent[];
  claimedConsecutiveBonus?: number;
  claimedMaxQuadStreak?: number;
  claimedMaxTripleStreak?: number;
  claimedRevived?: boolean;
  isVictory: boolean;
  offlineFallback?: boolean;
  clientSubmittedAt?: string;
  clientBuildId?: string;
  verificationSignature?: string;
}

export type SyncFailureCategory =
  | 'network_offline'
  | 'server_unreachable'
  | 'malformed_response'
  | 'validation_schema'
  | 'auth_required'
  | 'version_mismatch'
  | 'environment_mismatch'
  | 'conflict'
  | 'rate_limited'
  | 'server_error';

export interface ScoreSubmissionFailureEvidence {
  correlationId: string;
  endpointPath: string;
  httpStatus: number | null;
  responseContentType: string | null;
  responseSnippet: string | null;
  errorCategory: SyncFailureCategory;
  errorCode: string;
  message: string;
  validationIssues: FieldValidationIssue[];
  clientBuildId: string;
  clientApiVersion: string;
  serverBuildId: string | null;
  serverApiVersion: string | null;
  environment: string;
  timestampIso: string;
  redactedPayload: Record<string, unknown>;
}

export interface ScoreSubmissionContractValidationResult {
  valid: boolean;
  issues: FieldValidationIssue[];
  normalized?: CanonicalScoreSubmissionRequest;
}

export function createCorrelationId(prefix = 'cor'): string {
  const safePrefix = prefix.replace(/[^a-zA-Z0-9]/g, '').slice(0, 8) || 'cor';
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${safePrefix}_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
  }
  return `${safePrefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

function isValidCalendarDateString(value: string): boolean {
  if (!SCORE_SUBMISSION_LIMITS.isoDatePattern.test(value)) return false;
  const [yearStr, monthStr, dayStr] = value.split('-');
  const year = Number(yearStr);
  const month = Number(monthStr);
  const day = Number(dayStr);
  if (year < SCORE_SUBMISSION_LIMITS.minYear || year > SCORE_SUBMISSION_LIMITS.maxYear) {
    return false;
  }
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return (
    parsed.getUTCFullYear() === year &&
    parsed.getUTCMonth() === month - 1 &&
    parsed.getUTCDate() === day
  );
}

function isValidIsoTimestampString(value: string): boolean {
  if (!SCORE_SUBMISSION_LIMITS.isoTimestampPattern.test(value)) return false;
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) return false;
  const year = new Date(ms).getUTCFullYear();
  return year >= SCORE_SUBMISSION_LIMITS.minYear && year <= SCORE_SUBMISSION_LIMITS.maxYear;
}

/**
 * Validates an incoming `submit_score` payload against the canonical v2.6 contract.
 * Reports exact `{ field, constraint, code, message }` entries without leaking sensitive values.
 */
export function validateScoreSubmissionRequest(
  rawInput: unknown
): ScoreSubmissionContractValidationResult {
  const issues: FieldValidationIssue[] = [];

  if (!rawInput || typeof rawInput !== 'object' || Array.isArray(rawInput)) {
    return {
      valid: false,
      issues: [
        {
          field: 'body',
          constraint: 'must be a JSON object',
          code: 'INVALID_BODY',
          message: 'Score submission payload must be a valid JSON object.',
        },
      ],
    };
  }

  const body = rawInput as Record<string, unknown>;

  // 1. schemaVersion (optional for legacy compatibility; strict allowlist when provided)
  let schemaVersion: ScoreSubmissionSchemaVersion = SCORE_SUBMISSION_SCHEMA_VERSION;
  if (body.schemaVersion !== undefined) {
    if (body.schemaVersion === null || typeof body.schemaVersion !== 'string') {
      issues.push({
        field: 'schemaVersion',
        constraint: `string in [${SUPPORTED_SCORE_SUBMISSION_SCHEMA_VERSIONS.join(', ')}]`,
        code: 'INVALID_SCHEMA_VERSION',
        message: 'schemaVersion must be a supported version string.',
      });
    } else if (
      !(SUPPORTED_SCORE_SUBMISSION_SCHEMA_VERSIONS as readonly string[]).includes(
        body.schemaVersion
      )
    ) {
      issues.push({
        field: 'schemaVersion',
        constraint: `one of [${SUPPORTED_SCORE_SUBMISSION_SCHEMA_VERSIONS.join(', ')}]`,
        code: 'UNSUPPORTED_SCHEMA_VERSION',
        message: `Unsupported schemaVersion "${body.schemaVersion.slice(0, 32)}".`,
      });
    } else {
      schemaVersion = body.schemaVersion as ScoreSubmissionSchemaVersion;
    }
  }

  // 2. idempotencyKey (required)
  let idempotencyKey = '';
  if (body.idempotencyKey === undefined || body.idempotencyKey === null) {
    issues.push({
      field: 'idempotencyKey',
      constraint: 'required non-null string matching /^[a-zA-Z0-9_-]{4,128}$/',
      code: 'MISSING_IDEMPOTENCY_KEY',
      message: 'idempotencyKey is required.',
    });
  } else if (typeof body.idempotencyKey !== 'string') {
    issues.push({
      field: 'idempotencyKey',
      constraint: 'string matching /^[a-zA-Z0-9_-]{4,128}$/',
      code: 'INVALID_IDEMPOTENCY_KEY_TYPE',
      message: 'idempotencyKey must be a string.',
    });
  } else {
    idempotencyKey = body.idempotencyKey.trim();
    if (
      idempotencyKey.length < SCORE_SUBMISSION_LIMITS.idempotencyKeyMinLen ||
      idempotencyKey.length > SCORE_SUBMISSION_LIMITS.idempotencyKeyMaxLen
    ) {
      issues.push({
        field: 'idempotencyKey',
        constraint: `length ${SCORE_SUBMISSION_LIMITS.idempotencyKeyMinLen}..${SCORE_SUBMISSION_LIMITS.idempotencyKeyMaxLen}`,
        code: 'INVALID_IDEMPOTENCY_KEY_LENGTH',
        message: `idempotencyKey length must be between ${SCORE_SUBMISSION_LIMITS.idempotencyKeyMinLen} and ${SCORE_SUBMISSION_LIMITS.idempotencyKeyMaxLen} characters.`,
      });
    } else if (!SCORE_SUBMISSION_LIMITS.idempotencyKeyPattern.test(idempotencyKey)) {
      issues.push({
        field: 'idempotencyKey',
        constraint: 'pattern /^[a-zA-Z0-9_-]{4,128}$/',
        code: 'INVALID_IDEMPOTENCY_KEY_FORMAT',
        message: 'idempotencyKey may only contain ASCII letters, digits, underscores, and hyphens.',
      });
    }
  }

  // 3. mode (required enum)
  let mode: GameMode = 'marathon';
  if (body.mode === undefined || body.mode === null || typeof body.mode !== 'string') {
    issues.push({
      field: 'mode',
      constraint: 'required enum: marathon | sprint | ultra | zen',
      code: 'MISSING_MODE',
      message: 'mode is required and must be marathon, sprint, ultra, or zen.',
    });
  } else if (!VALID_GAME_MODES.has(body.mode as GameMode)) {
    issues.push({
      field: 'mode',
      constraint: 'enum: marathon | sprint | ultra | zen',
      code: 'INVALID_MODE_ENUM',
      message: 'mode must be one of marathon, sprint, ultra, or zen.',
    });
  } else {
    mode = body.mode as GameMode;
  }

  // 4. sessionId (optional, non-null when present)
  let sessionId: string | undefined;
  if (body.sessionId !== undefined) {
    if (body.sessionId === null || typeof body.sessionId !== 'string') {
      issues.push({
        field: 'sessionId',
        constraint: 'optional string matching /^[a-zA-Z0-9_-]{6,128}$/ (not null)',
        code: 'INVALID_SESSION_ID',
        message: 'sessionId must be a valid identifier string when provided.',
      });
    } else {
      const trimmed = body.sessionId.trim();
      if (!SCORE_SUBMISSION_LIMITS.sessionIdPattern.test(trimmed)) {
        issues.push({
          field: 'sessionId',
          constraint: 'pattern /^[a-zA-Z0-9_-]{6,128}$/',
          code: 'INVALID_SESSION_ID_FORMAT',
          message: 'sessionId must be 6–128 alphanumeric, underscore, or hyphen characters.',
        });
      } else {
        sessionId = trimmed;
      }
    }
  }

  // 5. nonce (optional, non-null when present)
  let nonce: string | undefined;
  if (body.nonce !== undefined) {
    if (body.nonce === null || typeof body.nonce !== 'string') {
      issues.push({
        field: 'nonce',
        constraint: 'optional string matching /^[a-zA-Z0-9_-]{8,128}$/ (not null)',
        code: 'INVALID_NONCE',
        message: 'nonce must be a valid string when provided.',
      });
    } else {
      const trimmed = body.nonce.trim();
      if (!SCORE_SUBMISSION_LIMITS.noncePattern.test(trimmed)) {
        issues.push({
          field: 'nonce',
          constraint: 'pattern /^[a-zA-Z0-9_-]{8,128}$/',
          code: 'INVALID_NONCE_FORMAT',
          message: 'nonce must be 8–128 alphanumeric, underscore, or hyphen characters.',
        });
      } else {
        nonce = trimmed;
      }
    }
  }

  // 6. Optional verificationSignature (hex-64 format check when present)
  let verificationSignature: string | undefined;
  if (body.verificationSignature !== undefined) {
    if (
      body.verificationSignature === null ||
      typeof body.verificationSignature !== 'string' ||
      !SCORE_SUBMISSION_LIMITS.signaturePattern.test(body.verificationSignature)
    ) {
      issues.push({
        field: 'verificationSignature',
        constraint: '64-character lowercase hex SHA-256 signature (/^[a-f0-9]{64}$/)',
        code: 'INVALID_SIGNATURE_FORMAT',
        message: 'verificationSignature must be a 64-character lowercase hex string.',
      });
    } else {
      verificationSignature = body.verificationSignature;
    }
  }

  // 7. Numeric bounds: claimedScore, claimedLines, claimedLevel, elapsedMs, piecesDropped
  const checkNumeric = (
    field: string,
    required: boolean,
    min: number,
    max: number,
    fallback: number
  ): number => {
    const val = body[field];
    if (val === undefined) {
      if (required) {
        issues.push({
          field,
          constraint: `required finite number in [${min}, ${max}]`,
          code: `MISSING_${field.toUpperCase()}`,
          message: `${field} is required.`,
        });
      }
      return fallback;
    }
    if (val === null || typeof val !== 'number' || !Number.isFinite(val)) {
      issues.push({
        field,
        constraint: `finite number in [${min}, ${max}] (not null/NaN)`,
        code: `INVALID_${field.toUpperCase()}_TYPE`,
        message: `${field} must be a finite number.`,
      });
      return fallback;
    }
    const rounded = Math.round(val);
    if (rounded < min || rounded > max) {
      issues.push({
        field,
        constraint: `integer in [${min}, ${max}]`,
        code: `OUT_OF_RANGE_${field.toUpperCase()}`,
        message: `${field} must be between ${min} and ${max}.`,
      });
      return fallback;
    }
    return rounded;
  };

  const claimedScore = checkNumeric('claimedScore', true, 0, SCORE_SUBMISSION_LIMITS.maxScore, 0);
  const claimedLines = checkNumeric('claimedLines', true, 0, SCORE_SUBMISSION_LIMITS.maxLines, 0);
  const claimedLevel = checkNumeric(
    'claimedLevel',
    false,
    SCORE_SUBMISSION_LIMITS.minLevel,
    SCORE_SUBMISSION_LIMITS.maxLevel,
    1
  );
  const elapsedMs = checkNumeric('elapsedMs', true, 0, SCORE_SUBMISSION_LIMITS.maxElapsedMs, 0);
  const piecesDropped = checkNumeric(
    'piecesDropped',
    false,
    0,
    SCORE_SUBMISSION_LIMITS.maxPiecesDropped,
    0
  );

  // 8. playerName (optional string, bounded, no control chars)
  let playerName = 'Arcade Player';
  if (body.playerName !== undefined) {
    if (body.playerName === null || typeof body.playerName !== 'string') {
      issues.push({
        field: 'playerName',
        constraint: `string length 1..${SCORE_SUBMISSION_LIMITS.playerNameMaxLen} without control characters`,
        code: 'INVALID_PLAYER_NAME_TYPE',
        message: 'playerName must be a string.',
      });
    } else {
      const trimmed = body.playerName.trim();
      if (trimmed.length === 0 || trimmed.length > SCORE_SUBMISSION_LIMITS.playerNameMaxLen) {
        issues.push({
          field: 'playerName',
          constraint: `length 1..${SCORE_SUBMISSION_LIMITS.playerNameMaxLen}`,
          code: 'INVALID_PLAYER_NAME_LENGTH',
          message: `playerName must be between 1 and ${SCORE_SUBMISSION_LIMITS.playerNameMaxLen} characters.`,
        });
      } else if (CONTROL_CHAR_REGEX.test(trimmed)) {
        issues.push({
          field: 'playerName',
          constraint: 'must not contain ASCII control characters',
          code: 'INVALID_PLAYER_NAME_CHARS',
          message: 'playerName contains disallowed control characters.',
        });
      } else {
        playerName = trimmed;
      }
    }
  }

  // 9. avatar (optional string, length <= 2500, no control chars)
  let avatar = 'preset:ninja';
  if (body.avatar !== undefined) {
    if (body.avatar === null || typeof body.avatar !== 'string') {
      issues.push({
        field: 'avatar',
        constraint: `string length 1..${SCORE_SUBMISSION_LIMITS.avatarMaxLen}`,
        code: 'INVALID_AVATAR_TYPE',
        message: 'avatar must be a string.',
      });
    } else {
      const trimmed = body.avatar.trim();
      if (trimmed.length === 0 || trimmed.length > SCORE_SUBMISSION_LIMITS.avatarMaxLen) {
        issues.push({
          field: 'avatar',
          constraint: `length 1..${SCORE_SUBMISSION_LIMITS.avatarMaxLen}`,
          code: 'INVALID_AVATAR_LENGTH',
          message: `avatar must be between 1 and ${SCORE_SUBMISSION_LIMITS.avatarMaxLen} characters.`,
        });
      } else if (CONTROL_CHAR_REGEX.test(trimmed)) {
        issues.push({
          field: 'avatar',
          constraint: 'must not contain ASCII control characters',
          code: 'INVALID_AVATAR_CHARS',
          message: 'avatar contains disallowed control characters.',
        });
      } else {
        avatar = trimmed;
      }
    }
  }

  // 10. date (optional; when present must be valid YYYY-MM-DD or valid ISO-8601 timestamp)
  let date = new Date().toISOString().slice(0, 10);
  if (body.date !== undefined) {
    if (body.date === null || typeof body.date !== 'string') {
      issues.push({
        field: 'date',
        constraint: 'YYYY-MM-DD calendar date or ISO-8601 UTC timestamp',
        code: 'INVALID_DATE_TYPE',
        message: 'date must be a valid YYYY-MM-DD or ISO-8601 timestamp string.',
      });
    } else {
      const trimmed = body.date.trim();
      if (isValidCalendarDateString(trimmed)) {
        date = trimmed;
      } else if (isValidIsoTimestampString(trimmed)) {
        date = new Date(trimmed).toISOString().slice(0, 10);
      } else {
        issues.push({
          field: 'date',
          constraint: 'YYYY-MM-DD calendar date (2020–2100) or valid ISO-8601 timestamp',
          code: 'INVALID_DATE_FORMAT',
          message: 'date must be a valid YYYY-MM-DD or ISO-8601 timestamp string.',
        });
      }
    }
  }

  // 11. clientSubmittedAt (optional ISO-8601 timestamp)
  let clientSubmittedAt: string | undefined;
  if (body.clientSubmittedAt !== undefined) {
    if (
      body.clientSubmittedAt === null ||
      typeof body.clientSubmittedAt !== 'string' ||
      !isValidIsoTimestampString(body.clientSubmittedAt.trim())
    ) {
      issues.push({
        field: 'clientSubmittedAt',
        constraint: 'ISO-8601 timestamp (YYYY-MM-DDTHH:mm:ss(.sss)?Z, year 2020–2100)',
        code: 'INVALID_TIMESTAMP_FORMAT',
        message: 'clientSubmittedAt must be a valid ISO-8601 timestamp.',
      });
    } else {
      clientSubmittedAt = body.clientSubmittedAt.trim();
    }
  }

  // 12. Optional clientBuildId
  let clientBuildId: string | undefined;
  if (body.clientBuildId !== undefined) {
    if (
      body.clientBuildId === null ||
      typeof body.clientBuildId !== 'string' ||
      body.clientBuildId.trim().length > 64 ||
      CONTROL_CHAR_REGEX.test(body.clientBuildId)
    ) {
      issues.push({
        field: 'clientBuildId',
        constraint: 'string length 1..64 without control characters',
        code: 'INVALID_CLIENT_BUILD_ID',
        message: 'clientBuildId must be a valid short string.',
      });
    } else if (body.clientBuildId.trim().length > 0) {
      clientBuildId = body.clientBuildId.trim();
    }
  }

  // 13. Boolean flags (optional; reject non-booleans like null/string)
  const checkOptionalBool = (field: string, defaultVal: boolean): boolean => {
    const val = body[field];
    if (val === undefined) return defaultVal;
    if (typeof val !== 'boolean') {
      issues.push({
        field,
        constraint: 'boolean',
        code: `INVALID_${field.toUpperCase()}_TYPE`,
        message: `${field} must be a boolean.`,
      });
      return defaultVal;
    }
    return val;
  };
  const isVictory = checkOptionalBool('isVictory', false);
  const claimedRevived = checkOptionalBool('claimedRevived', false);
  const offlineFallback = checkOptionalBool('offlineFallback', false);

  // 14. events array
  let events: ClearEvent[] = [];
  if (body.events !== undefined) {
    if (!Array.isArray(body.events)) {
      issues.push({
        field: 'events',
        constraint: `array (max ${SCORE_SUBMISSION_LIMITS.maxEvents} items)`,
        code: 'INVALID_EVENTS_TYPE',
        message: 'events must be an array.',
      });
    } else if (body.events.length > SCORE_SUBMISSION_LIMITS.maxEvents) {
      issues.push({
        field: 'events',
        constraint: `array length <= ${SCORE_SUBMISSION_LIMITS.maxEvents}`,
        code: 'EVENTS_TOO_LARGE',
        message: `events exceeds maximum length of ${SCORE_SUBMISSION_LIMITS.maxEvents}.`,
      });
    } else {
      events = body.events as ClearEvent[];
    }
  }

  // 15. placements array
  let placements: PiecePlacement[] | undefined;
  if (body.placements !== undefined) {
    if (!Array.isArray(body.placements)) {
      issues.push({
        field: 'placements',
        constraint: `array (max ${SCORE_SUBMISSION_LIMITS.maxPlacements} items)`,
        code: 'INVALID_PLACEMENTS_TYPE',
        message: 'placements must be an array when provided.',
      });
    } else if (body.placements.length > SCORE_SUBMISSION_LIMITS.maxPlacements) {
      issues.push({
        field: 'placements',
        constraint: `array length <= ${SCORE_SUBMISSION_LIMITS.maxPlacements}`,
        code: 'PLACEMENTS_TOO_LARGE',
        message: `placements exceeds maximum length of ${SCORE_SUBMISSION_LIMITS.maxPlacements}.`,
      });
    } else {
      for (let i = 0; i < body.placements.length; i += 1) {
        const p = body.placements[i] as Record<string, unknown> | null;
        if (!p || typeof p !== 'object') {
          issues.push({
            field: `placements[${i}]`,
            constraint: 'placement object',
            code: 'INVALID_PLACEMENT_ENTRY',
            message: `placements[${i}] must be an object.`,
          });
          break;
        }
        if (!VALID_PIECE_TYPES.has(p.pieceType as TetrominoType)) {
          issues.push({
            field: `placements[${i}].pieceType`,
            constraint: 'enum: I | J | L | O | S | T | Z',
            code: 'INVALID_PIECE_TYPE',
            message: `placements[${i}].pieceType must be a valid tetromino piece.`,
          });
          break;
        }
        if (!VALID_ROTATIONS.has(p.rotation as Rotation)) {
          issues.push({
            field: `placements[${i}].rotation`,
            constraint: 'integer enum: 0 | 1 | 2 | 3',
            code: 'INVALID_ROTATION',
            message: `placements[${i}].rotation must be 0, 1, 2, or 3.`,
          });
          break;
        }
      }
      placements = body.placements as PiecePlacement[];
    }
  }

  // 16. slowMotionEvents array
  let slowMotionEvents: SlowMotionEvent[] | undefined;
  if (body.slowMotionEvents !== undefined) {
    if (!Array.isArray(body.slowMotionEvents)) {
      issues.push({
        field: 'slowMotionEvents',
        constraint: `array (max ${SCORE_SUBMISSION_LIMITS.maxSlowMotionEvents} items)`,
        code: 'INVALID_SLOW_MOTION_EVENTS_TYPE',
        message: 'slowMotionEvents must be an array when provided.',
      });
    } else if (body.slowMotionEvents.length > SCORE_SUBMISSION_LIMITS.maxSlowMotionEvents) {
      issues.push({
        field: 'slowMotionEvents',
        constraint: `array length <= ${SCORE_SUBMISSION_LIMITS.maxSlowMotionEvents}`,
        code: 'SLOW_MOTION_EVENTS_TOO_LARGE',
        message: `slowMotionEvents exceeds maximum length of ${SCORE_SUBMISSION_LIMITS.maxSlowMotionEvents}.`,
      });
    } else {
      slowMotionEvents = body.slowMotionEvents as SlowMotionEvent[];
    }
  }

  // 17. v2.7 boostEvents & rescueBrickEvents arrays (optional, bounded)
  let boostEvents: BoostActivationEvent[] | undefined;
  if (body.boostEvents !== undefined) {
    if (!Array.isArray(body.boostEvents) || body.boostEvents.length > 50) {
      issues.push({
        field: 'boostEvents',
        constraint: 'array (max 50 items)',
        code: 'INVALID_BOOST_EVENTS',
        message: 'boostEvents must be a bounded array when provided.',
      });
    } else {
      boostEvents = body.boostEvents as BoostActivationEvent[];
    }
  }

  let rescueBrickEvents: RescueBrickEvent[] | undefined;
  if (body.rescueBrickEvents !== undefined) {
    if (!Array.isArray(body.rescueBrickEvents) || body.rescueBrickEvents.length > 20) {
      issues.push({
        field: 'rescueBrickEvents',
        constraint: 'array (max 20 items)',
        code: 'INVALID_RESCUE_BRICK_EVENTS',
        message: 'rescueBrickEvents must be a bounded array when provided.',
      });
    } else {
      rescueBrickEvents = body.rescueBrickEvents as RescueBrickEvent[];
    }
  }

  const claimedConsecutiveBonus =
    body.claimedConsecutiveBonus !== undefined
      ? checkNumeric('claimedConsecutiveBonus', false, 0, SCORE_SUBMISSION_LIMITS.maxScore, 0)
      : undefined;
  const claimedMaxQuadStreak =
    body.claimedMaxQuadStreak !== undefined
      ? checkNumeric('claimedMaxQuadStreak', false, 0, 1000, 0)
      : undefined;
  const claimedMaxTripleStreak =
    body.claimedMaxTripleStreak !== undefined
      ? checkNumeric('claimedMaxTripleStreak', false, 0, 1000, 0)
      : undefined;

  if (issues.length > 0) {
    return { valid: false, issues };
  }

  return {
    valid: true,
    issues: [],
    normalized: {
      schemaVersion,
      idempotencyKey,
      sessionId,
      nonce,
      mode,
      claimedScore,
      claimedLines,
      claimedLevel,
      elapsedMs,
      piecesDropped,
      playerName,
      avatar,
      date,
      events,
      placements,
      slowMotionEvents,
      boostEvents,
      rescueBrickEvents,
      claimedConsecutiveBonus,
      claimedMaxQuadStreak,
      claimedMaxTripleStreak,
      claimedRevived,
      isVictory,
      offlineFallback,
      clientSubmittedAt,
      clientBuildId,
      verificationSignature,
    },
  };
}

/**
 * Safely adapts a legacy queued `submit_score` record to the canonical v2.6 request shape
 * (DEV-080 / AT-SYNC-003).
 *
 * Preservation guarantees (PO-014 / DEV-085):
 * - NEVER alters `claimedScore`, `claimedLines`, `claimedLevel`, `elapsedMs`, `mode`,
 *   `sessionId`, `nonce`, or `idempotencyKey`.
 * - Only fills missing `schemaVersion`, normalizes legacy display fields (`playerName`, `avatar`,
 *   `date` string format), strips unexpected `null` on strictly optional fields (`sessionId`, `nonce`,
 *   `placements`, `slowMotionEvents`), and defaults missing optional `events` array to `[]`.
 */
export function adaptLegacyScoreSubmissionPayload(
  raw: Record<string, unknown>,
  fallbackIdempotencyKey?: string
): {
  adapted: Record<string, unknown>;
  migratedFields: string[];
  validation: ScoreSubmissionContractValidationResult;
} {
  const adapted: Record<string, unknown> = { ...raw };
  const migratedFields: string[] = [];

  if (adapted.schemaVersion === undefined) {
    adapted.schemaVersion = SCORE_SUBMISSION_SCHEMA_VERSION;
    migratedFields.push('schemaVersion');
  }

  if (
    (adapted.idempotencyKey === undefined || adapted.idempotencyKey === '') &&
    typeof fallbackIdempotencyKey === 'string' &&
    fallbackIdempotencyKey.trim()
  ) {
    adapted.idempotencyKey = fallbackIdempotencyKey.trim();
    migratedFields.push('idempotencyKey');
  }

  // Strip null on optional server-session fields in legacy offline-fallback records (never mutates a present string)
  if (adapted.sessionId === null || adapted.sessionId === '') {
    delete adapted.sessionId;
    migratedFields.push('sessionId');
  }
  if (adapted.nonce === null || adapted.nonce === '') {
    delete adapted.nonce;
    migratedFields.push('nonce');
  }
  if (adapted.placements === null) {
    delete adapted.placements;
    migratedFields.push('placements');
  }
  if (adapted.slowMotionEvents === null) {
    delete adapted.slowMotionEvents;
    migratedFields.push('slowMotionEvents');
  }

  // Normalize display-only playerName / avatar if missing or blank in legacy records
  if (typeof adapted.playerName !== 'string' || !adapted.playerName.trim()) {
    adapted.playerName = 'Arcade Player';
    migratedFields.push('playerName');
  } else {
    const cleaned = adapted.playerName.replace(CONTROL_CHAR_REGEX, '').trim().slice(0, 30);
    if (cleaned !== adapted.playerName) {
      adapted.playerName = cleaned || 'Arcade Player';
      migratedFields.push('playerName');
    }
  }

  if (typeof adapted.avatar !== 'string' || !adapted.avatar.trim()) {
    adapted.avatar = 'preset:ninja';
    migratedFields.push('avatar');
  } else if (adapted.avatar.length > SCORE_SUBMISSION_LIMITS.avatarMaxLen) {
    adapted.avatar = 'preset:ninja';
    migratedFields.push('avatar');
  }

  // Normalize legacy locale date strings (e.g. "12/09/2026" or ISO timestamp) to YYYY-MM-DD
  if (typeof adapted.date === 'string') {
    const trimmedDate = adapted.date.trim();
    if (!isValidCalendarDateString(trimmedDate)) {
      const parsedMs = Date.parse(trimmedDate);
      if (Number.isFinite(parsedMs)) {
        adapted.date = new Date(parsedMs).toISOString().slice(0, 10);
        migratedFields.push('date');
      }
    }
  } else if (adapted.date === undefined || adapted.date === null) {
    adapted.date = new Date().toISOString().slice(0, 10);
    migratedFields.push('date');
  }

  if (adapted.events === undefined || adapted.events === null) {
    adapted.events = [];
    migratedFields.push('events');
  }

  if (adapted.isVictory === undefined || adapted.isVictory === null) {
    adapted.isVictory = false;
    migratedFields.push('isVictory');
  }

  if (adapted.claimedRevived === undefined || adapted.claimedRevived === null) {
    adapted.claimedRevived = false;
    migratedFields.push('claimedRevived');
  }

  const validation = validateScoreSubmissionRequest(adapted);
  return { adapted, migratedFields, validation };
}

const SENSITIVE_KEY_PATTERN =
  /token|secret|password|authorization|cookie|signing|key|email|nonce|credential|bearer/i;

/**
 * Produces a privacy-safe, non-secret summary of a `submit_score` payload for logs and
 * failure diagnostics (DEV-077, OPS-001). Never retains tokens, secrets, nonces, emails,
 * or raw placement transcripts.
 */
export function redactSubmissionPayload(payload: unknown): Record<string, unknown> {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return { type: typeof payload };
  }
  const src = payload as Record<string, unknown>;
  const out: Record<string, unknown> = {};

  for (const [k, v] of Object.entries(src)) {
    if (k === 'idempotencyKey') {
      out[k] = typeof v === 'string' ? v.slice(0, 48) : '[non-string]';
      continue;
    }
    if (SENSITIVE_KEY_PATTERN.test(k)) {
      out[k] = '[REDACTED]';
      continue;
    }
    if (k === 'placements' && Array.isArray(v)) {
      out.placementsCount = v.length;
      continue;
    }
    if (k === 'events' && Array.isArray(v)) {
      out.eventsCount = v.length;
      continue;
    }
    if (k === 'slowMotionEvents' && Array.isArray(v)) {
      out.slowMotionEventsCount = v.length;
      continue;
    }
    if (k === 'boostEvents' && Array.isArray(v)) {
      out.boostEventsCount = v.length;
      continue;
    }
    if (k === 'rescueBrickEvents' && Array.isArray(v)) {
      out.rescueBrickEventsCount = v.length;
      continue;
    }
    if (k === 'playerName') {
      out.playerNameLength = typeof v === 'string' ? v.length : 0;
      continue;
    }
    if (k === 'avatar') {
      out.avatarKind =
        typeof v === 'string' ? (v.includes(':') ? v.split(':')[0] : 'custom') : typeof v;
      continue;
    }
    if (typeof v === 'string') {
      out[k] = v.length > 64 ? `${v.slice(0, 64)}…(len:${v.length})` : v;
    } else if (typeof v === 'number' || typeof v === 'boolean' || v === null) {
      out[k] = v;
    } else if (Array.isArray(v)) {
      out[k] = `[Array(${v.length})]`;
    } else if (typeof v === 'object') {
      out[k] = '[Object]';
    }
  }

  return out;
}

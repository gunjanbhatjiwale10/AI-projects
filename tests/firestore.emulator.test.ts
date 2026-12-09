/**
 * Blocato® Arcade - Executable Firebase Firestore Emulator Security Rules Suite (BR-009)
 *
 * Executed in CI via:
 *   firebase emulators:exec --only firestore --project demo-blocato-rules "bun run test:rules:emulator"
 *
 * When FIRESTORE_EMULATOR_HOST is not set (e.g. local environments without a Java JRE),
 * this suite skips cleanly so standard unit/integration tests remain runnable while CI
 * enforces live emulator verification on every push and PR.
 */

import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  deleteDoc,
  doc,
  getDoc,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
} from 'firebase/firestore';

const emulatorHostRaw = process.env.FIRESTORE_EMULATOR_HOST || '';
const hasEmulator = emulatorHostRaw.length > 0;

function parseEmulatorHost(raw: string): { host: string; port: number } {
  const [host, portStr] = raw.split(':');
  return {
    host: host || '127.0.0.1',
    port: parseInt(portStr || '8080', 10) || 8080,
  };
}

describe.skipIf(!hasEmulator)('BR-009: Live Firebase Firestore Emulator Security Rules Suite', () => {
  let testEnv: RulesTestEnvironment;

  beforeAll(async () => {
    const { host, port } = parseEmulatorHost(emulatorHostRaw);
    const rules = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');
    testEnv = await initializeTestEnvironment({
      projectId: 'demo-blocato-rules',
      firestore: { host, port, rules },
    });
  });

  beforeEach(async () => {
    await testEnv.clearFirestore();
  });

  afterAll(async () => {
    if (testEnv) {
      await testEnv.cleanup();
    }
  });

  function verifiedContext(uid: string, email: string) {
    return testEnv.authenticatedContext(uid, {
      email,
      email_verified: true,
    });
  }

  function unverifiedContext(uid: string, email: string) {
    return testEnv.authenticatedContext(uid, {
      email,
      email_verified: false,
    });
  }

  async function seedUserDoc(uid: string, overrides?: Record<string, unknown>) {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'users', uid), {
        uid,
        email: `${uid}@example.com`,
        provider: 'google',
        role: 'player',
        accountStatus: 'active',
        termsAcceptedAt: '2026-04-01T00:00:00.000Z',
        guestMigrated: false,
        createdAt: Timestamp.now(),
        updatedAt: Timestamp.now(),
        ...overrides,
      });
    });
  }

  it('SEC-A12: denies cross-user reads and writes on private /users and /users/{uid}/private/*', async () => {
    await seedUserDoc('user_a');
    await seedUserDoc('user_b');

    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'users', 'user_b', 'private', 'cricketPreferences'), {
        userId: 'user_b',
        kind: 'cricketPreferences',
        version: 1,
        data: { countryCode: 'IN', followedTeams: ['india'] },
        updatedAt: Timestamp.now(),
      });
    });

    const userA = verifiedContext('user_a', 'a@example.com').firestore();
    const userB = verifiedContext('user_b', 'b@example.com').firestore();

    // User A cannot read User B's account or private cricket preferences
    await assertFails(getDoc(doc(userA, 'users', 'user_b')));
    await assertFails(getDoc(doc(userA, 'users', 'user_b', 'private', 'cricketPreferences')));
    await assertFails(
      setDoc(doc(userA, 'users', 'user_b', 'private', 'settings'), {
        userId: 'user_b',
        kind: 'settings',
        version: 1,
        data: { theme: 'neon' },
        updatedAt: serverTimestamp(),
      })
    );

    // Owner User B can read and update their own cricketPreferences
    await assertSucceeds(getDoc(doc(userB, 'users', 'user_b', 'private', 'cricketPreferences')));
    await assertSucceeds(
      updateDoc(doc(userB, 'users', 'user_b', 'private', 'cricketPreferences'), {
        version: 2,
        data: { countryCode: 'IN', followedTeams: ['india', 'csk'] },
        updatedAt: serverTimestamp(),
      })
    );
  });

  it('SEC-A10: denies self-assigned admin role on create or update', async () => {
    const userA = verifiedContext('user_a', 'a@example.com').firestore();

    // Cannot create account with role: 'admin'
    await assertFails(
      setDoc(doc(userA, 'users', 'user_a'), {
        uid: 'user_a',
        email: 'a@example.com',
        provider: 'google',
        role: 'admin',
        accountStatus: 'active',
        termsAcceptedAt: '2026-04-01T00:00:00.000Z',
        guestMigrated: false,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );

    // Create legitimate player account
    await assertSucceeds(
      setDoc(doc(userA, 'users', 'user_a'), {
        uid: 'user_a',
        email: 'a@example.com',
        provider: 'google',
        role: 'player',
        accountStatus: 'active',
        termsAcceptedAt: '2026-04-01T00:00:00.000Z',
        guestMigrated: false,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );

    // Cannot escalate own role to 'admin'
    await assertFails(
      updateDoc(doc(userA, 'users', 'user_a'), {
        role: 'admin',
        updatedAt: serverTimestamp(),
      })
    );
  });

  it('enforces email_verified requirement and serverTimestamp validation', async () => {
    const unverified = unverifiedContext('user_unv', 'u@example.com').firestore();
    await assertFails(
      setDoc(doc(unverified, 'users', 'user_unv'), {
        uid: 'user_unv',
        email: 'u@example.com',
        provider: 'email',
        role: 'player',
        accountStatus: 'active',
        termsAcceptedAt: '2026-04-01T00:00:00.000Z',
        guestMigrated: false,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );

    // Verified user forging client-chosen createdAt timestamp (not request.time) is denied
    const verified = verifiedContext('user_ts', 'ts@example.com').firestore();
    await assertFails(
      setDoc(doc(verified, 'users', 'user_ts'), {
        uid: 'user_ts',
        email: 'ts@example.com',
        provider: 'google',
        role: 'player',
        accountStatus: 'active',
        termsAcceptedAt: '2026-04-01T00:00:00.000Z',
        guestMigrated: false,
        createdAt: Timestamp.fromMillis(1_600_000_000_000),
        updatedAt: serverTimestamp(),
      })
    );
  });

  it('enforces migration immutability and deleted-account lockout', async () => {
    await seedUserDoc('user_mig');
    const userMig = verifiedContext('user_mig', 'mig@example.com').firestore();

    await assertSucceeds(
      setDoc(doc(userMig, 'users', 'user_mig', 'migrations', 'mig_key_1'), {
        userId: 'user_mig',
        migrationKey: 'mig_key_1',
        migratedScoreCount: 2,
        migratedSettings: true,
        migratedProfile: true,
        createdAt: serverTimestamp(),
      })
    );

    // Migrations cannot be updated or deleted by client
    await assertFails(
      updateDoc(doc(userMig, 'users', 'user_mig', 'migrations', 'mig_key_1'), {
        migratedScoreCount: 99,
      })
    );
    await assertFails(deleteDoc(doc(userMig, 'users', 'user_mig', 'migrations', 'mig_key_1')));

    // Deleted account lockout: once accountStatus == 'deleted', client cannot reactivate or mutate
    await seedUserDoc('user_del', { accountStatus: 'deleted' });
    const userDel = verifiedContext('user_del', 'del@example.com').firestore();
    await assertFails(
      updateDoc(doc(userDel, 'users', 'user_del'), {
        accountStatus: 'active',
        updatedAt: serverTimestamp(),
      })
    );
    await assertFails(
      setDoc(doc(userDel, 'profiles', 'user_del'), {
        userId: 'user_del',
        displayName: 'Ghost',
        avatar: 'preset:ninja',
        title: 'Novice',
        badges: [],
        xp: 0,
        version: 1,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );
  });

  it('denies invalid score signatures, Zen official verified scores, and score mutation/deletion by client', async () => {
    await seedUserDoc('user_score');
    const userScore = verifiedContext('user_score', 'score@example.com').firestore();

    // Invalid non-64-hex verification signature denied
    await assertFails(
      setDoc(doc(userScore, 'scores', 'score_bad_sig'), {
        userId: 'user_score',
        playerName: 'Player1',
        avatar: 'preset:ninja',
        mode: 'marathon',
        verifiedScore: 1000,
        lines: 4,
        level: 1,
        elapsedMs: 12000,
        validationStatus: 'verified',
        reasonCodes: [],
        sessionId: 'score_bad_sig',
        verificationSignature: 'not_a_64_hex_sig',
        rulesetVersion: 'line-wipe-v1',
        date: '2026-04-01',
        createdAt: serverTimestamp(),
      })
    );

    // Zen mode cannot be persisted as validationStatus == 'verified'
    await assertFails(
      setDoc(doc(userScore, 'scores', 'score_zen_verified'), {
        userId: 'user_score',
        playerName: 'Player1',
        avatar: 'preset:ninja',
        mode: 'zen',
        verifiedScore: 1000,
        lines: 4,
        level: 1,
        elapsedMs: 12000,
        validationStatus: 'verified',
        reasonCodes: [],
        sessionId: 'score_zen_verified',
        verificationSignature: 'a'.repeat(64),
        rulesetVersion: 'line-wipe-v1',
        date: '2026-04-01',
        createdAt: serverTimestamp(),
      })
    );

    // Seed an existing score and prove client cannot mutate or delete it
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'scores', 'score_existing'), {
        userId: 'user_score',
        playerName: 'Player1',
        avatar: 'preset:ninja',
        mode: 'marathon',
        verifiedScore: 400,
        lines: 4,
        level: 1,
        elapsedMs: 10000,
        validationStatus: 'verified',
        reasonCodes: [],
        sessionId: 'score_existing',
        verificationSignature: 'b'.repeat(64),
        rulesetVersion: 'line-wipe-v1',
        date: '2026-04-01',
        createdAt: Timestamp.now(),
      });
    });

    await assertFails(
      updateDoc(doc(userScore, 'scores', 'score_existing'), { verifiedScore: 999999 })
    );
    await assertFails(deleteDoc(doc(userScore, 'scores', 'score_existing')));
  });

  it('SEC-A01 (DEV-011): denies direct client creation of official verified score even with a fabricated 64-hex signature', async () => {
    await seedUserDoc('user_forger');
    const userForger = verifiedContext('user_forger', 'forger@example.com').firestore();

    await assertFails(
      setDoc(doc(userForger, 'scores', 'score_forged_verified'), {
        userId: 'user_forger',
        playerName: 'Forger',
        avatar: 'preset:ninja',
        mode: 'marathon',
        verifiedScore: 99999,
        lines: 40,
        level: 5,
        elapsedMs: 60000,
        validationStatus: 'verified',
        reasonCodes: [],
        sessionId: 'score_forged_verified',
        verificationSignature: 'c'.repeat(64),
        rulesetVersion: 'line-wipe-v1',
        date: '2026-04-01',
        createdAt: serverTimestamp(),
      })
    );

    // Legacy local_migrated guest history remains explicitly permitted for owner migration only
    await assertSucceeds(
      setDoc(doc(userForger, 'scores', 'score_guest_mig'), {
        userId: 'user_forger',
        playerName: 'Forger',
        avatar: 'preset:ninja',
        mode: 'marathon',
        verifiedScore: 1200,
        lines: 10,
        level: 2,
        elapsedMs: 45000,
        validationStatus: 'local_migrated',
        reasonCodes: ['GUEST_LOCAL_MIGRATION'],
        sessionId: 'score_guest_mig',
        verificationSignature: 'guest_migrated',
        rulesetVersion: 'line-wipe-v1',
        date: '2026-04-01',
        createdAt: serverTimestamp(),
      })
    );
  });

  it('SEC-A03 (DEV-013): denies direct client XP increase or badge append on /profiles/{uid}', async () => {
    await seedUserDoc('user_prog');
    const userProg = verifiedContext('user_prog', 'prog@example.com').firestore();

    // Creating a profile with non-zero client XP is denied
    await assertFails(
      setDoc(doc(userProg, 'profiles', 'user_prog'), {
        userId: 'user_prog',
        displayName: 'PlayerProg',
        avatar: 'preset:ninja',
        title: 'Novice',
        badges: [],
        xp: 5000,
        version: 1,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );

    // Creating a clean profile with xp: 0 and empty badges succeeds
    await assertSucceeds(
      setDoc(doc(userProg, 'profiles', 'user_prog'), {
        userId: 'user_prog',
        displayName: 'PlayerProg',
        avatar: 'preset:ninja',
        title: 'Novice',
        badges: [],
        xp: 0,
        version: 1,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );

    // Updating editable display fields succeeds
    await assertSucceeds(
      updateDoc(doc(userProg, 'profiles', 'user_prog'), {
        displayName: 'PlayerProgRenamed',
        title: 'Block Tactician',
        version: 2,
        updatedAt: serverTimestamp(),
      })
    );

    // Directly increasing XP or appending badges is denied
    await assertFails(
      updateDoc(doc(userProg, 'profiles', 'user_prog'), {
        xp: 9999,
        version: 3,
        updatedAt: serverTimestamp(),
      })
    );
    await assertFails(
      updateDoc(doc(userProg, 'profiles', 'user_prog'), {
        badges: ['forged_badge'],
        version: 3,
        updatedAt: serverTimestamp(),
      })
    );
  });
});

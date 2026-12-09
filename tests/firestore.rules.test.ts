import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Security Rules Structural & Dirty Dozen Invariant Verification (Phase 0 TDD)
 * Validates that firestore.rules strictly enforces all 8 Pillars & Dirty Dozen blocks
 * without leaving any collection or blueprint entity unprotected.
 */
describe('Firestore Security Rules Hardening & Dirty Dozen Audit', () => {
  const rulesText = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');
  const blueprint = JSON.parse(
    fs.readFileSync(path.resolve(process.cwd(), 'firebase-blueprint.json'), 'utf8')
  );

  it('uses rules_version 2 and enforces default-deny safety net', () => {
    expect(rulesText).toContain("rules_version = '2';");
    expect(rulesText).toMatch(/match \/\{document=\*\*\}\s*\{\s*allow read, write: if false;/);
  });

  it('declares match blocks for every top-level and subcollection path in firebase-blueprint.json', () => {
    expect(Object.keys(blueprint.firestore)).toEqual(
      expect.arrayContaining([
        '/users/{userId}',
        '/users/{userId}/private/{docId}',
        '/users/{userId}/migrations/{migrationId}',
        '/profiles/{userId}',
        '/scores/{scoreId}',
        '/admins/{userId}',
      ])
    );

    expect(rulesText).toContain('match /users/{userId}');
    expect(rulesText).toContain('match /private/{docId}');
    expect(rulesText).toContain('match /migrations/{migrationId}');
    expect(rulesText).toContain('match /profiles/{userId}');
    expect(rulesText).toContain('match /scores/{scoreId}');
    expect(rulesText).toContain('match /admins/{userId}');
  });

  it('blocks PII leakage, self-assigned admin roles, and unverified admin email spoofing', () => {
    // Users collection forbids list queries and restricts get to owner or admin
    expect(rulesText).toMatch(/match \/users\/\{userId\}[\s\S]*?allow list: if false;/);
    // Role must be 'player' on create
    expect(rulesText).toContain("incoming().role == 'player'");
    // Email verification required on standard writes and admin checks
    expect(rulesText).toContain('request.auth.token.email_verified == true');
  });

  it('enforces Zen exclusion, 64-hex verification signatures, and server timestamps on scores', () => {
    expect(rulesText).toContain("(data.mode != 'zen' || data.validationStatus != 'verified')");
    expect(rulesText).toContain("data.verificationSignature.matches('^[a-f0-9]{64}$')");
    expect(rulesText).toContain('incoming().createdAt == request.time');
    expect(rulesText).toContain('incoming().updatedAt == request.time');
  });

  it('forbids get()/exists() lookups inside allow list rules (Pillar 8 Cost Guard)', () => {
    const listRuleMatch = rulesText.match(/allow list:[\s\S]*?;/g) || [];
    expect(listRuleMatch.length).toBeGreaterThan(0);
    for (const rule of listRuleMatch) {
      expect(rule).not.toMatch(/\b(get|exists)\s*\(/);
      expect(rule).not.toContain('isAdmin()');
    }
  });

  it('enforces terminal state lock on deleted user accounts and immutable migration records', () => {
    expect(rulesText).toContain("existing().accountStatus != 'deleted'");
    expect(rulesText).toMatch(/match \/migrations\/\{migrationId\}[\s\S]*?allow update, delete: if false;/);
  });

  it('DEV-014 / BR-007: removes hard-coded administrator email checks in favor of managed /admins/{uid}', () => {
    expect(rulesText).not.toContain('gunjan.bhatjiwale@gmail.com');
    expect(rulesText).not.toContain('isBootstrappedAdmin');
    expect(rulesText).toContain('exists(/databases/$(database)/documents/admins/$(request.auth.uid))');
  });

  it('DEV-011 / BR-002: denies direct client creation of official verified or flagged competitive scores', () => {
    expect(rulesText).toContain("incoming().validationStatus == 'local_migrated'");
    expect(rulesText).toContain("incoming().verificationSignature == 'guest_migrated'");
  });

  it('DEV-013 / BR-003: denies direct client XP and badge manipulation on /profiles/{userId}', () => {
    expect(rulesText).toContain('incoming().xp == 0');
    expect(rulesText).toContain('incoming().badges.size() == 0');
    expect(rulesText).toContain('incoming().xp == existing().xp');
    expect(rulesText).toContain('incoming().badges == existing().badges');
    expect(rulesText).not.toContain('incoming().xp >= existing().xp');
  });
});

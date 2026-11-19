/**
 * Blocato® Arcade - Server-Side Firebase Token Verification
 * Uses firebase-admin ONLY for verifyIdToken(token), which requires no IAM permissions.
 */

import { initializeApp, getApps, getApp } from 'firebase-admin/app';
import { getAuth, DecodedIdToken } from 'firebase-admin/auth';
import firebaseConfig from '../../firebase-applet-config.json';

const projectId = firebaseConfig?.projectId;
const isConfigured = Boolean(projectId && projectId !== 'remixed-project-id');

const adminApp = isConfigured
  ? getApps().length
    ? getApp()
    : initializeApp({ projectId })
  : null;

export const adminAuth = adminApp ? getAuth(adminApp) : null;

export async function verifyFirebaseIdToken(token: string): Promise<DecodedIdToken> {
  if (!adminAuth) {
    throw new Error('Authentication service is not configured.');
  }
  return adminAuth.verifyIdToken(token);
}

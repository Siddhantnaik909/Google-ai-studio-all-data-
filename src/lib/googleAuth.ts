import { getApp, getApps, initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  User,
} from 'firebase/auth';
import { doc, getDocFromServer, getFirestore } from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import { SignedInGoogleProfile } from '../types';

export const GOOGLE_IDENTITY_SCOPES = [
  'https://www.googleapis.com/auth/userinfo.email',
  'https://www.googleapis.com/auth/userinfo.profile',
  'https://www.googleapis.com/auth/drive.file',
  'https://www.googleapis.com/auth/drive.metadata.readonly',
] as const;

const app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);

// Verify Firestore connectivity on startup without throwing on intentional rule denials.
async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}
void testConnection();

// Strictly memory-only OAuth token cache. Never persisted to localStorage, sessionStorage, or IndexedDB.
let activeAccessToken: string | null = null;
const memoryTokensBySub = new Map<string, string>();
let isSigningIn = false;

export interface OAuthDiagnosticsInfo {
  projectId: string;
  authDomain: string;
  firestoreDatabaseId: string;
  oAuthClientId: string;
  currentOrigin: string;
  deployedDevOrigin: string;
  deployedSharedOrigin: string;
  firebaseRedirectHandler: string;
}

export function getOAuthDiagnosticsInfo(): OAuthDiagnosticsInfo {
  const origin =
    typeof window !== 'undefined'
      ? window.location.origin
      : 'https://ais-dev-h7r3y5qkvmdnbscvdjlx3v-513279071959.asia-southeast1.run.app';
  const cfg = firebaseConfig as typeof firebaseConfig & { firestoreDatabaseId?: string };
  return {
    projectId: firebaseConfig.projectId,
    authDomain: firebaseConfig.authDomain,
    firestoreDatabaseId: cfg.firestoreDatabaseId || '(default)',
    oAuthClientId: firebaseConfig.oAuthClientId,
    currentOrigin: origin,
    deployedDevOrigin: 'https://ais-dev-h7r3y5qkvmdnbscvdjlx3v-513279071959.asia-southeast1.run.app',
    deployedSharedOrigin: 'https://ais-pre-h7r3y5qkvmdnbscvdjlx3v-513279071959.asia-southeast1.run.app',
    firebaseRedirectHandler: `https://${firebaseConfig.authDomain}/__/auth/handler`,
  };
}

interface GoogleUserInfoResponse {
  sub?: string;
  name?: string;
  email?: string;
  picture?: string;
}

async function resolveVerifiedProfile(
  user: User,
  accessToken: string | null,
): Promise<SignedInGoogleProfile> {
  const googleProviderData = user.providerData.find((p) => p.providerId === 'google.com');
  let googleSub = googleProviderData?.uid || user.uid;
  let name = user.displayName || googleProviderData?.displayName || user.email || 'Google User';
  let email = user.email || googleProviderData?.email || '';
  let avatarUrl = user.photoURL || googleProviderData?.photoURL || '';

  if (accessToken) {
    try {
      const resp = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
        headers: {
          Authorization: `Bearer ${accessToken}`,
        },
      });
      if (resp.ok) {
        const info = (await resp.json()) as GoogleUserInfoResponse;
        if (info.sub) googleSub = info.sub;
        if (info.name) name = info.name;
        if (info.email) email = info.email;
        if (info.picture) avatarUrl = info.picture;
      }
    } catch {
      // Fallback safely to Firebase Google provider metadata when network lookup fails
    }
  }

  return {
    googleSub,
    name,
    email,
    avatarUrl,
    signedInAt: new Date().toISOString(),
  };
}

export function initGoogleAuthListener(
  onSignedIn: (profile: SignedInGoogleProfile, firebaseUser: User) => void,
  onSignedOut: () => void,
): () => void {
  return onAuthStateChanged(auth, async (user) => {
    if (user) {
      const profile = await resolveVerifiedProfile(user, activeAccessToken);
      onSignedIn(profile, user);
    } else if (!isSigningIn) {
      activeAccessToken = null;
      memoryTokensBySub.clear();
      onSignedOut();
    }
  });
}

export async function signInWithGooglePicker(): Promise<{
  profile: SignedInGoogleProfile;
  firebaseUser: User;
  accessToken: string | null;
}> {
  isSigningIn = true;
  try {
    const provider = new GoogleAuthProvider();
    for (const scope of GOOGLE_IDENTITY_SCOPES) {
      provider.addScope(scope);
    }
    provider.setCustomParameters({
      prompt: 'select_account',
    });

    const result = await signInWithPopup(auth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    const token = credential?.accessToken ?? null;
    activeAccessToken = token;

    const profile = await resolveVerifiedProfile(result.user, token);
    if (token) {
      memoryTokensBySub.set(profile.googleSub, token);
    }
    return {
      profile,
      firebaseUser: result.user,
      accessToken: token,
    };
  } catch (error) {
    const code = (error as { code?: string })?.code ?? '';
    if (code === 'auth/popup-closed-by-user') {
      throw new Error('Google sign-in popup was closed before completing.');
    }
    if (code === 'auth/popup-blocked') {
      throw new Error(
        'Sign-in popup was blocked by your browser. Allow popups for this site and try again.',
      );
    }
    if (code === 'auth/unauthorized-domain') {
      const diag = getOAuthDiagnosticsInfo();
      throw new Error(
        `Origin "${diag.currentOrigin}" is not yet in Authorized Domains for Firebase project "${diag.projectId}". Add this origin in Google Cloud / Firebase Auth settings and retry.`,
      );
    }
    throw error instanceof Error ? error : new Error('Google sign-in failed.');
  } finally {
    isSigningIn = false;
  }
}

export async function ensureGoogleDriveAccessToken(): Promise<string> {
  if (activeAccessToken) return activeAccessToken;
  const { accessToken } = await signInWithGooglePicker();
  if (!accessToken) {
    throw new Error('Google Drive permission was not granted during sign-in. Please approve Drive access in the popup and retry.');
  }
  return accessToken;
}

export async function signOutGoogleWorkspace(): Promise<void> {
  activeAccessToken = null;
  memoryTokensBySub.clear();
  await auth.signOut();
}

export function getInMemoryGoogleAccessToken(googleSub?: string): string | null {
  if (googleSub && memoryTokensBySub.has(googleSub)) {
    return memoryTokensBySub.get(googleSub) ?? null;
  }
  return activeAccessToken;
}

export function getCurrentFirebaseUser(): User | null {
  return auth.currentUser;
}

import {
  GoogleAuthProvider,
  User,
  onAuthStateChanged,
  signInAnonymously,
  signInWithPopup,
  signOut,
} from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType, testFirestoreConnection } from './config';
import { LeaderboardEntry, PlayerProfile, WeaponId } from '../game/types';

const LOCAL_PROFILE_KEY = 'dead_zone_local_profile_v1';

export function createDefaultProfile(uid: string, displayName: string, isGuest: boolean, email?: string): PlayerProfile {
  return {
    uid: uid.slice(0, 128),
    displayName: (displayName || 'Survivor').slice(0, 40),
    ...(email ? { email: email.slice(0, 120) } : {}),
    isGuest,
    coins: 60,
    totalKills: 0,
    highestWave: 0,
    bestScore: 0,
    gamesPlayed: 0,
    suppliesCollected: 0,
    unlockedWeapons: ['pistol'],
    weaponUpgrades: { pistol: 0, shotgun: 0, rifle: 0 },
    completedMissions: [],
  };
}

export function loadLocalProfile(): PlayerProfile {
  try {
    const raw = localStorage.getItem(LOCAL_PROFILE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<PlayerProfile>;
      if (parsed && typeof parsed.uid === 'string') {
        return {
          ...createDefaultProfile(parsed.uid, parsed.displayName || 'Guest Survivor', true),
          ...parsed,
          unlockedWeapons: Array.isArray(parsed.unlockedWeapons) && parsed.unlockedWeapons.length > 0
            ? (parsed.unlockedWeapons as WeaponId[])
            : ['pistol'],
          weaponUpgrades: {
            pistol: parsed.weaponUpgrades?.pistol ?? 0,
            shotgun: parsed.weaponUpgrades?.shotgun ?? 0,
            rifle: parsed.weaponUpgrades?.rifle ?? 0,
          },
          completedMissions: Array.isArray(parsed.completedMissions) ? parsed.completedMissions : [],
        };
      }
    }
  } catch {
    // Ignore parse error
  }
  const guestId = `guest_${Math.random().toString(36).slice(2, 10)}`;
  const profile = createDefaultProfile(guestId, 'Guest Survivor', true);
  saveLocalProfile(profile);
  return profile;
}

export function saveLocalProfile(profile: PlayerProfile): void {
  try {
    localStorage.setItem(LOCAL_PROFILE_KEY, JSON.stringify(profile));
  } catch {
    // Ignore storage quota errors
  }
}

export async function signInWithGoogle(): Promise<User> {
  const provider = new GoogleAuthProvider();
  const result = await signInWithPopup(auth, provider);
  return result.user;
}

export async function signInAsGuest(): Promise<{ user: User | null; fallbackLocal: boolean }> {
  try {
    const result = await signInAnonymously(auth);
    return { user: result.user, fallbackLocal: false };
  } catch (err) {
    const code = (err as { code?: string })?.code || '';
    if (code === 'auth/operation-not-allowed' || code === 'auth/admin-restricted-operation') {
      // Anonymous Auth not yet enabled in Firebase Console — run seamless local guest profile
      return { user: null, fallbackLocal: true };
    }
    throw err;
  }
}

export async function signOutAccount(): Promise<void> {
  await signOut(auth);
}

export function subscribeToAuth(callback: (user: User | null) => void): () => void {
  void testFirestoreConnection();
  return onAuthStateChanged(auth, callback);
}

function sanitizeProfilePayload(profile: PlayerProfile, uid: string) {
  const safeWeapons = Array.from(new Set(profile.unlockedWeapons)).slice(0, 10);
  if (!safeWeapons.includes('pistol')) safeWeapons.unshift('pistol');
  const safeMissions = Array.from(new Set(profile.completedMissions)).slice(0, 30);

  return {
    uid,
    displayName: (profile.displayName || 'Survivor').trim().slice(0, 40) || 'Survivor',
    ...(profile.email ? { email: profile.email.slice(0, 120) } : {}),
    isGuest: Boolean(profile.isGuest),
    coins: Math.max(0, Math.min(10000000, Math.floor(profile.coins))),
    totalKills: Math.max(0, Math.min(10000000, Math.floor(profile.totalKills))),
    highestWave: Math.max(0, Math.min(10000, Math.floor(profile.highestWave))),
    bestScore: Math.max(0, Math.min(100000000, Math.floor(profile.bestScore))),
    gamesPlayed: Math.max(0, Math.min(1000000, Math.floor(profile.gamesPlayed))),
    suppliesCollected: Math.max(0, Math.min(10000000, Math.floor(profile.suppliesCollected))),
    unlockedWeapons: safeWeapons,
    weaponUpgrades: {
      pistol: Math.max(0, Math.min(10, Math.floor(profile.weaponUpgrades?.pistol ?? 0))),
      shotgun: Math.max(0, Math.min(10, Math.floor(profile.weaponUpgrades?.shotgun ?? 0))),
      rifle: Math.max(0, Math.min(10, Math.floor(profile.weaponUpgrades?.rifle ?? 0))),
    },
    completedMissions: safeMissions,
  };
}

export async function loadOrCreateCloudProfile(user: User): Promise<PlayerProfile> {
  const path = `users/${user.uid}`;
  const docRef = doc(db, 'users', user.uid);
  try {
    const snap = await getDoc(docRef);
    if (snap.exists()) {
      const data = snap.data() as PlayerProfile;
      return {
        ...createDefaultProfile(user.uid, user.displayName || 'Survivor', user.isAnonymous, user.email || undefined),
        ...data,
        uid: user.uid,
      };
    }

    const local = loadLocalProfile();
    const initial = createDefaultProfile(
      user.uid,
      user.displayName || (user.isAnonymous ? 'Guest Survivor' : 'Survivor'),
      user.isAnonymous,
      user.email || undefined,
    );
    // Carry over local progress on first cloud sign-in
    initial.coins = Math.max(initial.coins, local.coins);
    initial.totalKills = local.totalKills;
    initial.highestWave = local.highestWave;
    initial.bestScore = local.bestScore;
    initial.gamesPlayed = local.gamesPlayed;
    initial.suppliesCollected = local.suppliesCollected;
    initial.unlockedWeapons = local.unlockedWeapons;
    initial.weaponUpgrades = local.weaponUpgrades;
    initial.completedMissions = local.completedMissions;

    const payload = sanitizeProfilePayload(initial, user.uid);
    await setDoc(docRef, {
      ...payload,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return initial;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function saveCloudProfile(profile: PlayerProfile, user: User | null): Promise<void> {
  saveLocalProfile(profile);
  if (!user) return;

  const path = `users/${user.uid}`;
  const docRef = doc(db, 'users', user.uid);
  const sanitized = sanitizeProfilePayload(profile, user.uid);
  try {
    const snap = await getDoc(docRef);
    if (!snap.exists()) {
      await setDoc(docRef, {
        ...sanitized,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(docRef, {
        displayName: sanitized.displayName,
        ...(sanitized.email ? { email: sanitized.email } : {}),
        isGuest: sanitized.isGuest,
        coins: sanitized.coins,
        totalKills: sanitized.totalKills,
        highestWave: sanitized.highestWave,
        bestScore: sanitized.bestScore,
        gamesPlayed: sanitized.gamesPlayed,
        suppliesCollected: sanitized.suppliesCollected,
        unlockedWeapons: sanitized.unlockedWeapons,
        weaponUpgrades: sanitized.weaponUpgrades,
        completedMissions: sanitized.completedMissions,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function syncLeaderboardEntry(profile: PlayerProfile, user: User | null): Promise<void> {
  if (!user) return;
  if (profile.highestWave <= 0 && profile.totalKills <= 0) return;

  const path = `leaderboard/${user.uid}`;
  const docRef = doc(db, 'leaderboard', user.uid);
  const payload = {
    uid: user.uid,
    displayName: (profile.displayName || 'Survivor').trim().slice(0, 40) || 'Survivor',
    highestWave: Math.max(0, Math.min(10000, Math.floor(profile.highestWave))),
    totalKills: Math.max(0, Math.min(10000000, Math.floor(profile.totalKills))),
    bestScore: Math.max(0, Math.min(100000000, Math.floor(profile.bestScore))),
    updatedAt: serverTimestamp(),
  };

  try {
    const snap = await getDoc(docRef);
    if (!snap.exists()) {
      await setDoc(docRef, payload);
    } else {
      await updateDoc(docRef, {
        displayName: payload.displayName,
        highestWave: payload.highestWave,
        totalKills: payload.totalKills,
        bestScore: payload.bestScore,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export function subscribeLeaderboard(
  onData: (entries: LeaderboardEntry[]) => void,
  onError?: (err: Error) => void,
): () => void {
  const path = 'leaderboard';
  const q = query(
    collection(db, path),
    orderBy('highestWave', 'desc'),
    limit(50),
  );

  return onSnapshot(
    q,
    (snapshot) => {
      const items: LeaderboardEntry[] = [];
      snapshot.forEach((docSnap) => {
        const d = docSnap.data() as LeaderboardEntry;
        items.push({
          uid: d.uid,
          displayName: d.displayName,
          highestWave: Number(d.highestWave || 0),
          totalKills: Number(d.totalKills || 0),
          bestScore: Number(d.bestScore || 0),
        });
      });
      items.sort((a, b) => {
        if (b.highestWave !== a.highestWave) return b.highestWave - a.highestWave;
        if (b.totalKills !== a.totalKills) return b.totalKills - a.totalKills;
        return b.bestScore - a.bestScore;
      });
      onData(items.slice(0, 20));
    },
    (err) => {
      if (onError) onError(err);
      try {
        handleFirestoreError(err, OperationType.LIST, path);
      } catch (logged) {
        console.warn('Leaderboard listener error:', logged);
      }
    },
  );
}

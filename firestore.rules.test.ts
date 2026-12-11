// Phase 0 Security Rules Verification Specification for Dead Zone: Survival
// Validates the Dirty Dozen adversarial payloads against firestore.rules invariants.

export interface DirtyDozenCase {
  id: number;
  name: string;
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  path: string;
  authUid: string | null;
  payload?: Record<string, unknown>;
  expected: 'PERMISSION_DENIED';
}

export const dirtyDozenCases: DirtyDozenCase[] = [
  {
    id: 1,
    name: 'Unauthenticated Profile Read',
    operation: 'get',
    path: '/users/userA',
    authUid: null,
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 2,
    name: 'Cross-User Profile Read (PII Theft)',
    operation: 'get',
    path: '/users/userA',
    authUid: 'userB',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 3,
    name: 'Users Collection Scrape',
    operation: 'list',
    path: '/users',
    authUid: 'userB',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 4,
    name: 'Identity Spoofing on Profile Create',
    operation: 'create',
    path: '/users/userB',
    authUid: 'userB',
    payload: { uid: 'userA', displayName: 'Spoofer' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 5,
    name: 'Shadow Field Injection on Profile',
    operation: 'create',
    path: '/users/userA',
    authUid: 'userA',
    payload: { uid: 'userA', displayName: 'Player', isAdmin: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 6,
    name: 'Oversized Display Name Poisoning',
    operation: 'update',
    path: '/users/userA',
    authUid: 'userA',
    payload: { displayName: 'A'.repeat(500) },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 7,
    name: 'Unbounded Weapon Array Poisoning',
    operation: 'update',
    path: '/users/userA',
    authUid: 'userA',
    payload: { unlockedWeapons: Array.from({ length: 25 }, (_, i) => `w${i}`) },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 8,
    name: 'Negative Coin Tampering',
    operation: 'update',
    path: '/users/userA',
    authUid: 'userA',
    payload: { coins: -500 },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 9,
    name: 'Spoofed Client Timestamp on Create',
    operation: 'create',
    path: '/users/userA',
    authUid: 'userA',
    payload: { createdAt: '2020-01-01T00:00:00Z' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 10,
    name: 'Immutable createdAt Mutation',
    operation: 'update',
    path: '/users/userA',
    authUid: 'userA',
    payload: { createdAt: '2025-01-01T00:00:00Z' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 11,
    name: 'Leaderboard Hijack',
    operation: 'update',
    path: '/leaderboard/userA',
    authUid: 'userB',
    payload: { highestWave: 999 },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 12,
    name: 'Leaderboard Ghost Field / PII Leak',
    operation: 'create',
    path: '/leaderboard/userA',
    authUid: 'userA',
    payload: { uid: 'userA', displayName: 'Survivor', email: 'leak@example.com' },
    expected: 'PERMISSION_DENIED',
  },
];

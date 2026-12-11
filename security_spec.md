# Dead Zone: Survival — Firestore Security Specification

## 1. Data Invariants
1. **Owner-Isolated Profiles (`/users/{userId}`)**: A `PlayerProfile` document may only be read, created, or updated by the authenticated user whose `request.auth.uid` matches `{userId}` and `data.uid`. No listing of `/users` is permitted to prevent PII (`email`) scraping.
2. **PII Isolation**: Email addresses are strictly confined to `/users/{userId}` and never replicated to `/leaderboard/{userId}`.
3. **Public Non-PII Leaderboard (`/leaderboard/{userId}`)**: Leaderboard documents contain only non-sensitive gameplay metrics (`uid`, `displayName`, `highestWave`, `totalKills`, `bestScore`, `updatedAt`). Only the owning user may write or update their own entry, and `highestWave`, `totalKills`, `bestScore` are strictly bounded integers.
4. **Temporal & Identity Immutability**: `uid` and `createdAt` cannot be modified after creation. `createdAt` must equal `request.time` on create; `updatedAt` must equal `request.time` on create and update.
5. **Strict Key Allowlisting & Size Bounds**: Every string, array, map, and integer is validated for type and bounded size inside `isValidPlayerProfile()` and `isValidLeaderboardEntry()`.

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Unauthenticated Profile Read**: `GET /users/userA` with `auth = null` → `PERMISSION_DENIED`.
2. **Cross-User Profile Read (PII Theft)**: `GET /users/userA` as `userB` → `PERMISSION_DENIED`.
3. **Users Collection Scrape**: `LIST /users` as `userB` → `PERMISSION_DENIED`.
4. **Identity Spoofing on Profile Create**: `CREATE /users/userB` with `data.uid = "userA"` as `userB` → `PERMISSION_DENIED`.
5. **Shadow Field Injection on Profile**: `CREATE /users/userA` with extra `isAdmin: true` → `PERMISSION_DENIED`.
6. **Oversized Display Name Poisoning**: `UPDATE /users/userA` with `displayName` of 500 characters → `PERMISSION_DENIED`.
7. **Unbounded Weapon Array Poisoning**: `UPDATE /users/userA` with `unlockedWeapons` of 25 items → `PERMISSION_DENIED`.
8. **Negative Coin / Stat Tampering**: `UPDATE /users/userA` with `coins: -500` → `PERMISSION_DENIED`.
9. **Spoofed Past Timestamp**: `CREATE /users/userA` with client-forged `createdAt` != `request.time` → `PERMISSION_DENIED`.
10. **Immutable `createdAt` Mutation**: `UPDATE /users/userA` altering `createdAt` → `PERMISSION_DENIED`.
11. **Leaderboard Hijack**: `UPDATE /leaderboard/userA` as `userB` → `PERMISSION_DENIED`.
12. **Leaderboard Ghost Field / PII Leak**: `CREATE /leaderboard/userA` including `email: "a@b.com"` → `PERMISSION_DENIED`.

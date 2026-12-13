# Security Specification — AI Studio Project Collector Firestore Rules

## 1. Data Invariants
1. Every document lives strictly under `/users/{userId}` where `userId == request.auth.uid` and `request.auth.token.email_verified == true`.
2. All entity records enforce `ownerUid == request.auth.uid` (and immutable `ownerUid` + `id`/`createdAt` on updates).
3. All document ID path segments (`userId`, `accountId`, `projectId`, `draftId`, `mappingId`, `activityId`) match `^[a-zA-Z0-9_\-]+$` with `size() <= 128`.
4. All `updatedAt` timestamps must equal server `request.time`.
5. No OAuth access tokens, GitHub PATs, or API keys are ever stored in any schema.
6. All strings and arrays enforce strict `.size()` bounds; subcollection list queries validate `resource.data.ownerUid == request.auth.uid`.

## 2. Adversarial "Dirty Dozen" Attack Payloads (Expected: `PERMISSION_DENIED`)
1. **Unauthenticated read/list on `/users/uidA/projects`**: `auth == null` -> blocked by `isVerifiedUser()`.
2. **Unverified email write**: `auth.uid == 'uidA'`, `email_verified == false` -> blocked by `request.auth.token.email_verified == true`.
3. **Cross-tenant read (`/users/uidB/accounts/acc1` as `uidA`)**: `isOwner('uidB')` false -> blocked.
4. **UID Spoofing on create**: `incoming.ownerUid == 'uidB'` under `/users/uidA/projects/p1` -> blocked by `data.ownerUid == request.auth.uid`.
5. **Shadow / Ghost Field Injection**: `{ ..., isAdmin: true }` -> blocked by `data.keys().hasOnly(...)` & `affectedKeys().hasOnly(...)`.
6. **Poisoned Path ID**: Doc ID `acc/../admin` or >128 chars -> blocked by `isValidId()`.
7. **Immutable `ownerUid` reassignment on update**: `{ ownerUid: 'uidB' }` -> blocked by `incoming().ownerUid == existing().ownerUid`.
8. **Fake Client Timestamp**: `updatedAt: Timestamp(2020-01-01)` -> blocked by `data.updatedAt == request.time`.
9. **Oversized String Exhaustion**: `notes` > 8000 chars or `name` > 200 chars -> blocked by `.size()` guards.
10. **Unbounded Array Exhaustion**: `filePathsSignature` with 600 entries (> 500) or `files` with > 250 entries -> blocked by array `.size()` guard.
11. **Wrong Type on Update (`Value Poisoning`)**: `{ versionNumber: "one" }` or `{ theme: "neon" }` -> blocked because `isValid*(incoming())` runs on both create and update.
12. **Blanket List Query Scraping**: Listing another user's `/users/uidB/drafts` -> blocked by `isOwner(userId) && resource.data.ownerUid == request.auth.uid`.

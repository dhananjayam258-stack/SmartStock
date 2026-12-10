# SmartStock Firestore Security Specification (Phase 0)

## 1. Data Invariants
1. Every document in `/users/{userId}` can only be read or written by the authenticated user whose `request.auth.uid == userId` (or an admin), and `role` cannot be escalated.
2. Every `/shops/{shopId}` document is strictly owned by `ownerId == request.auth.uid`, and `ownerId` and `createdAt` are immutable after creation.
3. Every sub-collection document under `/shops/{shopId}/products/{productId}`, `/shops/{shopId}/invoices/{invoiceId}`, and `/shops/{shopId}/employees/{employeeId}` requires the parent `/shops/{shopId}` document to exist and belong to `request.auth.uid` (`get(...).data.ownerId == request.auth.uid`).
4. Completed or terminal invoices (`status == 'cancelled'` or `'refunded'`) cannot be mutated after reaching a terminal state unless by an admin.
5. Every string field enforces strict `.size()` bounds and every document ID matches `^[a-zA-Z0-9_\-]+$`.

## 2. The "Dirty Dozen" Payloads (Expected: PERMISSION_DENIED)
1. **Unauthenticated read on `/shops/shop1`**: `request.auth == null` -> DENIED.
2. **Identity spoofing on `/users/uidA`**: Authenticated as `uidB`, attempt to create `/users/uidA` -> DENIED.
3. **Shadow field on `/users/uidA`**: Authenticated as `uidA`, payload adds `isAdmin: true` -> DENIED (`hasOnly` rejects).
4. **Email spoofing on `/shops/shop1`**: `request.auth.token.email == 'yadav.l.1432.23@gmail.com'` with `email_verified: false` -> DENIED.
5. **ID poisoning on `/shops/invalid$id!`**: Path variable fails `isValidId()` regex -> DENIED.
6. **Oversized name string on `/shops/shop1`**: `name` > 160 chars -> DENIED.
7. **Orphan product create on `/shops/missingShop/products/p1`**: Parent shop does not exist -> DENIED.
8. **Cross-tenant product write**: Authenticated as `uidB`, write to `/shops/shopOwnedByUidA/products/p1` -> DENIED.
9. **Immutable ownerId hijack on `/shops/shop1`**: Update changes `ownerId` from `uidA` to `uidB` -> DENIED.
10. **Client-forged timestamp on `/shops/shop1`**: `createdAt != request.time` -> DENIED.
11. **Terminal state bypass on `/shops/shop1/invoices/inv1`**: Existing invoice has `status == 'cancelled'`, attempt to update `grandTotal` -> DENIED.
12. **Blanket list scraping on `/shops`**: List query without `ownerId == request.auth.uid` constraint -> DENIED.

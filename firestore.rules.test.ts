import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const rulesContent = fs.readFileSync(new URL('./firestore.rules', import.meta.url), 'utf8');

function assertRuleContains(pattern: RegExp, message: string) {
  assert.match(rulesContent, pattern, message);
}

test('Firestore rules enforce rules_version 2 and global default-deny catch-all', () => {
  assertRuleContains(/rules_version\s*=\s*'2';/, 'Must declare rules_version = 2');
  assertRuleContains(/match\s*\/\{document=\*\*\}\s*\{\s*allow read, write:\s*if false;\s*\}/, 'Must have global default-deny block');
});

test('Dirty Dozen security invariants are enforced across all collections', () => {
  // 1 & 4: Verified auth required (email spoofing protection)
  assertRuleContains(/request\.auth\.token\.email_verified\s*==\s*true/, 'Must require verified email');
  // 5: Path variable ID poisoning guard
  assertRuleContains(/function\s+isValidId\(id\)/, 'Must define isValidId helper');
  assertRuleContains(/isValidId\(shopId\)/, 'Must enforce isValidId on shopId');
  assertRuleContains(/isValidId\(productId\)/, 'Must enforce isValidId on productId');
  // 3: Shadow field rejection via hasOnly
  assertRuleContains(/data\.keys\(\)\.hasOnly\(/, 'Must enforce strict key allowlists');
  assertRuleContains(/affectedKeys\(\)\.hasOnly\(/, 'Must enforce strict update affectedKeys allowlists');
  // 9: Immutable ownerId and createdAt
  assertRuleContains(/incoming\(\)\.ownerId\s*==\s*existing\(\)\.ownerId/, 'Must lock ownerId against mutation');
  assertRuleContains(/incoming\(\)\.createdAt\s*==\s*existing\(\)\.createdAt/, 'Must lock createdAt against mutation');
  // 10: Server timestamp enforcement
  assertRuleContains(/incoming\(\)\.createdAt\s*==\s*request\.time/, 'Must require server request.time on create');
  // 11: Terminal state locking on invoices
  assertRuleContains(/existing\(\)\.status\s*==\s*'completed'/, 'Must lock terminal invoice status updates');
  // 12: List query isolation without client trust
  assertRuleContains(/allow list:\s*if\s+isVerified\(\)\s*&&\s*resource\.data\.ownerId\s*==\s*request\.auth\.uid/, 'Must enforce resource.data.ownerId on list queries');
  // Never delete financial invoices
  assertRuleContains(/match\s*\/invoices\/\{invoiceId\}[\s\S]*?allow delete:\s*if false;/, 'Must forbid deleting invoices');
  // Admin email locked strictly to dhananjaya.m258@gmail.com
  assertRuleContains(/request\.auth\.token\.email\s*==\s*'dhananjaya\.m258@gmail\.com'/, 'Must enforce dhananjaya.m258@gmail.com as admin');
});

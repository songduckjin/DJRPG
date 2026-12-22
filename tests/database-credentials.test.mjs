import { test } from 'node:test';
import assert from 'node:assert/strict';
import { databaseToken } from '../server/db/credentials.mjs';
import { tokenFor, tokenPayload } from '../server/auth.mjs';
import { randomUUID } from 'node:crypto';

const env = { TURSO_DATABASE_URL: 'libsql://example.invalid', TURSO_AUTH_TOKEN: randomUUID() };
test('remote DB rejects missing or reused credentials', () => {
  assert.equal(databaseToken(env), null);
  assert.equal(databaseToken({ ...env, TURSO_DATABASE_AUTH_TOKEN: env.TURSO_AUTH_TOKEN }), null);
});
test('local SQLite never receives a signing key', () => {
  assert.equal(databaseToken({ ...env, TURSO_DATABASE_URL: 'file::memory:' }), undefined);
});
test('DB rotation preserves guest session', () => {
  const first = { ...env, TURSO_DATABASE_AUTH_TOKEN: randomUUID() };
  const next = { ...env, TURSO_DATABASE_AUTH_TOKEN: randomUUID() };
  assert.equal(databaseToken(next), next.TURSO_DATABASE_AUTH_TOKEN);
  const request = new Request('https://example.invalid', { headers: { authorization: 'Bearer ' + tokenFor('guest', first, 'sid') } });
  assert.deepEqual(tokenPayload(request, next), { id: 'guest', sid: 'sid' });
});

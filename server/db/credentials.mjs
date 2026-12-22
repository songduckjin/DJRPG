// 원격 DB에 세션 서명 키를 전송하지 않는다. 로컬 SQLite에는 인증 토큰이 필요 없다.
export function databaseToken(env) {
  if (env.TURSO_DATABASE_URL?.startsWith('file:')) return undefined;
  const token = env.TURSO_DATABASE_AUTH_TOKEN?.trim();
  if (!token || token === env.TURSO_AUTH_TOKEN?.trim()) return null;
  return token;
}

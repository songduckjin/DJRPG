export const sessionErrorCodes = ['SESSION_REPLACED', 'INVALID_TOKEN', 'UNAUTHORIZED'];
export const conflictErrorCodes = ['ITEM_CONFLICT', 'CHARACTER_CONFLICT'];
/**
 * 서버가 **세이브 자체**를 거절한 코드(400). 같은 세이브를 다시 보내도 결과가 같으므로 재시도로는 풀리지 않고,
 * 그대로 두면 `sync.flush()`가 계속 실패해 거래소·우편 수령이 영구히 잠긴다. 서버가 들고 있는 최신 세이브로
 * 화면을 맞춰 교착에서 벗어난다(작업 246 — 가방 40칸 초과로 저장이 막혀 우편함을 못 받던 제보 `#20869`).
 */
export const saveRejectedCodes = ['INVALID_SAVE', 'INVALID_ITEM', 'INVALID_GOLD'];
const conflictReloadWindow = 10_000;

/** 같은 진행을 반복해서 거부받으면 자동 재동기화 루프를 멈춘다. */
export function recoveryFor(status: number | undefined, code: string, lastReload: number, now: number) {
  if (!conflictErrorCodes.includes(code) && !(status === 400 && saveRejectedCodes.includes(code))) return 'report';
  return lastReload && now - lastReload < conflictReloadWindow ? 'stop' : 'reload';
}

import { postGameApi } from './apiRequest';
import type { Save } from './store';
import type { SyncResult } from './sync';

/**
 * 창고 이동 한 번의 요청(작업 258).
 *
 * 화면 세이브(`progress`)를 함께 실어 보내므로 서버는 **저장 1 + 이동 1**을 한 트랜잭션에서 끝낸다 —
 * 사냥 중(보낼 변경이 있는 상태)에도 저장 요청을 따로 왕복하지 않는다. 같은 `requestId`로 다시 보내면
 * 서버가 이미 처리한 요청이면 저장된 응답을 그대로 돌려주므로(멱등), 응답을 잃어도 두 번 옮기지 않는다.
 */
export type WarehouseRequest = { action: 'deposit' | 'withdraw'; itemIds: string[]; requestId: string; revision: number; progress: Save };

/** `/api/warehouse` 한 번 — 응답을 받은 실패는 `status`를 실어 던지고, 못 받은 실패는 그냥 던진다. */
export async function sendWarehouse(
  request: WarehouseRequest,
  session: { token: string; characterSlot?: number },
  onFailure: (error: unknown) => void,
  attempts = 2
): Promise<SyncResult> {
  for (let attempt = 0; attempt < attempts; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6_000);
    try {
      // 한 개는 예전 그대로 `itemId`로 보낸다(구서버 호환) — 여러 개일 때만 `itemIds` 배열(작업 225).
      const target = request.itemIds.length === 1 ? { itemId: request.itemIds[0] } : { itemIds: request.itemIds };
      const response = await postGameApi('/api/warehouse', session.token, { action: request.action, ...target, requestId: request.requestId, revision: request.revision, progress: request.progress, characterSlot: session.characterSlot }, controller.signal);
      const body = await response.json();
      if (!response.ok) {
        // 5xx는 서버가 트랜잭션을 시작했는지 알 수 없다 — 결과 미확인으로 다루고 같은 `requestId`로 다시 확인한다.
        if (response.status >= 500) throw new Error(body.error || '창고 이동 결과를 확인 중입니다.');
        throw Object.assign(new Error(body.error || '창고 요청 실패'), { status: response.status, code: body.code, expected: body.expected });
      }
      if (!Number.isSafeInteger(body.revision)) throw new Error('창고 응답이 올바르지 않습니다.');
      return body as SyncResult;
    } catch (error) {
      if (error instanceof Error && 'status' in error) throw error;
      // 연결이 끊긴 것이라면 재접속 안내를 띄운다(작업 251) — 결과는 아래에서 같은 `requestId`로 다시 확인한다.
      onFailure(error);
      if (attempt === attempts - 1) throw new Error('창고 이동 결과를 확인하지 못했습니다. 잠시 후 자동으로 다시 확인합니다.');
    } finally { clearTimeout(timer); }
  }
  throw new Error('창고 이동 결과를 확인하지 못했습니다. 잠시 후 자동으로 다시 확인합니다.');
}

import { apiHeaders } from './appVersion';

/** 읽기와 쓰기에 공통인 전송만 담당한다. 재시도와 응답 판정은 각 도메인이 맡는다. */
export function postGameApi(
  path: `/api/${string}`,
  token: string | undefined,
  payload: object,
  signal: AbortSignal = AbortSignal.timeout(15_000),
  keepalive = false
): Promise<Response> {
  return fetch(path, {
    method: 'POST',
    headers: apiHeaders(token ? { Authorization: `Bearer ${token}` } : {}),
    body: JSON.stringify(payload),
    signal,
    keepalive
  });
}

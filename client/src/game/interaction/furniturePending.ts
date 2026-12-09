/**
 * 가구 앉기·일어나기 요청을 보낸 뒤 서버 답을 기다리는 중인지 (업데이트 4단계).
 * E 를 연달아 눌러 같은 요청이 여러 번 가지 않게 한다. 서버 상태가 바뀌거나 거절이 오거나, 오래 답이 없으면 풀린다.
 * (villageConnection 과 interactables 가 함께 쓰므로 다른 모듈을 불러오지 않는 작은 파일로 둔다)
 */
const PENDING_TIMEOUT_MS = 1500;

let pendingSince = -Infinity;

export function markFurniturePending(now = performance.now()): void {
  pendingSince = now;
}

export function clearFurniturePending(): void {
  pendingSince = -Infinity;
}

export function isFurniturePending(now = performance.now()): boolean {
  return now - pendingSince < PENDING_TIMEOUT_MS;
}

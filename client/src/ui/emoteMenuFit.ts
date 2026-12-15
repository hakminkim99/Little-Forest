/** 펼친 메뉴가 화면 가장자리에서 떨어져 있을 거리 (px) */
const EDGE_GAP = 8;

/**
 * 펼친 메뉴를 화면 안으로 들여 놓는다.
 * 메뉴는 버튼의 오른쪽 끝에 맞춰 왼쪽으로 펼쳐지는데, 휴대폰 간단 화면(업데이트 13)에서는 버튼이
 * 화면 왼쪽·가운데쯤에 있어 메뉴 왼쪽 절반이 화면 밖으로 잘렸다 → 잘리는 만큼 옆으로 밀고,
 * 위로도 넘치면(아주 낮은 가로 화면) 높이를 줄이고 스크롤되게 한다.
 */
export function fitEmoteMenu(
  rect: { left: number; right: number; top: number; height: number },
  viewportWidth: number,
): { shiftX: number; maxHeight: number | null } {
  let shiftX = 0;
  if (rect.left < EDGE_GAP) shiftX = EDGE_GAP - rect.left;
  else if (rect.right > viewportWidth - EDGE_GAP) shiftX = viewportWidth - EDGE_GAP - rect.right;
  const maxHeight = rect.top < EDGE_GAP ? Math.max(80, rect.height - (EDGE_GAP - rect.top)) : null;
  return { shiftX: Math.round(shiftX), maxHeight: maxHeight === null ? null : Math.floor(maxHeight) };
}

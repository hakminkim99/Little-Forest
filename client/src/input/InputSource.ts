/**
 * 조작 입력의 공통 인터페이스.
 * 키보드든 (나중에 추가할) 터치 조이스틱이든 이 모양으로만 게임에 전달한다.
 * → 모바일 조작을 추가해도 카메라·캐릭터 코드는 바꿀 필요가 없다.
 */
export interface MoveInput {
  /** 오른쪽 + / 왼쪽 - (-1..1) */
  x: number;
  /** 앞(화면 안쪽) + / 뒤 - (-1..1) */
  forward: number;
}

export interface InputSource {
  getMove(): MoveInput;
}

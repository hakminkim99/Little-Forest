/**
 * 게임 서버 주소.
 * VITE_GAME_SERVER_URL 이 없으면 "지금 페이지를 연 컴퓨터의 2567 포트"를 쓴다.
 * → PC 에서 localhost:5173 으로 열면 localhost:2567, 같은 와이파이의 휴대폰에서 192.168.x.x:5173 으로 열면 192.168.x.x:2567.
 */
export const GAME_SERVER_URL: string = (
  import.meta.env.VITE_GAME_SERVER_URL || `${window.location.protocol}//${window.location.hostname}:2567`
).replace(/\/$/, '');

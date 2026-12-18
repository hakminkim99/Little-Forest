/**
 * 테스트 공통 준비: 마을 이벤트(21-B)가 "오늘이 무슨 요일이냐"에 따라 열리고 닫히지 않게 서버 시계를 평일 한낮으로 고정한다.
 * (고정하지 않으면 토·일·매달 1~7일에는 모든 방 테스트에서 이벤트가 열려 주민 대사에 한 줄이 끼고 낚시·채집이 이벤트 점수를 쓴다.)
 * 이벤트를 시험하는 테스트(villageEvent.test.ts)는 자기 시계를 직접 정한다. 다른 시각으로 돌려 보려면 TEST_EVENT_CLOCK_MS 에 epoch ms 를 준다.
 */
import { VillageRoom } from './rooms/VillageRoom';

// 2026-12-17 (목) 12:00 한국 시간: 주말도, 1~7일도 아니다
const PINNED = Date.parse('2026-12-17T12:00:00+09:00');
const override = Number(process.env.TEST_EVENT_CLOCK_MS);
const fixed = Number.isFinite(override) && override > 0 ? override : PINNED;
VillageRoom.eventClock = () => fixed;

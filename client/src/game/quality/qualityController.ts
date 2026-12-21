import { isLowLevel, smoothLevel, type QualityLevel, type QualityMode } from './qualityLevels';

/**
 * 업데이트 25-D(휴대폰 화질): 화질을 올리고 내리는 판단 (AdaptiveQuality 가 매 프레임 tick 을 부른다).
 * React 상태가 아니라 이 객체 안에서만 값이 바뀐다. 시간(now, 초)은 밖에서 넣어 테스트가 결정적이다.
 *
 * 예전(업데이트 11)에서 바꾼 점 — 휴대폰이 한 번 끊기면 흐릿한 화면으로 굳던 문제:
 *  - 내리기: 평균 24ms 3초 → 28ms(약 35fps) 5초. 시작 직후·공간 이동·탭 복귀 직후는 세지 않는다 (hold)
 *  - 올리기: 평균 12ms 10초 → max(12ms, 잰 화면 주사율 × 1.2) 10초 (60Hz 화면도 다시 올라올 수 있다)
 *  - 느려서 내려온 단계로는 한동안 다시 올라가지 않는다 (60초, 또 내려오면 2배씩, 최대 10분)
 *  - 안티에일리어싱: 꺼진 접속에서 60초 동안 그림자 단계까지 안 내려가면 다음 접속에 다시 켠다
 */
export const QUALITY_TUNING = {
  /** 이보다 느린 평균(ms)이 slowForS 이어지면 한 단계 내린다 */
  slowMs: 28,
  slowForS: 5,
  /** 올리는 기준의 바닥 (144Hz 등 빠른 화면은 예전과 같은 12ms) */
  fastFloorMs: 12,
  /** 잰 화면 주사율 × 이 배수보다 빠르면 "여유" */
  fastRefreshFactor: 1.2,
  fastForS: 10,
  /** 화면 주사율로 보는 범위 (240Hz ~ 30Hz) */
  refreshMinMs: 1000 / 144,
  refreshMaxMs: 33,
  /** 시작 직후 세지 않는 시간 */
  startHoldS: 4,
  /** 느려서 내려온 단계로 다시 올라가지 않는 시간 (처음, 최대) */
  backoffS: 60,
  backoffMaxS: 600,
  /** 안티에일리어싱이 꺼진 접속에서 이만큼 그림자 단계까지 안 내려가면 다음 접속에 다시 켠다 */
  aaRetryAfterS: 60,
  /** 평균을 따라가는 비율 (프레임마다) */
  smoothing: 0.05,
} as const;

export interface QualityControllerOptions {
  levels: readonly QualityLevel[];
  startLevel: number;
  mode: QualityMode;
  /** 이번 접속이 안티에일리어싱을 켜고 시작했는지 */
  antialias: boolean;
  now: number;
}

/** tick 결과: 단계를 바꿨으면 level, 다음 접속에 안티에일리어싱을 다시 켜기로 했으면 aaBack */
export interface QualityTick {
  level?: number;
  aaBack?: boolean;
}

export class QualityController {
  readonly levels: readonly QualityLevel[];
  level: number;
  mode: QualityMode;
  /** 평균 프레임 시간 (ms) */
  avg = 16.7;
  /** 지금까지 잰 가장 빠른 평균 = 화면 주사율로 본다 */
  refreshMs = 16.7;
  /** 다음 접속에 쓸 안티에일리어싱 (그림자 단계까지 내려가면 false) */
  antialiasNext: boolean;
  private slowFor = 0;
  private fastFor = 0;
  private holdUntil: number;
  private notLowFor = 0;
  /** 단계 → 그 단계로 다시 올라가도 되는 시각 */
  private blockedUntil = new Map<number, number>();
  private backoff = new Map<number, number>();

  constructor(o: QualityControllerOptions) {
    this.levels = o.levels;
    this.mode = o.mode;
    this.antialiasNext = o.antialias;
    this.level = this.clampForMode(Math.max(0, Math.min(o.startLevel, o.levels.length - 1)));
    this.holdUntil = o.now + QUALITY_TUNING.startHoldS;
  }

  /** 지금 설정에서 올라갈 수 있는 가장 좋은 단계 */
  topLevel(): number {
    return this.mode === 'smooth' ? smoothLevel(this.levels) : 0;
  }

  private clampForMode(level: number): number {
    if (this.mode === 'sharp') return 0;
    return Math.max(level, this.topLevel());
  }

  /** 설정이 바뀌었다 → 바로 맞는 단계로 (선명하게 = 0, 부드럽게 = 가벼운 단계, 자동 = 그대로). 바뀐 단계를 돌려준다 */
  setMode(mode: QualityMode, now: number): number {
    this.mode = mode;
    const next = mode === 'smooth' ? smoothLevel(this.levels) : mode === 'sharp' ? 0 : this.level;
    this.level = next;
    this.reset();
    this.hold(now, 2);
    return next;
  }

  /** 지금부터 seconds 동안은 느려도 세지 않는다 (공간 이동·탭 복귀 등) */
  hold(now: number, seconds: number): void {
    this.holdUntil = Math.max(this.holdUntil, now + seconds);
    this.reset();
  }

  private reset(): void {
    this.slowFor = 0;
    this.fastFor = 0;
  }

  /** 올리는 기준 (ms) */
  fastMs(): number {
    return Math.max(QUALITY_TUNING.fastFloorMs, this.refreshMs * QUALITY_TUNING.fastRefreshFactor);
  }

  /** 한 프레임. dt = 초, now = 초 */
  tick(dt: number, now: number): QualityTick {
    const T = QUALITY_TUNING;
    const out: QualityTick = {};
    this.avg += (dt * 1000 - this.avg) * T.smoothing;
    this.refreshMs = Math.min(this.refreshMs, Math.max(T.refreshMinMs, Math.min(T.refreshMaxMs, this.avg)));

    // 안티에일리어싱 다시 켜기 (그림자 단계까지 안 내려간 채로 오래 버티면 다음 접속에 켠다)
    this.notLowFor = isLowLevel(this.levels, this.level) ? 0 : this.notLowFor + dt;
    if (!this.antialiasNext && this.notLowFor > T.aaRetryAfterS) {
      this.antialiasNext = true;
      out.aaBack = true;
    }

    if (this.mode === 'sharp' || now < this.holdUntil) {
      this.reset();
      return out;
    }
    this.slowFor = this.avg > T.slowMs ? this.slowFor + dt : 0;
    this.fastFor = this.avg < this.fastMs() ? this.fastFor + dt : 0;

    if (this.slowFor > T.slowForS && this.level < this.levels.length - 1) {
      // 이 단계는 버거웠다 → 한동안 다시 올라오지 않는다 (또 버거우면 더 길게)
      const wait = Math.min(T.backoffMaxS, (this.backoff.get(this.level) ?? T.backoffS / 2) * 2);
      this.backoff.set(this.level, wait);
      this.blockedUntil.set(this.level, now + wait);
      this.level += 1;
      if (isLowLevel(this.levels, this.level)) this.antialiasNext = false;
      out.level = this.level;
      this.reset();
    } else if (this.fastFor > T.fastForS && this.level > this.topLevel()) {
      this.fastFor = 0;
      const up = this.level - 1;
      if ((this.blockedUntil.get(up) ?? 0) <= now) {
        this.level = up;
        out.level = up;
      }
    }
    return out;
  }
}

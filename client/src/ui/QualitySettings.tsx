import { QUALITY_MODES, type QualityMode } from '../game/quality/qualityLevels';
import { useQualityModeStore } from '../game/quality/qualityModeStore';

/**
 * 업데이트 25-D: 화질 설정 (Esc 메뉴 → 소리·시간대·화질). 이 기기에만 저장한다 (DB 무관).
 * 해상도·그림자·효과는 바로 바뀌고, 계단 현상 줄이기(안티에일리어싱)만 다음 접속부터 적용된다.
 */
export const QUALITY_MODE_INFO: Record<QualityMode, { label: string; note: string }> = {
  auto: { label: '🔄 자동', note: '기기에 맞춰 알아서 조절해요.' },
  sharp: { label: '✨ 선명하게', note: '가장 선명하게, 자동으로 낮추지 않아요. 느린 기기는 끊길 수 있어요.' },
  smooth: { label: '🍃 부드럽게', note: '가볍게 그려서 끊김이 적어요. 그림자·효과가 조금 줄어요.' },
};

export function QualitySettings() {
  const mode = useQualityModeStore((s) => s.mode);
  const setMode = useQualityModeStore((s) => s.setMode);
  return (
    <div className="time-settings quality-settings">
      <strong>🖼️ 화질</strong>
      <div className="time-mode-row" role="radiogroup" aria-label="화질">
        {QUALITY_MODES.map((m) => (
          <button key={m} type="button" role="radio" aria-checked={mode === m} className={`time-mode${mode === m ? ' on' : ''}`} onClick={() => setMode(m)}>
            {QUALITY_MODE_INFO[m].label}
          </button>
        ))}
      </div>
      <p className="time-settings-note">
        {QUALITY_MODE_INFO[mode].note} 바로 적용돼요 (계단 현상 줄이기는 다음 접속부터). 이 설정은 이 기기에만 저장돼요.
      </p>
    </div>
  );
}

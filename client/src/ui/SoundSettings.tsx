import { useEffect, useRef, useState } from 'react';
import { resolveMusicSettings } from '@little-forest/shared';
import { previewMusicVolume } from '../sound/music';
import { useProgressStore } from '../progress/progressStore';
import { useTimeModeStore } from '../settings/timeModeStore';
import { PHASE_INFO, TIME_MODES } from '../game/environment/dayNight';
import { QualitySettings } from './QualitySettings';

/**
 * 소리·시간대 설정 (업데이트 7+: 가방 → Esc 메뉴로 옮김).
 * - 자연 소리·효과음, 배경음악 켜기·크기: 계정에 저장 (다른 기기에서도 같다)
 * - 시간대: 이 기기에만 저장
 */
export function SoundTimeSettings() {
  const soundOn = useProgressStore((s) => s.settings.soundOn !== false);
  const update = useProgressStore((s) => s.updateSettings);
  const pending = useProgressStore((s) => s.pending);
  const saving = useProgressStore((s) => s.saving);
  return (
    <div className="sound-time-settings">
      <label className="check-row">
        <input type="checkbox" checked={soundOn} onChange={(e) => update((s) => ({ ...s, soundOn: e.target.checked }))} />
        자연 소리·효과음 듣기
      </label>
      <MusicSettings />
      <TimeSettings />
      {/* 업데이트 25-D: 화질 (이 기기에만 저장) */}
      <QualitySettings />
      <p className="admin-hint" aria-live="polite">
        {saving ? '💾 저장하는 중…' : pending ? '⚠️ 아직 서버에 저장하지 못했어요. 다시 연결되면 저장해요.' : '✅ 소리 설정은 계정에 저장돼요 (다른 기기에서도 같아요).'}
      </p>
    </div>
  );
}

/** 슬라이더를 멈춘 뒤 이만큼 지나면 저장 (끄는 동안 매번 서버에 저장하지 않도록) */
const MUSIC_SAVE_DELAY_MS = 500;

/**
 * 배경음악 (업데이트 5단계): 켜기·끄기 + 크기 0~100% (5% 단위).
 * 자연 소리·효과음 설정과 따로다. 슬라이더는 소리를 바로 바꿔 들려주고, 손을 멈추면 계정에 저장한다.
 */
function MusicSettings() {
  const settings = useProgressStore((s) => s.settings);
  const stored = resolveMusicSettings(settings);
  const update = useProgressStore((s) => s.updateSettings);
  const [draft, setDraft] = useState<number | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const percent = Math.round((draft ?? stored.musicVolume) * 100);

  const commit = (v: number) => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    update((s) => ({ ...s, musicOn: resolveMusicSettings(s).musicOn, musicVolume: v }));
    setDraft(null);
  };
  // 창을 닫기 전에 끄던 값이 있으면 저장
  const pending = useRef<number | null>(null);
  pending.current = draft;
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
      if (pending.current !== null) {
        const v = pending.current;
        useProgressStore.getState().updateSettings((s) => ({ ...s, musicOn: resolveMusicSettings(s).musicOn, musicVolume: v }));
      }
    },
    [],
  );

  return (
    <div className="music-settings">
      <label className="check-row">
        <input
          type="checkbox"
          checked={stored.musicOn}
          onChange={(e) => update((s) => ({ ...s, musicOn: e.target.checked, musicVolume: resolveMusicSettings(s).musicVolume }))}
        />
        배경음악 듣기 🎵
      </label>
      <label className={`music-volume${stored.musicOn ? '' : ' off'}`}>
        <span className="music-volume-label">음악 크기</span>
        <input
          type="range"
          min={0}
          max={100}
          step={5}
          value={percent}
          disabled={!stored.musicOn}
          aria-valuetext={`${percent}%`}
          onChange={(e) => {
            const v = Number(e.target.value) / 100;
            setDraft(v);
            previewMusicVolume(v);
            if (timer.current) clearTimeout(timer.current);
            timer.current = setTimeout(() => commit(v), MUSIC_SAVE_DELAY_MS);
          }}
        />
        <span className="music-volume-value">{percent}%</span>
      </label>
    </div>
  );
}

/**
 * 업데이트 7-A: 시간대 (자동 = 숲의 시계 따라 — 업데이트 10 / 아침·낮·밤 고정). 내 브라우저에만 저장한다.
 * 밤이 어두워 불편하면 "낮" 으로 고정할 수 있다.
 */
function TimeSettings() {
  const mode = useTimeModeStore((s) => s.mode);
  const phase = useTimeModeStore((s) => s.phase);
  const setMode = useTimeModeStore((s) => s.setMode);
  const now = PHASE_INFO[phase];
  return (
    <div className="time-settings">
      <strong>🕰️ 시간대</strong>
      <div className="time-mode-row" role="radiogroup" aria-label="시간대">
        {TIME_MODES.map((m) => (
          <button
            key={m}
            type="button"
            role="radio"
            aria-checked={mode === m}
            className={`time-mode${mode === m ? ' on' : ''}`}
            onClick={() => setMode(m)}
          >
            {m === 'auto' ? '🕰️ 자동' : `${PHASE_INFO[m].emoji} ${PHASE_INFO[m].name}`}
          </button>
        ))}
      </div>
      <p className="time-settings-note">
        지금: {now.emoji} {now.name}
        {mode === 'auto' ? ' — 숲의 시계를 따라가요 (숲의 하루 = 실제 48분).' : ' — 고정했어요.'} 이 설정은 이 기기에만 저장돼요.
      </p>
    </div>
  );
}

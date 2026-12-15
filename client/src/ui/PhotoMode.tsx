import { useEffect, useState } from 'react';
import { EMOTES, EMOTE_INFO, formatGameClock, formatSeasonDay, type Emote } from '@little-forest/shared';
import { usePhotoStore } from '../photo/photoStore';
import { PHOTO_FILTERS, PHOTO_FILTER_INFO } from '../photo/photoFilters';
import { photoCanvasElement, takePhoto } from '../photo/photoCapture';
import { requestCameraFront, requestCameraReset, requestCameraZoom } from '../game/camera/cameraFocus';
import { useForestClock } from '../game/environment/gameClock';
import { sendEmote } from './EmotePalette';
import { playSfx } from '../sound/soundscape';

/** 사진 모드에서 고를 수 있는 포즈 (감정 표현과 같다) */
const POSES: readonly Emote[] = EMOTES;

/**
 * 업데이트 18: 사진 찍기 모드. HUD 를 모두 숨기고 이 조작판만 보인다.
 * 화면을 끌어 각도, −/+ 로 확대, "정면" 으로 내 얼굴 쪽에서. 필터·액자·이름표를 고르고 📸.
 * 사진은 이 기기에만 저장된다 (서버로 보내지 않는다).
 */
export function PhotoMode({ villageName }: { villageName: string }) {
  const active = usePhotoStore((s) => s.active);
  if (!active) return null;
  return <PhotoModeBody villageName={villageName} />;
}

function PhotoModeBody({ villageName }: { villageName: string }) {
  const { hideNames, frame, filter, busy, shot, error } = usePhotoStore();
  const store = usePhotoStore.getState();
  const { time } = useForestClock();
  const [flash, setFlash] = useState(false);
  const [poseOpen, setPoseOpen] = useState(false);

  // 미리 보기: 3D 캔버스에 CSS 필터 (사진 모드를 끝내면 지운다)
  useEffect(() => {
    const el = photoCanvasElement();
    if (!el) return;
    el.style.filter = PHOTO_FILTER_INFO[filter].css;
    return () => {
      el.style.filter = '';
    };
  }, [filter]);

  // Esc: 미리 보기 닫기 → 사진 모드 끝내기
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      const s = usePhotoStore.getState();
      if (s.shot) s.setShot(null);
      else s.close();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);

  const shoot = async () => {
    if (busy) return;
    store.setBusy(true);
    store.setError(null);
    try {
      const now = new Date();
      const caption = `${villageName} · ${formatSeasonDay(time)} ${formatGameClock(time.hour)} · ${now.getFullYear()}.${now.getMonth() + 1}.${now.getDate()}`;
      const { blob, fileName } = await takePhoto({ filter, frame, caption, date: now });
      setFlash(true);
      setTimeout(() => setFlash(false), 260);
      playSfx('pickup');
      store.setShot({ url: URL.createObjectURL(blob), blob, fileName });
    } catch (e) {
      console.error('[photo]', e);
      store.setError('사진을 찍지 못했어요. 다시 한 번 눌러 주세요.');
    } finally {
      store.setBusy(false);
    }
  };

  return (
    <div className="photo-mode">
      {flash && <div className="photo-flash" aria-hidden />}
      <div className="photo-top">
        <div className="hud-card photo-hint">📷 사진 모드 · 화면을 끌어 각도를 바꿔요</div>
        <button type="button" className="hud-card photo-close" onClick={() => store.close()} aria-label="사진 모드 끝내기">
          ✕
        </button>
      </div>

      <div className="photo-side" aria-label="카메라">
        <button type="button" className="hud-card photo-round" onClick={() => requestCameraZoom(1)} aria-label="가까이">
          ＋
        </button>
        <button type="button" className="hud-card photo-round" onClick={() => requestCameraZoom(-1)} aria-label="멀리">
          －
        </button>
        <button type="button" className="hud-card photo-round photo-text" onClick={() => requestCameraFront()} aria-label="내 얼굴 쪽에서 보기">
          정면
        </button>
        <button type="button" className="hud-card photo-round photo-text" onClick={() => requestCameraReset()} aria-label="뒤에서 보기">
          뒤
        </button>
      </div>

      <div className="photo-bottom">
        {error && <div className="hud-card photo-error">{error}</div>}
        {poseOpen && (
          <div className="hud-card photo-poses" role="menu" aria-label="포즈">
            {POSES.map((emote) => (
              <button
                key={emote}
                type="button"
                role="menuitem"
                className="photo-pose"
                onClick={() => {
                  sendEmote(emote);
                  setPoseOpen(false);
                }}
              >
                <span aria-hidden>{EMOTE_INFO[emote].emoji}</span> {EMOTE_INFO[emote].name}
              </button>
            ))}
          </div>
        )}
        <div className="hud-card photo-filters" role="radiogroup" aria-label="필터">
          {PHOTO_FILTERS.map((f) => (
            <button key={f} type="button" role="radio" aria-checked={f === filter} className={`photo-chip${f === filter ? ' selected' : ''}`} onClick={() => store.setFilter(f)}>
              <span aria-hidden>{PHOTO_FILTER_INFO[f].emoji}</span> {PHOTO_FILTER_INFO[f].name}
            </button>
          ))}
        </div>
        <div className="photo-controls">
          <div className="photo-toggles">
            <button type="button" className={`hud-card photo-chip toggle${poseOpen ? ' selected' : ''}`} onClick={() => setPoseOpen((v) => !v)} aria-expanded={poseOpen}>
              😊 포즈
            </button>
            <button type="button" className={`hud-card photo-chip toggle${!hideNames ? ' selected' : ''}`} onClick={() => store.setHideNames(!hideNames)} aria-pressed={!hideNames}>
              🏷️ 이름표 {hideNames ? '끔' : '켬'}
            </button>
            <button type="button" className={`hud-card photo-chip toggle${frame ? ' selected' : ''}`} onClick={() => store.setFrame(!frame)} aria-pressed={frame}>
              🖼️ 액자 {frame ? '켬' : '끔'}
            </button>
          </div>
          <button type="button" className="photo-shutter" onClick={() => void shoot()} disabled={busy} aria-label="사진 찍기">
            <span aria-hidden>📸</span>
          </button>
        </div>
      </div>

      {shot && <PhotoPreview />}
    </div>
  );
}

function PhotoPreview() {
  const shot = usePhotoStore((s) => s.shot);
  const setShot = usePhotoStore((s) => s.setShot);
  const [note, setNote] = useState<string | null>(null);
  if (!shot) return null;
  const file = new File([shot.blob], shot.fileName, { type: 'image/png' });
  const canShare = typeof navigator !== 'undefined' && typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] });

  const save = () => {
    const a = document.createElement('a');
    a.href = shot.url;
    a.download = shot.fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setNote('💾 사진을 저장했어요. 휴대폰은 길게 눌러 "사진에 저장"도 할 수 있어요.');
  };
  const share = async () => {
    try {
      await navigator.share({ files: [file], title: 'Little Forest', text: '우리 숲속 마을 사진 🌿' });
      setNote('📤 보냈어요!');
    } catch (e) {
      // 사용자가 공유 창을 닫은 것은 오류가 아니다
      if ((e as Error)?.name !== 'AbortError') setNote('공유하지 못했어요. 저장하기를 눌러 주세요.');
    }
  };

  return (
    <div className="menu-backdrop photo-preview-backdrop" onClick={() => setShot(null)}>
      <div className="hud-card photo-preview" role="dialog" aria-modal="true" aria-label="찍은 사진" onClick={(e) => e.stopPropagation()}>
        <img src={shot.url} alt="찍은 사진" className="photo-preview-img" />
        <div className="photo-preview-actions">
          <button type="button" className="menu-item primary" onClick={save}>
            💾 저장하기
          </button>
          {canShare && (
            <button type="button" className="menu-item" onClick={() => void share()}>
              📤 공유하기
            </button>
          )}
          <button type="button" className="menu-item" onClick={() => setShot(null)}>
            📷 다시 찍기
          </button>
        </div>
        {note && <p className="shop-notice ok">{note}</p>}
      </div>
    </div>
  );
}

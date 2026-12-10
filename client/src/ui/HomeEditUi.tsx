import { useEffect, useRef, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { HOME_FURNITURE_KINDS, homeRotStepOf, homeSpaceId, type HomeFurnitureKind } from '@little-forest/shared';
import { cameraFocus } from '../game/camera/cameraFocus';
import { localPose } from '../game/interaction/interactables';
import { HOME_FURNITURE_INFO, ROT_STEP_LABELS, furnitureName, type NudgeDir } from '../game/homeEdit/homeEditModel';
import { handleEditKey, homeEditEnv, useHomeEditStore } from '../game/homeEdit/homeEditStore';
import { setKeyCapture } from '../input/keyboardInput';
import { useHomeStore } from '../net/homeStore';
import { useNetworkStore } from '../net/networkStore';
import { getVillageConnection } from '../net/villageConnection';
import { useUiStore } from '../store/uiStore';

/**
 * 내 집 꾸미기 화면 (개인 집 4-4단계).
 *  - HomeEditController: 키 가로채기·서버 보내기 연결, 공간·집 정보가 바뀌면 편집 상태 정리 (화면 없음)
 *  - HomeFurnitureTab: 가방 창의 "가구" 탭 (내 집 안에서만) — 보관함 + 놓인 가구 목록
 *  - HomeEditPanel: 편집 중일 때 화면 위쪽 조작판 (PC·터치 공통 버튼)
 */

/** 지금 내 집 안인지 (화면용 — 공간·집 정보가 바뀌면 다시 그린다) */
export function useInOwnHome(): boolean {
  const space = useNetworkStore((s) => s.selfSpace);
  const home = useHomeStore((s) => s.home);
  const ready = useHomeStore((s) => s.status === 'ready');
  return Boolean(home && ready && space === homeSpaceId(home.homeId));
}

export function HomeEditController() {
  // 서버로 보내기·카메라 방향·내 위치 연결
  useEffect(() => {
    homeEditEnv.sender = { send: (type, payload) => getVillageConnection()?.sendHomeEdit(type, payload) ?? false };
    homeEditEnv.cameraYaw = () => cameraFocus.yaw;
    homeEditEnv.selfPose = () => ({ x: localPose.x, z: localPose.z, rotY: localPose.rotY });
    return () => {
      homeEditEnv.sender = null;
      homeEditEnv.selfPose = () => null;
      useHomeEditStore.getState().reset();
    };
  }, []);
  // 편집 중일 때만 키를 가로챈다 (편집이 끝나면 평소 조작 그대로)
  const editing = useHomeEditStore((s) => s.target !== null);
  useEffect(() => {
    if (!editing) return;
    setKeyCapture(handleEditKey);
    return () => setKeyCapture(null);
  }, [editing]);
  // 공간이 바뀌거나(집에서 나감) 집 정보가 지워지면 미리 보기·선택을 정리
  useEffect(() => {
    const sync = () => useHomeEditStore.getState().sync();
    const offNet = useNetworkStore.subscribe((s, prev) => {
      if (s.selfSpace !== prev.selfSpace) sync();
    });
    const offHome = useHomeStore.subscribe((s, prev) => {
      if (s.home !== prev.home || s.status !== prev.status) sync();
    });
    return () => {
      offNet();
      offHome();
    };
  }, []);
  return null;
}

/* ───────── 가방: 가구 탭 ───────── */

export function HomeFurnitureTab({ online, onStart }: { online: boolean; onStart: () => void }) {
  const home = useHomeStore((s) => s.home);
  const storage = useHomeStore((s) => s.storage);
  const storageMissing = useHomeStore((s) => s.storageMissing);
  const pending = useHomeEditStore((s) => s.pending);
  const editing = useHomeEditStore((s) => s.target !== null);
  const busy = !online || pending !== null || editing;

  const place = (kind: HomeFurnitureKind) => {
    if (useHomeEditStore.getState().startPlace(kind)) onStart();
  };
  const move = (id: string) => {
    if (useHomeEditStore.getState().startMove(id)) onStart();
  };

  return (
    <div className="home-furniture-tab">
      <section aria-label="가구 보관함">
        <h3 className="home-section-title">📦 가구 보관함</h3>
        {storage === null ? (
          <div className="home-storage-unknown">
            <p className="admin-empty">{storageMissing ? '보관함을 불러오지 못했어요.' : '보관함을 불러오는 중…'}</p>
            {storageMissing && (
              <button type="button" className="small-button" disabled={!online} onClick={() => getVillageConnection()?.refreshMyHome()}>
                다시 불러오기
              </button>
            )}
          </div>
        ) : (
          <>
            {storageMissing && (
              <div className="home-storage-unknown">
                <p className="admin-hint">⚠️ 보관함 최신 정보를 불러오지 못해 마지막으로 받은 수량을 보여 주고 있어요.</p>
                <button type="button" className="small-button" disabled={!online} onClick={() => getVillageConnection()?.refreshMyHome()}>
                  다시 불러오기
                </button>
              </div>
            )}
            {storage.length === 0 ? (
              <p className="admin-empty">보관함이 비어 있어요. 놓인 가구를 보관함에 넣으면 여기에 모여요.</p>
            ) : (
              <ul className="admin-list" data-testid="home-storage">
                {HOME_FURNITURE_KINDS.filter((k) => storage.some((s) => s.kind === k)).map((kind) => {
                  const qty = storage.find((s) => s.kind === kind)?.quantity ?? 0;
                  return (
                    <li key={kind} className="bag-row">
                      <div className="bag-row-main">
                        <strong>
                          <span aria-hidden>{HOME_FURNITURE_INFO[kind].emoji}</span> {HOME_FURNITURE_INFO[kind].name}{' '}
                          <span className="bag-qty">×{qty}</span>
                        </strong>
                      </div>
                      <button type="button" className="small-button" disabled={busy || qty < 1} onClick={() => place(kind)}>
                        놓기
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </>
        )}
      </section>
      <section aria-label="놓인 가구">
        <h3 className="home-section-title">🏠 놓인 가구 {home ? `(${home.furniture.length})` : ''}</h3>
        {!home || home.furniture.length === 0 ? (
          <p className="admin-empty">놓인 가구가 없어요.</p>
        ) : (
          <ul className="admin-list">
            {home.furniture.map((f) => {
              const removing = pending?.action === 'remove' && pending.furnitureId === f.id;
              const step = homeRotStepOf(f.rotY);
              return (
                <li key={f.id} className="bag-row">
                  <div className="bag-row-main">
                    <strong>
                      <span aria-hidden>{HOME_FURNITURE_INFO[f.kind].emoji}</span> {furnitureName(f.kind)}
                    </strong>
                    <span className="admin-meta">
                      ({f.x.toFixed(2)}, {f.z.toFixed(2)}) · {step === null ? '' : ROT_STEP_LABELS[step]}
                    </span>
                  </div>
                  <div className="home-row-actions">
                    <button type="button" className="small-button" disabled={busy} onClick={() => move(f.id)}>
                      이동
                    </button>
                    <button
                      type="button"
                      className="small-button"
                      disabled={busy}
                      onClick={() => useHomeEditStore.getState().requestRemove(f.id)}
                    >
                      {removing ? '넣는 중…' : '보관함에 넣기'}
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>
      <p className="admin-hint">가구 꾸미기는 내 집 안에서만 할 수 있어요. 최종 배치는 서버가 확인해요.</p>
    </div>
  );
}

/* ───────── 편집 조작판 ───────── */

/** 누르고 있으면 반복하는 버튼 (터치·마우스 공통). 기본 동작(스크롤·확대·포커스)은 막는다 */
function HoldButton({ label, onPress, disabled, className, children }: { label: string; onPress: () => void; disabled?: boolean; className?: string; children: ReactNode }) {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stop = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  };
  useEffect(() => stop, []);
  const down = (e: ReactPointerEvent<HTMLButtonElement>) => {
    e.preventDefault();
    if (disabled) return;
    stop();
    onPress();
    const repeat = (delay: number) => {
      timer.current = setTimeout(() => {
        onPress();
        repeat(110);
      }, delay);
    };
    repeat(380);
  };
  return (
    <button
      type="button"
      tabIndex={-1}
      className={className ?? 'edit-pad-button'}
      aria-label={label}
      disabled={disabled}
      onPointerDown={down}
      onPointerUp={stop}
      onPointerLeave={stop}
      onPointerCancel={stop}
      onContextMenu={(e) => e.preventDefault()}
      // 키보드(Tab+Space)로 누를 때
      onClick={(e) => {
        if (e.detail === 0 && !disabled) onPress();
      }}
    >
      {children}
    </button>
  );
}

export function HomeEditPanel() {
  const target = useHomeEditStore((s) => s.target);
  const draft = useHomeEditStore((s) => s.draft);
  const check = useHomeEditStore((s) => s.check);
  const notice = useHomeEditStore((s) => s.notice);
  const pending = useHomeEditStore((s) => s.pending);
  const bagOpen = useUiStore((s) => s.bagOpen);
  if (!target || !draft || bagOpen) return null;

  const store = useHomeEditStore.getState();
  const nudge = (dir: NudgeDir) => () => store.nudge(dir);
  const ok = check?.ok === true;
  const sending = pending !== null && pending.action !== 'remove';
  const title = `${HOME_FURNITURE_INFO[target.kind].emoji} ${furnitureName(target.kind)} ${target.type === 'place' ? '놓기' : '옮기기'}`;

  return (
    <div className="home-edit-wrap">
      <div className="hud-card home-edit-panel" role="group" aria-label="가구 배치">
        <div className="home-edit-head">
          <strong>{title}</strong>
          <span className="home-edit-meta">
            {ROT_STEP_LABELS[draft.rotStep]} · ({draft.x.toFixed(2)}, {draft.z.toFixed(2)})
          </span>
        </div>
        <div className={`home-edit-status ${ok ? 'ok' : 'bad'}`} role="status" aria-live="polite">
          {sending ? '⏳ 서버에 저장하는 중…' : ok ? '✅ 놓을 수 있어요' : `⛔ 놓을 수 없어요 — ${check && !check.ok ? check.reason : ''}`}
        </div>
        {notice && <div className="home-edit-notice">{notice}</div>}
        <div className="home-edit-controls">
          <div className="edit-pad" aria-label="옮기기">
            <span />
            <HoldButton label="위로" onPress={nudge('up')} disabled={sending}>
              ▲
            </HoldButton>
            <span />
            <HoldButton label="왼쪽으로" onPress={nudge('left')} disabled={sending}>
              ◀
            </HoldButton>
            <span />
            <HoldButton label="오른쪽으로" onPress={nudge('right')} disabled={sending}>
              ▶
            </HoldButton>
            <span />
            <HoldButton label="아래로" onPress={nudge('down')} disabled={sending}>
              ▼
            </HoldButton>
            <span />
          </div>
          <div className="home-edit-rotate">
            <HoldButton label="반시계 방향으로 돌리기 (Q)" onPress={() => store.rotate(1)} disabled={sending}>
              ⟲
            </HoldButton>
            <HoldButton label="시계 방향으로 돌리기 (E)" onPress={() => store.rotate(-1)} disabled={sending}>
              ⟳
            </HoldButton>
          </div>
          <div className="home-edit-actions">
            <button type="button" className="start-button home-edit-confirm" disabled={!ok || pending !== null} onClick={() => store.confirm()}>
              {sending ? '저장 중…' : target.type === 'place' ? '배치하기' : '이동하기'}
            </button>
            <button type="button" className="small-button" onClick={() => store.cancel()}>
              취소
            </button>
          </div>
        </div>
        <div className="home-edit-help">
          <kbd>방향키</kbd> 0.25 m · <kbd>Shift</kbd>+방향키 0.05 m · <kbd>Q</kbd>/<kbd>E</kbd> 회전 · <kbd>Enter</kbd> 확정 · <kbd>Esc</kbd> 취소
        </div>
      </div>
    </div>
  );
}

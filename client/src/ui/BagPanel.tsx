import { useEffect, useRef, useState } from 'react';
import {
  COLLECTIBLES,
  CURRENCY,
  DECORATIONS,
  PETS,
  checkDecorationSpot,
  getCollectible,
  getDecoration,
  resolveMusicSettings,
} from '@little-forest/shared';
import { previewMusicVolume } from '../sound/music';
import { localPose } from '../game/interaction/interactables';
import { getVillageConnection } from '../net/villageConnection';
import { useNetworkStore } from '../net/networkStore';
import { useProgressStore } from '../progress/progressStore';
import { useSocialStore } from '../social/socialStore';
import { HomeFurnitureTab, useInOwnHome } from './HomeEditUi';
import { splitBagSections } from './bagSections';
import { setActivePet } from '../pets/petActions';
import { usePetStore } from '../pets/petStore';
import { useTimeModeStore } from '../settings/timeModeStore';
import { PHASE_INFO, TIME_MODES } from '../game/environment/dayNight';

type Tab = 'bag' | 'collection' | 'decorations' | 'pets' | 'furniture' | 'settings';

/**
 * 가방 창 (B 키). 보이는 값은 모두 서버(DB)가 보내 준 것.
 * 연결이 끊기면 마지막으로 받은 값을 그대로 보여 주고 "연결 끊김" 표시를 한다.
 */
export function BagPanel({ onClose }: { onClose: () => void }) {
  const [tab, setTab] = useState<Tab>('bag');
  const progress = useProgressStore((s) => s.progress);
  const status = useNetworkStore((s) => s.status);
  const online = status === 'connected';
  // 개인 집 4-4단계: 내 집 안에서만 "가구" 탭 (공용 집·마을에서는 보이지 않는다)
  const atHome = useInOwnHome();
  const shown: Tab = tab === 'furniture' && !atHome ? 'bag' : tab;

  return (
    <div className="menu-backdrop" onClick={onClose}>
      <div className="hud-card admin-panel bag-panel" role="dialog" aria-modal="true" aria-label="가방" onClick={(e) => e.stopPropagation()}>
        <header className="admin-head">
          <h2>🎒 가방</h2>
          <span className="bag-currency" title={CURRENCY.name}>
            {CURRENCY.emoji} {progress ? progress.currency.toLocaleString('ko-KR') : '–'} {CURRENCY.name}
          </span>
          <button type="button" className="message-close" onClick={onClose} aria-label="닫기">
            ✕
          </button>
        </header>
        {!online && progress && (
          <div className="gate-notice error">연결이 끊겨 있어요. 마지막으로 저장된 내용을 보여 주고 있어요. 다시 연결되면 서버의 최신 내용으로 바뀌어요.</div>
        )}
        <div className="gate-tabs" role="tablist">
          {(
            [
              ['bag', '가방'],
              ['collection', '도감'],
              ['decorations', '장식물'],
              ['pets', '반려동물'],
              ['furniture', '가구'],
              ['settings', '설정'],
            ] as const
          )
            .filter(([id]) => id !== 'furniture' || atHome)
            .map(([id, label]) => (
            <button key={id} type="button" role="tab" aria-selected={shown === id} onClick={() => setTab(id)}>
              {label}
            </button>
          ))}
        </div>
        {/* 탭 내용 칸: 창 높이를 넘으면 이 칸만 스크롤 (제목·탭은 고정) */}
        <div className="bag-panel-body">
        {!progress ? (
          <p className="admin-empty">{online ? '불러오는 중…' : '마을 서버에 연결되면 가방을 열 수 있어요.'}</p>
        ) : shown === 'bag' ? (
          <BagTab />
        ) : shown === 'collection' ? (
          <CollectionTab />
        ) : shown === 'decorations' ? (
          <DecorationsTab online={online} onPlaced={onClose} />
        ) : shown === 'pets' ? (
          <PetsTab online={online} />
        ) : shown === 'furniture' ? (
          <HomeFurnitureTab online={online} onStart={onClose} />
        ) : (
          <SettingsTab />
        )}
        </div>
      </div>
    </div>
  );
}

function BagTab() {
  const inventory = useProgressStore((s) => s.progress?.inventory ?? []);
  if (inventory.length === 0) return <p className="admin-empty">가방이 비어 있어요. 꽃을 따거나 연못에서 낚시해 보세요!</p>;
  // 업데이트 3-C: 광석은 아래 '⛏️ 광석' 구역에 따로 모은다 (없으면 구역을 그리지 않음)
  const { items, ores } = splitBagSections(inventory);
  return (
    <>
      {items.length > 0 && <BagGrid items={items} />}
      {ores.length > 0 && (
        <section className="bag-section" aria-label="광석">
          <h3 className="bag-section-title">⛏️ 광석</h3>
          <BagGrid items={ores} />
        </section>
      )}
    </>
  );
}

function BagGrid({ items }: { items: readonly { itemId: string; quantity: number }[] }) {
  return (
    <ul className="bag-grid">
      {items.map((it) => {
        const def = getCollectible(it.itemId);
        return (
          <li key={it.itemId} className="bag-slot" title={def?.description}>
            <span className="bag-emoji" aria-hidden>
              {def?.emoji ?? '❔'}
            </span>
            <span className="bag-name">{def?.name ?? it.itemId}</span>
            <span className="bag-qty">×{it.quantity}</span>
          </li>
        );
      })}
    </ul>
  );
}

function CollectionTab() {
  const collection = useProgressStore((s) => s.progress?.collection ?? []);
  const found = new Map(collection.map((c) => [c.itemId, c.firstCollectedAt]));
  return (
    <>
      <p className="admin-hint">
        모은 종류 {found.size} / {COLLECTIBLES.length} — 꽃밭·나무·연못·텃밭에서 모을 수 있어요.
      </p>
      <ul className="bag-grid">
        {COLLECTIBLES.map((c) => {
          const at = found.get(c.id);
          return (
            <li key={c.id} className={at ? 'bag-slot' : 'bag-slot locked'} title={at ? c.description : '아직 못 찾았어요'}>
              <span className="bag-emoji" aria-hidden>
                {at ? c.emoji : '❔'}
              </span>
              <span className="bag-name">{at ? c.name : '???'}</span>
              {at && <span className="bag-qty">{new Date(at).toLocaleDateString('ko-KR', { month: 'short', day: 'numeric' })}</span>}
            </li>
          );
        })}
      </ul>
    </>
  );
}

/** 내 앞쪽에서 놓을 수 있는 자리 찾기 (최종 확인은 서버가 한다) */
function findSpotInFront() {
  const placed = useProgressStore.getState().decorations;
  const tries = [0, 0.5, -0.5, 1, -1, 1.6, -1.6, Math.PI];
  for (const dist of [1.3, 1.9]) {
    for (const t of tries) {
      const a = localPose.rotY + t;
      const x = localPose.x + Math.sin(a) * dist;
      const z = localPose.z + Math.cos(a) * dist;
      if (checkDecorationSpot(x, z, localPose, placed).ok) return { x, z, rotY: a + Math.PI };
    }
  }
  return null;
}

function DecorationsTab({ online, onPlaced }: { online: boolean; onPlaced: () => void }) {
  const owned = useProgressStore((s) => s.progress?.decorations ?? []);
  const village = useProgressStore((s) => s.village);
  const role = useProgressStore((s) => s.role);
  const canDecorate = role === 'owner' || village?.settings.membersCanDecorate !== false;
  const placedCount = useProgressStore((s) => s.decorations.length);

  const place = (itemId: string) => {
    const spot = findSpotInFront();
    if (!spot) {
      useSocialStore.getState().toast('앞쪽에 놓을 자리가 없어요. 넓은 곳으로 가 주세요.', 'warn');
      return;
    }
    if (getVillageConnection()?.placeDecoration(itemId, spot.x, spot.z, spot.rotY)) onPlaced();
  };

  return (
    <>
      <p className="admin-hint">
        내 앞에 놓아요. 다가가서 <kbd>E</kbd> 로 다시 치울 수 있어요. (마을에 {placedCount}개)
        {!canDecorate && ' — 이 마을은 지금 관리자만 장식물을 놓을 수 있어요.'}
      </p>
      {owned.length === 0 ? (
        <p className="admin-empty">가진 장식물이 없어요.</p>
      ) : (
        <ul className="admin-list">
          {owned.map((d) => {
            const def = getDecoration(d.itemId);
            return (
              <li key={d.itemId} className="bag-row">
                <div className="bag-row-main">
                  <strong>
                    {def?.emoji} {def?.name ?? d.itemId} <span className="bag-qty">×{d.quantity}</span>
                  </strong>
                  <span className="admin-meta">{def?.description}</span>
                </div>
                <button type="button" className="small-button" disabled={!online || !canDecorate} onClick={() => place(d.itemId)}>
                  놓기
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <p className="admin-hint">장식물 종류: {DECORATIONS.map((d) => `${d.emoji} ${d.name}`).join(' · ')}</p>
    </>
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
 * 업데이트 7-A: 시간대 (자동 = 내 시계 따라 / 아침·낮·밤 고정). 내 브라우저에만 저장한다.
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
        {mode === 'auto' ? ' — 내 기기 시계를 따라가요.' : ' — 고정했어요.'} 이 설정은 이 기기에만 저장돼요.
      </p>
    </div>
  );
}

function SettingsTab() {
  const settings = useProgressStore((s) => s.settings);
  const pending = useProgressStore((s) => s.pending);
  const saving = useProgressStore((s) => s.saving);
  const update = useProgressStore((s) => s.updateSettings);
  const players = useNetworkStore((s) => s.players);
  const nameOf = (id: string) => players.find((p) => p.userId === id)?.name ?? '지금 마을에 없는 친구';

  return (
    <div className="bag-settings">
      <label className="check-row">
        <input type="checkbox" checked={settings.chatOpen} onChange={(e) => update((s) => ({ ...s, chatOpen: e.target.checked }))} />
        채팅창 펼쳐 두기
      </label>
      <label className="check-row">
        <input
          type="checkbox"
          checked={settings.soundOn !== false}
          onChange={(e) => update((s) => ({ ...s, soundOn: e.target.checked }))}
        />
        자연 소리·효과음 듣기
      </label>
      <MusicSettings />
      <TimeSettings />
      <div>
        <strong>채팅을 숨긴 친구</strong>
        {settings.mutedUserIds.length === 0 ? (
          <p className="admin-empty">없어요. 왼쪽 위 친구 목록의 🔈 버튼으로 숨길 수 있어요.</p>
        ) : (
          <ul className="admin-list">
            {settings.mutedUserIds.map((id) => (
              <li key={id} className="bag-row">
                <span className="bag-row-main">🔇 {nameOf(id)}</span>
                <button
                  type="button"
                  className="small-button"
                  onClick={() => update((s) => ({ ...s, mutedUserIds: s.mutedUserIds.filter((x) => x !== id) }))}
                >
                  다시 보기
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      <p className="admin-hint" aria-live="polite">
        {saving ? '💾 저장하는 중…' : pending ? '⚠️ 아직 서버에 저장하지 못했어요. 다시 연결되면 저장해요.' : '✅ 설정은 계정에 저장돼요 (다른 기기에서도 같아요).'}
      </p>
    </div>
  );
}

/** 업데이트 6-1A: 내 반려동물 — 데리고 다닐 한 마리 고르기 (바뀐 값은 서버 답으로만) */
function PetsTab({ online }: { online: boolean }) {
  const pets = usePetStore((s) => s.pets);
  const active = usePetStore((s) => s.activePet);
  const busy = usePetStore((s) => s.busy);
  const loaded = usePetStore((s) => s.loaded);
  const notice = usePetStore((s) => s.notice);
  if (!loaded) return <p className="admin-empty">{online ? '불러오는 중…' : '마을 서버에 연결되면 볼 수 있어요.'}</p>;
  if (pets.length === 0) return <p className="admin-empty">아직 함께하는 반려동물이 없어요. 포근이의 상점에서 만나 보세요! 🐾</p>;
  const disabled = !online || busy;
  return (
    <>
      <p className="admin-hint">데리고 다니는 친구는 한 마리예요. 나머지는 집에서 쉬어요.</p>
      <ul className="admin-list">
        {pets.map((p) => {
          const def = PETS[p.kind];
          const withMe = active === p.kind;
          return (
            <li key={p.kind} className={withMe ? 'bag-row pet-row active' : 'bag-row pet-row'}>
              <span className="bag-emoji" aria-hidden>
                {def.emoji}
              </span>
              <div className="bag-row-main">
                <strong>{p.nickname ?? def.name}</strong>
                <span className="admin-meta">{withMe ? '함께 다니는 중 💕' : '집에서 쉬는 중'}</span>
              </div>
              {withMe ? (
                <button type="button" className="small-button" disabled={disabled} onClick={() => setActivePet(null)}>
                  집에서 쉬게 하기
                </button>
              ) : (
                <button type="button" className="small-button" disabled={disabled} onClick={() => setActivePet(p.kind)}>
                  데리고 다니기
                </button>
              )}
            </li>
          );
        })}
      </ul>
      {notice && <p className="shop-notice error">{notice}</p>}
    </>
  );
}

import { useEffect, useState } from 'react';
import { NAME_MAX_LENGTH, PET_TREAT_DAILY_MAX, PETS, isHideSeekSpace, petDisplayName } from '@little-forest/shared';
import { useNetworkStore } from '../net/networkStore';
import { feedPet, playPet, renamePet } from '../pets/petCareActions';
import { petCareView, treatOptions } from '../pets/petCareModel';
import { usePetStore } from '../pets/petStore';
import { useProgressStore } from '../progress/progressStore';
import { useQuestStore } from '../quest/questStore';
import { useUiStore } from '../store/uiStore';
import { strokeMyPet } from '../game/interaction/interactables';
import { useCompactHud } from './compactHud';
import { petFoldDelay } from './compactModel';
import { useHudPopup } from './hudPopup';

/**
 * 업데이트 19-A: 🐾 반려동물 막대 — 데리고 다니는 반려동물이 있을 때만, 화면 왼쪽 아래 내 캐릭터 카드 옆.
 * 이름·♥ 단계, 🍎 간식 주기, ✏️ 이름 짓기. 새 키 없이 버튼으로만 (휴대폰도 같다).
 * 업데이트 26-0: 휴대폰에서는 동그란 단추 하나 — 누르면 펼쳐지고(🤚 쓰다듬기 포함), 5초 동안 안 쓰면 접힌다.
 * 좋아함·친밀도·하루 한도·차감은 모두 서버·DB 가 정한다 — 여기서는 보여 주고 "줄래요" 만 보낸다.
 */
export function PetBar() {
  const status = useNetworkStore((s) => s.status);
  const active = usePetStore((s) => s.activePet);
  const pet = usePetStore((s) => s.pets.find((p) => p.kind === s.activePet));
  const busy = usePetStore((s) => s.careBusy);
  const inventory = useProgressStore((s) => s.progress?.inventory);
  // 다른 창이 열려 있거나 대화 중에는 숨긴다
  const hidden = useUiStore((s) => s.bagOpen || s.shopOpen || s.smithOpen || s.cookOpen || s.menuOpen || s.questJournalOpen || s.adminOpen);
  const talking = useQuestStore((s) => s.panel !== null);
  const inHide = useNetworkStore((s) => isHideSeekSpace(s.selfSpace));
  const [mode, setMode] = useState<'none' | 'treat' | 'name'>('none');
  const [draft, setDraft] = useState('');
  const compact = useCompactHud();
  const [open, setOpen] = useHudPopup('pet');
  /** 휴대폰: 단추를 쓸 때마다 늘려 접히는 시간을 다시 잰다 */
  const [used, setUsed] = useState(0);

  // 반려동물이 바뀌거나 창이 열리면 작은 창은 닫는다
  useEffect(() => setMode('none'), [active, hidden, talking]);

  // 휴대폰: 접히면 간식·이름 창도 닫고, 안 쓰면 저절로 접는다
  useEffect(() => {
    if (compact && !open) setMode('none');
  }, [compact, open]);
  useEffect(() => {
    const delay = compact ? petFoldDelay(open, mode !== 'none') : null;
    if (delay === null) return;
    const id = setTimeout(() => setOpen(false), delay);
    return () => clearTimeout(id);
  }, [compact, open, mode, used]);

  // 업데이트 20-C: 숨바꼭질 숲에서는 반려동물이 따라다니지 않는다
  if (inHide || !active || !pet || status !== 'connected' || hidden || talking) return null;
  const view = petCareView(pet);
  const options = treatOptions(pet, inventory ?? []);
  const defName = PETS[active].name;

  const bar = (
    <div className="hud-card pet-bar" role="group" aria-label={`${view.name} 돌보기`} onClick={() => setUsed((n) => n + 1)}>
      <span className="pet-bar-emoji" aria-hidden>
        {view.emoji}
      </span>
      <div className="pet-bar-info">
        <span className="pet-bar-name">{view.name}</span>
        <span className="pet-bar-hearts" title={view.toNext === null ? '가장 가까워요!' : `다음 단계까지 ${view.toNext}`} aria-label={`친밀도 ${view.level}단계`}>
          {view.hearts}
        </span>
      </div>
      {compact && (
        <button type="button" className="pet-bar-button" aria-label="쓰다듬기" onClick={() => strokeMyPet()}>
          🤚
        </button>
      )}
      <button
        type="button"
        className="pet-bar-button"
        aria-label="간식 주기"
        aria-expanded={mode === 'treat'}
        disabled={busy}
        onClick={() => setMode(mode === 'treat' ? 'none' : 'treat')}
      >
        🍎
      </button>
      <button
        type="button"
        className="pet-bar-button"
        aria-label="공놀이"
        title={`공놀이 (오늘 친밀도 ${view.playsToday}/${view.playsMax})`}
        onClick={() => {
          setMode('none');
          playPet();
        }}
      >
        🎾
      </button>
      <button
        type="button"
        className="pet-bar-button"
        aria-label="이름 짓기"
        aria-expanded={mode === 'name'}
        disabled={busy}
        onClick={() => {
          setDraft(pet.nickname ?? '');
          setMode(mode === 'name' ? 'none' : 'name');
        }}
      >
        ✏️
      </button>

      {mode === 'treat' && (
        <div className="pet-pop" role="dialog" aria-label="간식 고르기">
          <div className="pet-pop-title">
            간식 주기 <span className="pet-pop-meta">오늘 {view.treatsToday}/{PET_TREAT_DAILY_MAX}</span>
          </div>
          {!view.canFeedMore ? (
            <p className="pet-pop-empty">배가 불러요~ 내일 또 주세요. 🐾</p>
          ) : options.length === 0 ? (
            <p className="pet-pop-empty">줄 간식이 없어요. 사과·산딸기·복숭아·해바라기·물고기를 모아 보세요!</p>
          ) : (
            <ul className="pet-pop-list">
              {options.map((o) => (
                <li key={o.itemId}>
                  <button
                    type="button"
                    className="pet-treat"
                    disabled={busy}
                    onClick={() => {
                      if (feedPet(o.itemId)) setMode('none');
                    }}
                  >
                    <span aria-hidden>{o.emoji}</span> {o.name} <span className="pet-treat-count">×{o.quantity}</span>
                    {o.taste === 'love' && <span className="pet-treat-love" title="좋아해요!">❤</span>}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {mode === 'name' && (
        <form
          className="pet-pop"
          aria-label="이름 짓기"
          onSubmit={(e) => {
            e.preventDefault();
            if (renamePet(active, draft)) setMode('none');
          }}
        >
          <div className="pet-pop-title">{petDisplayName(active, pet.nickname)} 이름 짓기</div>
          <input
            className="pet-name-input"
            value={draft}
            maxLength={NAME_MAX_LENGTH}
            placeholder={`${defName} (비우면 지워요)`}
            aria-label="반려동물 이름"
            autoFocus
            onChange={(e) => setDraft(e.target.value)}
          />
          <div className="pet-pop-actions">
            <button type="submit" className="small-button" disabled={busy}>
              저장
            </button>
            <button type="button" className="small-button" onClick={() => setMode('none')}>
              닫기
            </button>
          </div>
        </form>
      )}
    </div>
  );
  if (!compact) return bar;
  return (
    <div className="pet-compact" data-hud-popup="pet">
      {open && bar}
      <button type="button" className="hud-card pet-toggle" aria-expanded={open} aria-label={`${view.name} 돌보기 ${open ? '접기' : '펼치기'}`} onClick={() => setOpen(!open)}>
        {view.emoji}
      </button>
    </div>
  );
}

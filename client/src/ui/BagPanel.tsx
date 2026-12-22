import { openOutfitPanel } from '../outfits/outfitActions';
import { ownedToolLines } from '../smith/oreCraftModel';
import { useEffect, useRef, useState } from 'react';
import {
  EQUIPMENT_TIERS,
  COLLECTIBLES,
  CURRENCY,
  DECORATIONS,
  PETS,
  type OwnedPet,
  VILLAGER_COLLIDER_RADIUS,
  checkDecorationSpot,
  getCollectible,
  getDecoration,
  isBattleSpace,
  isBuffItemId,
  isUsableItemId,
  COLLECTION_REWARDS,
  SPECIAL_TITLES,
  collectionRewardProgress,
  titleLabel,
} from '@little-forest/shared';
import { tryEat } from '../game/combat/combatActions';
import { localPose } from '../game/interaction/interactables';
import { villagerTargets } from '../activity/activityStore';
import { getVillageConnection } from '../net/villageConnection';
import { useNetworkStore } from '../net/networkStore';
import { NO_COLLECTION, NO_DECORATIONS, NO_INVENTORY, useProgressStore } from '../progress/progressStore';
import { useSocialStore } from '../social/socialStore';
import { HomeFurnitureTab, useInOwnHome } from './HomeEditUi';
import { VillagerFriendsList } from './VillagerFriendsList';
import { splitBagSections } from './bagSections';
import { collectionCell } from '../collection/catchHints';
import { useGear } from '../game/combat/combatStore';
import { equipmentSummary } from '../smith/smithModel';
import { setActivePet } from '../pets/petActions';
import { petCareView } from '../pets/petCareModel';
import { usePetStore } from '../pets/petStore';
import { useCollectionStore } from '../collection/collectionStore';
import { claimCollectionReward, setTitle } from '../collection/collectionActions';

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
          {/* 업데이트 8-3B: 도토리·은색 동전 두 줄 */}
          <div className="bag-money">
          <span className="bag-currency" title={CURRENCY.name}>
            {CURRENCY.emoji} {progress ? progress.currency.toLocaleString('ko-KR') : '–'} {CURRENCY.name}
          </span>
          <span className="bag-currency" title="은색 동전">
            🪙 {progress ? (progress.inventory.find((i) => i.itemId === 'silver_coin')?.quantity ?? 0).toLocaleString('ko-KR') : '–'} 은색 동전
          </span>
          </div>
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
  const inventory = useProgressStore((s) => s.progress?.inventory ?? NO_INVENTORY);
  if (inventory.length === 0)
    return (
      <>
        <EquipmentSection />
        <p className="admin-empty">가방이 비어 있어요. 꽃을 따거나 연못에서 낚시해 보세요!</p>
      </>
    );
  // 업데이트 3-C: 광석은 아래 '⛏️ 광석' 구역에 따로 모은다 (없으면 구역을 그리지 않음)
  const { items, ores } = splitBagSections(inventory);
  return (
    <>
      <EquipmentSection />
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

/** 업데이트 8-3C: 가방 맨 위 '장비' 구역 — 지금 칼·갑옷과 능력치 (방 상태의 서버 값) */
function EquipmentSection() {
  const selfId = useNetworkStore((s) => s.selfSessionId);
  const gear = useGear(selfId);
  const sum = equipmentSummary(gear);
  return (
    <section className="bag-equipment" aria-label="장비">
      <h3 className="bag-equipment-title">⚔️ 장비</h3>
      <div className="bag-equipment-rows">
        <span className="bag-equipment-item">
          <span className="smithy-icon small" style={{ background: EQUIPMENT_TIERS[gear.weapon].color }} aria-hidden>
            🗡️
          </span>
          {sum.weapon}
        </span>
        <span className="bag-equipment-item">
          <span className="smithy-icon small" style={{ background: EQUIPMENT_TIERS[gear.armor].color }} aria-hidden>
            🛡️
          </span>
          {sum.armor}
        </span>
      </div>
      {/* 업데이트 25-B: 가진 생활 도구 (가지고만 있으면 효과) */}
      {ownedToolLines(gear).length > 0 && (
        <ul className="bag-tools" aria-label="생활 도구">
          {ownedToolLines(gear).map((t) => (
            <li key={t.name} className="bag-equipment-item" title={t.effect}>
              <span aria-hidden>{t.emoji}</span> {t.name}
            </li>
          ))}
        </ul>
      )}
      {/* 업데이트 22-A: 옷 입기 */}
      <button type="button" className="small-button bag-outfit-button" onClick={() => openOutfitPanel()}>
        👕 옷 입기
      </button>
      <span className="bag-equipment-stats">
        공격력 {sum.attack} · 최대 HP {sum.maxHp} · 방어력 {sum.defense}
        {gear.weapon === 0 && gear.armor === 0 && ' — 광산 길 남쪽 대장간의 뚝딱에게 장비를 만들어 달라고 해 보세요'}
      </span>
    </section>
  );
}

function BagGrid({ items }: { items: readonly { itemId: string; quantity: number }[] }) {
  // 업데이트 8-4: 모험의 숲에서는 복숭아·레몬에 "먹기" 버튼
  const inForest = useNetworkStore((s) => isBattleSpace(s.selfSpace));
  const online = useNetworkStore((s) => s.status === 'connected');
  return (
    <ul className="bag-grid">
      {items.map((it) => {
        const def = getCollectible(it.itemId);
        const id = it.itemId;
        return (
          <li key={it.itemId} className="bag-slot" title={def?.description}>
            <span className="bag-emoji" aria-hidden>
              {def?.emoji ?? '❔'}
            </span>
            <span className="bag-name">{def?.name ?? it.itemId}</span>
            <span className="bag-qty">×{it.quantity}</span>
            {inForest && isUsableItemId(id) && (
              <button type="button" className="bag-eat" disabled={!online} onClick={() => tryEat(id, { fromBag: true })}>
                {isBuffItemId(id) ? '쓰기' : '먹기'}
              </button>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** 업데이트 26-B: 도감 탭 = 모을거리 / 주민 */
function CollectionTab() {
  const [view, setView] = useState<'items' | 'villagers'>('items');
  return (
    <>
      <div className="collection-views" role="group" aria-label="도감 종류">
        <button type="button" className="small-button" aria-pressed={view === 'items'} onClick={() => setView('items')}>
          📖 모을거리
        </button>
        <button type="button" className="small-button" aria-pressed={view === 'villagers'} onClick={() => setView('villagers')}>
          💗 주민
        </button>
      </div>
      {view === 'items' ? <CollectionItems /> : <VillagerFriendsList />}
    </>
  );
}

function CollectionItems() {
  const collection = useProgressStore((s) => s.progress?.collection ?? NO_COLLECTION);
  const found = new Map(collection.map((c) => [c.itemId, c.firstCollectedAt]));
  return (
    <>
      <CollectionRewards collected={[...found.keys()]} />
      <p className="admin-hint">
        모은 종류 {found.size} / {COLLECTIBLES.length} — 꽃밭·나무·연못·강·바다·텃밭·광산·모닥불 부엌, 마을 곤충에게서 모을 수 있어요.
      </p>
      <ul className="bag-grid">
        {COLLECTIBLES.map((c) => {
          const at = found.get(c.id);
          // 업데이트 22-C: 물고기·곤충은 못 잡았어도 회색 그림자와 나오는 때·곳을 보여 준다
          const cell = collectionCell(c, at !== undefined);
          return (
            <li key={c.id} className={at ? 'bag-slot' : 'bag-slot locked'} title={cell.title}>
              <span className={cell.shadow ? 'bag-emoji collection-shadow' : 'bag-emoji'} aria-hidden>
                {cell.emoji}
              </span>
              <span className="bag-name">{cell.name}</span>
              {at && <span className="bag-qty">{new Date(at).toLocaleDateString('ko-KR', { month: 'short', day: 'numeric' })}</span>}
              {cell.hint && <span className="collection-hint">{cell.hint}</span>}
            </li>
          );
        })}
      </ul>
    </>
  );
}

/**
 * 업데이트 10: 도감 보상과 칭호. 조건을 채우면 "받기" (최종 확인은 서버·DB),
 * 받은 칭호는 "달기" 로 이름표 위에 단다 (모두에게 보인다).
 */
function CollectionRewards({ collected }: { collected: string[] }) {
  const online = useNetworkStore((s) => s.status === 'connected');
  const loaded = useCollectionStore((s) => s.loaded);
  const claimed = useCollectionStore((s) => s.claimed);
  const active = useCollectionStore((s) => s.activeTitle);
  const busy = useCollectionStore((s) => s.busy);
  const notice = useCollectionStore((s) => s.notice);
  const disabled = !online || busy || !loaded;
  return (
    <section className="bag-section" aria-label="도감 보상">
      <h3 className="bag-section-title">🏅 도감 보상 · 칭호</h3>
      <div className="collection-title-row">
        <span>
          지금 칭호: <strong>{active ? titleLabel(active) : '없음'}</strong>
        </span>
        {active && (
          <button type="button" className="small-button" disabled={disabled} onClick={() => setTitle(null)}>
            떼기
          </button>
        )}
      </div>
      <ul className="admin-list collection-rewards">
        {COLLECTION_REWARDS.map((r) => {
          const got = claimed.includes(r.id);
          const prog = collectionRewardProgress(r, collected);
          const gifts = [r.acorns > 0 ? `🌰 ${r.acorns}` : '', r.coins > 0 ? `🪙 ${r.coins}` : ''].filter(Boolean).join(' · ');
          return (
            <li key={r.id} className={`bag-row collection-reward${got ? ' claimed' : ''}${active === r.id ? ' active' : ''}`}>
              <span className="bag-emoji" aria-hidden>
                {got || prog.done ? r.emoji : '🔒'}
              </span>
              <div className="bag-row-main">
                <strong>「{r.title}」</strong>
                <span className="admin-meta">
                  {r.goal} · {prog.have}/{prog.need} · 보상 {gifts}
                </span>
                {!got && (
                  <div className="collection-bar" aria-hidden>
                    <span style={{ width: `${Math.round((prog.have / prog.need) * 100)}%` }} />
                  </div>
                )}
              </div>
              {got ? (
                active === r.id ? (
                  <span className="admin-meta">달고 있어요 ✨</span>
                ) : (
                  <button type="button" className="small-button" disabled={disabled} onClick={() => setTitle(r.id)}>
                    달기
                  </button>
                )
              ) : (
                <button type="button" className="small-button" disabled={disabled || !prog.done} onClick={() => claimCollectionReward(r.id)}>
                  받기
                </button>
              )}
            </li>
          );
        })}
        {/* 업데이트 20-C: 도감과 상관없이 받는 특별 칭호 (숨바꼭질을 한 판 끝내면 서버가 준다 — 여기서 받기는 없다) */}
        {SPECIAL_TITLES.map((t) => {
          const got = claimed.includes(t.id);
          return (
            <li key={t.id} className={`bag-row collection-reward${got ? ' claimed' : ''}${active === t.id ? ' active' : ''}`}>
              <span className="bag-emoji" aria-hidden>
                {got ? t.emoji : '🔒'}
              </span>
              <div className="bag-row-main">
                <strong>「{t.title}」</strong>
                <span className="admin-meta">{t.goal}</span>
              </div>
              {got ? (
                active === t.id ? (
                  <span className="admin-meta">달고 있어요 ✨</span>
                ) : (
                  <button type="button" className="small-button" disabled={disabled} onClick={() => setTitle(t.id)}>
                    달기
                  </button>
                )
              ) : (
                <span className="admin-meta">숨바꼭질을 해 봐요</span>
              )}
            </li>
          );
        })}
      </ul>
      {notice && <p className={`shop-notice ${notice.ok ? 'ok' : 'error'}`}>{notice.text}</p>}
    </section>
  );
}

/**
 * 내 앞쪽에서 놓을 수 있는 자리 찾기 (최종 확인은 서버가 한다).
 * 업데이트 9: 서버와 같은 공용 규칙 — 길·문 앞·다리·분수 둘레와 나·주민이 서 있는 자리는 피한다
 */
function findSpotInFront(itemId: string) {
  const placed = useProgressStore.getState().decorations;
  const occupants = [{ x: localPose.x, z: localPose.z }, ...[...villagerTargets.values()].map((v) => ({ x: v.x, z: v.z, radius: VILLAGER_COLLIDER_RADIUS }))];
  const tries = [0, 0.5, -0.5, 1, -1, 1.6, -1.6, Math.PI];
  for (const dist of [1.3, 1.9]) {
    for (const t of tries) {
      const a = localPose.rotY + t;
      const x = localPose.x + Math.sin(a) * dist;
      const z = localPose.z + Math.cos(a) * dist;
      if (checkDecorationSpot(x, z, localPose, placed, { itemId, occupants }).ok) return { x, z, rotY: a + Math.PI };
    }
  }
  return null;
}

function DecorationsTab({ online, onPlaced }: { online: boolean; onPlaced: () => void }) {
  const owned = useProgressStore((s) => s.progress?.decorations ?? NO_DECORATIONS);
  const village = useProgressStore((s) => s.village);
  const role = useProgressStore((s) => s.role);
  const canDecorate = role === 'owner' || village?.settings.membersCanDecorate !== false;
  const placedCount = useProgressStore((s) => s.decorations.length);

  const place = (itemId: string) => {
    const spot = findSpotInFront(itemId);
    if (!spot) {
      useSocialStore.getState().toast('앞쪽에 놓을 자리가 없어요. 길·문 앞을 피해 넓은 풀밭으로 가 주세요.', 'warn');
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

export function SettingsTab() {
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
      <p className="admin-hint">🔊 소리·배경음악·시간대는 <kbd>Esc</kbd> 메뉴의 "소리·시간대"에서 바꿀 수 있어요.</p>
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

/** 업데이트 19-A: 친밀도 ♥ 와 다음 단계까지의 막대, 오늘 준 간식 수 (서버가 보낸 값) */
function PetAffinity({ pet }: { pet: OwnedPet }) {
  const v = petCareView(pet);
  return (
    <span className="pet-affinity">
      <span className="pet-affinity-hearts" aria-label={`친밀도 ${v.level}단계`}>
        {v.hearts}
      </span>
      <span className="pet-affinity-bar" aria-hidden>
        <span style={{ width: `${Math.round(v.ratio * 100)}%` }} />
      </span>
      <span>
        {v.toNext === null ? '가장 가까워요!' : `다음까지 ${v.toNext}`} · 간식 {v.treatsToday}/{v.treatsMax} · 보물 {v.digsToday}/{v.digsMax}
      </span>
    </span>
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
                {/* 업데이트 19-A: 친밀도 ♥ · 다음 단계까지 · 오늘 간식 */}
                <PetAffinity pet={p} />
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

import { useEffect, useRef, useState } from 'react';
import { EQUIPMENT_TIERS, SLOT_EMOJI, SMITH_ID, SMITH_MAX_MESSAGE, SMITH_SHORT_MESSAGE, type EquipmentSlot } from '@little-forest/shared';
import { useQuestStore } from '../quest/questStore';
import { dailyInteraction } from '../quest/dailyJournal';
import { openDailyPanel } from '../quest/questActions';
import { useNetworkStore } from '../net/networkStore';
import { useProgressStore } from '../progress/progressStore';
import { useGear } from '../game/combat/combatStore';
import { craftEquipment, enhanceSword } from '../smith/smithActions';
import { enhanceCard } from '../smith/enhanceModel';
import { smithyCard } from '../smith/smithModel';
import { useSmithStore } from '../smith/smithStore';
import { SmithyToolsTab } from './SmithyToolsTab';

/** 업데이트 25-B: '🧰 도구' 탭 (구리·철 생활 도구·장식물) */
type SmithyTab = EquipmentSlot | 'tools';
const TABS: readonly [SmithyTab, string][] = [
  ['weapon', '칼 🗡️'],
  ['armor', '갑옷 🛡️'],
  ['tools', '도구 🧰'],
];

const HINT = '…필요한 걸 가져오면 만들어 주지. 아래 단계 장비는 녹여서 다시 쓴다. 흠.';

/**
 * 업데이트 8-3C 뚝딱의 대장간 창 (ShopPanel 모양).
 * 지금 장비는 방 상태(서버 값), 재료 가진 수는 가방(서버 값). 버튼을 누르면 서버 답이 올 때까지 잠긴다.
 */
export function SmithyPanel({ onClose }: { onClose: () => void }) {
  const [tab, setTab] = useState<SmithyTab>('weapon');
  const online = useNetworkStore((s) => s.status === 'connected');
  const selfId = useNetworkStore((s) => s.selfSessionId);
  const gear = useGear(selfId);
  const inventory = useProgressStore((s) => s.progress?.inventory ?? null);
  const ownedDecorations = useProgressStore((s) => s.progress?.decorations ?? null);
  const making = useSmithStore((s) => s.making);
  const pending = useSmithStore((s) => s.pending);
  const notice = useSmithStore((s) => s.notice);
  const sparkle = useSmithStore((s) => s.sparkle);
  // 업데이트 13: 뚝딱에게 오늘의 부탁이 있으면 대장간 안에서도 바로 듣거나 보고할 수 있게
  const dailyState = useQuestStore((s) => s.daily);
  const daily = dailyInteraction(dailyState, SMITH_ID, inventory);
  const have = (id: string) => inventory?.find((i) => i.itemId === id)?.quantity ?? 0;
  const slot: EquipmentSlot = tab === 'armor' ? 'armor' : 'weapon';
  const tier = slot === 'weapon' ? gear.weapon : gear.armor;
  const card = smithyCard(slot, tier, have);
  const enhancing = useSmithStore((s) => s.enhancing);
  const flash = useSmithStore((s) => s.enhanceFlash);
  const disabled = !online || !!pending || !!enhancing || !!making || inventory === null;
  // 업데이트 23-D: 다이아 칼이면 칼 탭에 "✨ 강화" 구역
  const enhance = tab === 'weapon' ? enhanceCard(gear, have) : null;

  return (
    <div className="menu-backdrop" onClick={onClose}>
      <div className="hud-card admin-panel shop-panel smithy-panel" role="dialog" aria-modal="true" aria-label="대장간" onClick={(e) => e.stopPropagation()}>
        <header className="admin-head">
          <div className="shop-title">
            <h2>🔨 대장간</h2>
            <span className="shop-keeper">🦫 뚝딱</span>
          </div>
          <span className="bag-currency" title="은색 동전">
            🪙 {inventory === null ? '–' : have('silver_coin').toLocaleString('ko-KR')}
          </span>
          <button type="button" className="message-close" onClick={onClose} aria-label="닫기">
            ✕
          </button>
        </header>
        {!online && <div className="gate-notice error">연결이 끊겨 있어요. 다시 연결되면 만들 수 있어요.</div>}
        {daily && daily.kind !== 'done' && (
          <button
            type="button"
            className="smithy-daily"
            onClick={() => {
              onClose();
              openDailyPanel(SMITH_ID);
            }}
          >
            <span aria-hidden>{daily.kind === 'claim' ? '❗' : '📋'}</span>
            <span>
              오늘의 부탁 「{daily.template.title}」 {daily.kind === 'offer' ? '듣기' : daily.kind === 'claim' ? '보고하기' : '진행 보기'}
            </span>
          </button>
        )}
        <div className="gate-tabs" role="tablist">
          {TABS.map(([id, label]) => (
            <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => setTab(id)}>
              {label}
            </button>
          ))}
        </div>

        {tab === 'tools' ? (
          <SmithyToolsTab
            gear={gear}
            have={have}
            decorationCount={(id) => ownedDecorations?.find((d) => d.itemId === id)?.quantity ?? 0}
            known={inventory !== null}
            disabled={disabled}
          />
        ) : (
          <>
        <div className={`smithy-current${sparkle?.slot === tab ? ' sparkle' : ''}`} key={sparkle?.slot === tab ? sparkle.at : 'still'}>
          <span className="smithy-icon" style={{ background: EQUIPMENT_TIERS[tier].color }} aria-hidden>
            {SLOT_EMOJI[slot]}
          </span>
          <div className="bag-row-main">
            <span className="smithy-label">지금</span>
            <span className="bag-name">{enhance ? enhance.name : card.name}</span>
            <span className="bag-qty">{enhance ? `공격력 ${enhance.attack}` : card.statsText}</span>
          </div>
          {sparkle?.slot === tab && <Sparkles />}
        </div>

        {enhance && (
          <div className={`smithy-next smithy-enhance${flash ? (flash.success ? ' win' : ' lose') : ''}${enhancing ? ' busy' : ''}`} key={flash?.at ?? 'enhance'}>
            <div className="smithy-next-head">
              <span className="smithy-icon small enhance-icon" aria-hidden>
                ✨
              </span>
              <span className="bag-name">강화 · 지금 +{enhance.plus}</span>
            </div>
            {enhance.next ? (
              <>
                <ul className="smithy-stats">
                  <li>
                    {enhance.next.name} · 공격력 {enhance.attack} → <b>{enhance.next.attack}</b>
                  </li>
                </ul>
                <ul className="smithy-costs" aria-label="강화에 필요한 것">
                  {enhance.next.costs.map((c) => (
                    <li key={c.itemId} className={`smithy-cost${c.enough ? ' ok' : ' short'}`}>
                      <span aria-hidden>{c.emoji}</span> {c.name}
                      <span className="smithy-cost-count">
                        {inventory === null ? '?' : c.have} / {c.quantity}
                      </span>
                    </li>
                  ))}
                </ul>
                <p className="smithy-odds" role="note">
                  성공 확률 <b>{enhance.next.successPct}%</b> · {enhance.next.warning}
                </p>
                <button
                  type="button"
                  className="small-button shop-action smithy-action enhance-action"
                  disabled={disabled || !enhance.next.canEnhance}
                  onClick={() => enhanceSword()}
                >
                  {enhancing ? '땅… 땅… 땅…' : enhance.next.canEnhance ? `✨ +${enhance.next.toPlus} 강화하기` : '🔒 강화하기'}
                </button>
                {!enhance.next.canEnhance && <p className="smithy-short">{SMITH_SHORT_MESSAGE}</p>}
              </>
            ) : (
              <p className="smithy-max">✨ 마검이 되었어요! 더 강해질 수 없어요.</p>
            )}
            {flash?.success && <Sparkles />}
          </div>
        )}

        {card.next ? (
          <div className="smithy-next">
            <div className="smithy-next-head">
              <span className="smithy-icon small" style={{ background: EQUIPMENT_TIERS[card.next.toTier].color }} aria-hidden>
                {SLOT_EMOJI[slot]}
              </span>
              <span className="bag-name">다음 단계 · {card.next.name}</span>
            </div>
            <ul className="smithy-stats">
              {card.next.stats.map((s) => (
                <li key={s.label}>
                  {s.label} {s.from} → <b>{s.to}</b>
                </li>
              ))}
            </ul>
            <ul className="smithy-costs" aria-label="필요한 것">
              {card.next.consumes && (
                <li className="smithy-cost ok">
                  <span aria-hidden>{SLOT_EMOJI[slot]}</span> {card.next.consumes} <span className="smithy-cost-note">(재료로 써요)</span>
                </li>
              )}
              {card.next.costs.map((c) => (
                <li key={c.itemId} className={`smithy-cost${c.enough ? ' ok' : ' short'}`}>
                  <span aria-hidden>{c.emoji}</span> {c.name}
                  <span className="smithy-cost-count">
                    {inventory === null ? '?' : c.have} / {c.quantity}
                  </span>
                </li>
              ))}
            </ul>
            <button
              type="button"
              className="small-button shop-action smithy-action"
              disabled={disabled || !card.next.canCraft}
              onClick={() => craftEquipment(slot, card.next!.toTier)}
            >
              {pending?.slot === tab ? '뚝딱뚝딱…' : card.next.canCraft ? `🔨 ${card.next.action}` : `🔒 ${card.next.action}`}
            </button>
            {!card.next.canCraft && <p className="smithy-short">{SMITH_SHORT_MESSAGE}</p>}
          </div>
        ) : enhance ? null : (
          <div className="smithy-next smithy-max">{SMITH_MAX_MESSAGE}</div>
        )}
          </>
        )}

        <p className={`shop-notice${notice ? (notice.ok ? ' ok' : ' error') : ''}`} aria-live="polite">
          {pending || enhancing || making ? '뚝딱이 망치질하는 중이에요… 🔨' : (notice?.text ?? HINT)}
        </p>
      </div>
    </div>
  );
}

/** 성공 반짝 (CSS 애니메이션, 1.2초 뒤 사라짐) */
function Sparkles() {
  const [on, setOn] = useState(true);
  const t = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    t.current = setTimeout(() => setOn(false), 1200);
    return () => {
      if (t.current) clearTimeout(t.current);
    };
  }, []);
  if (!on) return null;
  return (
    <span className="smithy-sparkles" aria-hidden>
      ✨<span>✨</span>
      <span>✨</span>
    </span>
  );
}

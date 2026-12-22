import { useEffect, useState, type MouseEvent } from 'react';
import {
  CURRENCY,
  SHOP_KEEPER_ID,
  dailyLines,
  fillQuestName,
  getCollectible,
  getDailyTemplate,
  getQuest,
  getVillager,
  questInteraction,
  type PlayerQuest,
  type QuestDef,
} from '@little-forest/shared';
import { useNetworkStore } from '../net/networkStore';
import { acceptQuest, claimQuest, closeQuestPanel, nextQuestFromSameVillager } from '../quest/questActions';
import { dailyInteraction, dailyObjectiveRows, dailyTrackerText, formatResetCountdown, type DailyObjectiveRow } from '../quest/dailyJournal';
import { useProgressStore } from '../progress/progressStore';
import { useQuestStore } from '../quest/questStore';
import { useUiStore } from '../store/uiStore';
import { openShop } from '../shop/shopActions';
import { useCompactHud } from './compactHud';
import { compactQuestLine } from './compactModel';

/**
 * Stage 5-4 퀘스트 화면.
 * - QuestPanel: 주민 대화 끝에 이어지는 부탁·진행 상황·보상 창 (대화창과 같은 모양)
 * - QuestTracker: 진행 중일 때 화면 왼쪽 위의 작은 진행 표시
 * 보이는 진행도·상태는 모두 서버가 보낸 값. 버튼을 누르면 서버 답이 올 때까지 잠긴다.
 */

/** 버튼은 포커스를 가져가지 않는다 (Enter 가 버튼 클릭 + 첫 버튼으로 두 번 눌리지 않도록) */
const noFocus = (e: MouseEvent) => e.preventDefault();

export function ObjectiveList({ quest, current }: { quest: QuestDef; current: PlayerQuest | null }) {
  return (
    <ul className="quest-objectives">
      {quest.objectives.map((o) => {
        const n = current?.progress[o.id] ?? 0;
        const done = n >= o.target;
        return (
          <li key={o.id} className={done ? 'done' : undefined}>
            <span aria-hidden>{o.emoji}</span> {o.label}{' '}
            <strong>
              {current ? n : 0} / {o.target}
            </strong>
            {done && <span aria-label="완료"> ✅</span>}
          </li>
        );
      })}
    </ul>
  );
}

export function QuestPanel() {
  const daily = useQuestStore((s) => s.panel?.daily === true);
  return daily ? <DailyQuestPanel /> : <ChainQuestPanel />;
}

function ChainQuestPanel() {
  const panel = useQuestStore((s) => s.panel);
  const state = useQuestStore((s) => s.state);
  const pending = useQuestStore((s) => s.pending);
  const notice = useQuestStore((s) => s.notice);
  const online = useNetworkStore((s) => s.status === 'connected');
  // 대사 속 {name} → 내 이름 (업데이트 2: 모모의 부탁처럼 이름을 부르는 대사)
  const myName = useNetworkStore((s) => s.players.find((p) => p.isSelf)?.name ?? '');
  if (!panel) return null;
  const def = getVillager(panel.villagerId);
  const it = questInteraction(state, panel.villagerId);
  const quest = panel.mode === 'thanks' ? getQuest(panel.questId ?? '') : it?.quest;
  if (!quest) return null;
  const current = state?.current && state.current.questId === quest.id ? state.current : null;
  const canNext = panel.mode === 'thanks' && it?.kind === 'offer';
  const busy = pending !== null || !online;

  let lines: string[];
  if (panel.mode === 'offer') lines = quest.intro;
  else if (panel.mode === 'claim') lines = [quest.readyLine];
  else if (panel.mode === 'thanks') lines = [quest.afterClaim];
  else lines = [quest.inProgress];
  lines = lines.map((l) => fillQuestName(l, myName));

  return (
    <div className="dialogue-wrap">
      <div className={`hud-card dialogue-box quest-box dialogue-${def?.species ?? 'rabbit'}`} role="dialog" aria-label={`${def?.name ?? '주민'}의 부탁`}>
        <div className="dialogue-portrait" aria-hidden>
          {def?.emoji ?? '🐾'}
        </div>
        <div className="dialogue-body">
          <div className="dialogue-name">
            {def?.name ?? '주민'}
            <span className="quest-title-chip">
              📜 {quest.title}
              {panel.mode === 'thanks' ? ' · 완료' : panel.mode === 'claim' ? ' · 보고하기' : panel.mode === 'progress' ? ' · 진행 중' : ''}
            </span>
          </div>
          {lines.map((l, i) => (
            <p key={i} className="dialogue-text">
              {l}
            </p>
          ))}
          {panel.mode !== 'thanks' && <ObjectiveList quest={quest} current={current} />}
          {panel.mode !== 'thanks' && (
            <p className="quest-reward">
              보상: {CURRENCY.emoji} 도토리 {quest.rewardCurrency}개
            </p>
          )}
          <p className={`quest-notice${notice ? (notice.ok ? ' ok' : ' error') : ''}`} aria-live="polite">
            {pending ? '확인하는 중이에요…' : (notice?.text ?? '')}
          </p>
          <div className="dialogue-actions">
            <button type="button" className="small-button" onClick={closeQuestPanel} onMouseDown={noFocus}>
              닫기 <kbd>Esc</kbd>
            </button>
            {panel.villagerId === SHOP_KEEPER_ID && (
              <button
                type="button"
                className="small-button"
                disabled={busy}
                onMouseDown={noFocus}
                onClick={() => {
                  closeQuestPanel();
                  openShop();
                }}
              >
                🛒 상점 열기
              </button>
            )}
            {panel.mode === 'offer' && (
              <button type="button" className="dialogue-next" disabled={busy} onClick={acceptQuest} onMouseDown={noFocus}>
                {pending === 'start' ? '수락하는 중…' : '📜 수락하기'} <kbd>E</kbd>
              </button>
            )}
            {panel.mode === 'claim' && (
              <button type="button" className="dialogue-next" disabled={busy} onClick={claimQuest} onMouseDown={noFocus}>
                {pending === 'claim' ? '받는 중…' : '🎁 보상 받기'} <kbd>E</kbd>
              </button>
            )}
            {canNext && (
              <button type="button" className="dialogue-next" disabled={busy} onClick={nextQuestFromSameVillager} onMouseDown={noFocus}>
                📜 다음 부탁 듣기
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * 진행 중인 퀘스트 (왼쪽 위). 제목·목표를 누르면 퀘스트 일지가 '진행 중' 탭으로 열리고,
 * 옆의 ▴/▾ 버튼으로 접고 펼친다 (업데이트 6-2).
 */
export function QuestTracker() {
  return useCompactHud() ? <CompactQuestTracker /> : <QuestTrackerCard />;
}

/** 업데이트 26-0: 휴대폰 — 부탁 안내는 한 줄만 (오늘의 부탁도 이 자리를 같이 쓴다). 누르면 퀘스트 일지 */
function CompactQuestTracker() {
  const state = useQuestStore((s) => s.state);
  const daily = useQuestStore((s) => s.daily);
  const openJournal = useUiStore((s) => s.openQuestJournal);
  const line = compactQuestLine(state, daily);
  if (!line) return null;
  return (
    <button type="button" className={`hud-card quest-line${line.ready ? ' ready' : ''}`} aria-live="polite" aria-label={`${line.text}. 눌러서 퀘스트 창 열기`} onClick={() => openJournal(line.tab)}>
      <span>{line.text}</span>
    </button>
  );
}

function QuestTrackerCard() {
  const state = useQuestStore((s) => s.state);
  const openJournal = useUiStore((s) => s.openQuestJournal);
  const [folded, setFolded] = useState(false);
  const current = state?.current ?? null;
  if (!state) return null;
  if (!current) {
    const next = state.next ? getQuest(state.next) : undefined;
    if (!next) return null;
    const giver = getVillager(next.giver);
    return (
      <button type="button" className="hud-card quest-tracker quest-hint" aria-live="polite" aria-label={`${giver?.name ?? '주민'}에게 말을 걸어 보세요. 눌러서 퀘스트 창 열기`} onClick={() => openJournal('available')}>
        📜 {giver?.emoji} {giver?.name}에게 말을 걸어 보세요
      </button>
    );
  }
  const quest = getQuest(current.questId);
  if (!quest) return null;
  const ready = current.status === 'ready_to_claim';
  const giver = getVillager(quest.giver);
  return (
    <div className={`hud-card quest-tracker${ready ? ' ready' : ''}`}>
      <button type="button" className="quest-tracker-open" aria-label={`진행 중인 부탁: ${quest.title}. 눌러서 퀘스트 창 열기`} onClick={() => openJournal('inProgress')}>
        <span className="quest-tracker-title">📜 {quest.title}</span>
        {!folded &&
          quest.objectives.map((o) => {
            const n = current.progress[o.id] ?? 0;
            return (
              <span key={o.id} className={`quest-tracker-row${n >= o.target ? ' done' : ''}`}>
                {o.emoji} {o.label} {n} / {o.target}
              </span>
            );
          })}
        {!folded && ready && (
          <span className="quest-tracker-row ready">
            ✅ {giver?.name}에게 돌아가 보고하기
          </span>
        )}
      </button>
      <button type="button" className="quest-tracker-fold" aria-expanded={!folded} aria-label={folded ? '진행 표시 펼치기' : '진행 표시 접기'} onClick={() => setFolded((f) => !f)}>
        {folded ? '▾' : '▴'}
      </button>
    </div>
  );
}

/** 업데이트 8-2: 오늘의 부탁 목표 줄 (건네주기는 가방에 있는 수) */
export function DailyObjectiveList({ rows }: { rows: DailyObjectiveRow[] }) {
  return (
    <ul className="quest-objectives">
      {rows.map((o) => (
        <li key={o.id} className={o.done ? 'done' : undefined}>
          <span aria-hidden>{o.emoji}</span> {o.label}{' '}
          <strong>
            {o.count} / {o.target}
          </strong>
          {o.deliver && <span className="quest-deliver-note"> (가방)</span>}
          {o.done && <span aria-label="완료"> ✅</span>}
        </li>
      ))}
    </ul>
  );
}

/** 업데이트 8-2: 오늘의 부탁 창 — 부탁 → 수락 / 진행 중 / 보고하기 / 고마워 */
function DailyQuestPanel() {
  const panel = useQuestStore((s) => s.panel);
  const daily = useQuestStore((s) => s.daily);
  const pending = useQuestStore((s) => s.pending);
  const notice = useQuestStore((s) => s.notice);
  const inventory = useProgressStore((s) => s.progress?.inventory);
  const online = useNetworkStore((s) => s.status === 'connected');
  const myName = useNetworkStore((s) => s.players.find((p) => p.isSelf)?.name ?? '');
  if (!panel) return null;
  // thanks 가 아니면 서버 상태·가방으로 지금 할 일을 정한다 (창을 연 채로 물건을 모아도 바로 "보고하기")
  const kind = panel.mode === 'thanks' ? 'thanks' : (dailyInteraction(daily, panel.villagerId, inventory)?.kind ?? null);
  const entry = daily?.board.find((e) => e.villagerId === panel.villagerId) ?? null;
  const template = getDailyTemplate(panel.mode === 'thanks' ? (panel.templateId ?? '') : (entry?.templateId ?? ''));
  if (!template || !kind) return null;
  const def = getVillager(panel.villagerId);
  const said = dailyLines(template, panel.villagerId);
  const busy = pending !== null || !online;
  let lines: string[];
  if (kind === 'offer') lines = said.intro;
  else if (kind === 'claim') lines = [said.readyLine];
  else if (kind === 'thanks' || kind === 'done') lines = [said.thanks];
  else lines = [said.inProgress];
  lines = lines.map((l) => fillQuestName(l, myName));
  const showDetails = kind !== 'thanks' && kind !== 'done';
  const delivers = template.objectives.filter((o) => o.event === 'deliver');
  const coin = getCollectible('silver_coin');

  return (
    <div className="dialogue-wrap">
      <div className={`hud-card dialogue-box quest-box dialogue-${def?.species ?? 'rabbit'}`} role="dialog" aria-label={`${def?.name ?? '주민'}의 오늘의 부탁`}>
        <div className="dialogue-portrait" aria-hidden>
          {def?.emoji ?? '🐾'}
        </div>
        <div className="dialogue-body">
          <div className="dialogue-name">
            {def?.name ?? '주민'}
            <span className="quest-title-chip daily">
              📋 오늘의 부탁 · {template.title}
              {kind === 'thanks' || kind === 'done' ? ' · 완료' : kind === 'claim' ? ' · 보고하기' : kind === 'progress' ? ' · 진행 중' : ''}
            </span>
          </div>
          {lines.map((l, i) => (
            <p key={i} className="dialogue-text">
              {l}
            </p>
          ))}
          {showDetails && <DailyObjectiveList rows={dailyObjectiveRows(template, entry, inventory)} />}
          {showDetails && delivers.length > 0 && <p className="quest-reward">보고할 때 가방에서 건네줘요.</p>}
          {showDetails && (
            <p className="quest-reward">
              보상: {CURRENCY.emoji} 도토리 {template.rewardCurrency}개 · {coin?.emoji ?? '🪙'} 은색 동전 {template.rewardCoins}개
            </p>
          )}
          <p className={`quest-notice${notice ? (notice.ok ? ' ok' : ' error') : ''}`} aria-live="polite">
            {pending ? '확인하는 중이에요…' : (notice?.text ?? '')}
          </p>
          <div className="dialogue-actions">
            <button type="button" className="small-button" onClick={closeQuestPanel} onMouseDown={noFocus}>
              닫기 <kbd>Esc</kbd>
            </button>
            {kind === 'offer' && (
              <button type="button" className="dialogue-next" disabled={busy} onClick={acceptQuest} onMouseDown={noFocus}>
                {pending === 'start' ? '받는 중…' : '📋 부탁 받기'} <kbd>E</kbd>
              </button>
            )}
            {kind === 'claim' && (
              <button type="button" className="dialogue-next" disabled={busy} onClick={claimQuest} onMouseDown={noFocus}>
                {pending === 'claim' ? '보고하는 중…' : '🎁 보고하기'} <kbd>E</kbd>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

/** 업데이트 8-2: 왼쪽 위 "📋 오늘의 부탁 1/4 · 다음 부탁까지 3시간 12분" (누르면 퀘스트 창 '오늘의 부탁' 탭) */
export function DailyTracker() {
  const daily = useQuestStore((s) => s.daily);
  const openJournal = useUiStore((s) => s.openQuestJournal);
  const now = useMinuteClock();
  const text = dailyTrackerText(daily);
  // 업데이트 26-0: 휴대폰에서는 QuestTracker 의 한 줄에 함께 보인다
  const compact = useCompactHud();
  if (compact || !daily || !text) return null;
  return (
    <button type="button" className="hud-card quest-tracker quest-hint daily-tracker" aria-label={`${text}. 눌러서 오늘의 부탁 보기`} onClick={() => openJournal('daily')}>
      {text}
      <span className="daily-tracker-reset">다음 부탁까지 {formatResetCountdown(daily.resetAt - now)}</span>
    </button>
  );
}

/** 1분마다 바뀌는 지금 시각 (카운트다운 글자용 — 매 프레임 상태를 바꾸지 않는다) */
export function useMinuteClock(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(id);
  }, []);
  return now;
}

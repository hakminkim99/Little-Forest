import { useEffect, useState, type MouseEvent } from 'react';
import { CURRENCY, SHOP_KEEPER_ID, SMITH_ID, getVillager, questInteraction, withJosa } from '@little-forest/shared';
import { useActivityStore } from '../activity/activityStore';
import { useNetworkStore } from '../net/networkStore';
import { interactWithCurrentTarget } from '../game/interaction/interactables';
import { confirmDialogue } from '../shop/shopActions';
import { useQuestStore } from '../quest/questStore';
import { useProgressStore } from '../progress/progressStore';
import { dailyInteraction } from '../quest/dailyJournal';
import { openDailyPanel } from '../quest/questActions';

/**
 * 8단계 힐링 활동 화면: 주민 대화창, 낚시 안내, 얻은 아이템 알림.
 */
export function ActivityUi() {
  return (
    <>
      <DialogueBox />
      <FishingHud />
      <RewardToasts />
    </>
  );
}

/** 주민 대화창 — E·Space·Enter 또는 클릭으로 다음 대사, Esc 로 닫기 */
function DialogueBox() {
  const dialogue = useActivityStore((s) => s.dialogue);
  const close = useActivityStore((s) => s.closeDialogue);
  const questState = useQuestStore((s) => s.state);
  const daily = useQuestStore((s) => s.daily);
  const inventory = useProgressStore((s) => s.progress?.inventory);
  // 글자가 한 글자씩 나타나는 효과
  const line = dialogue ? dialogue.lines[dialogue.index] : '';
  const [shown, setShown] = useState(0);
  useEffect(() => {
    setShown(0);
    if (!line) return;
    const id = setInterval(() => setShown((n) => (n >= line.length ? n : n + 1)), 28);
    return () => clearInterval(id);
  }, [line, dialogue?.index]);
  if (!dialogue) return null;
  const def = getVillager(dialogue.villagerId);
  const last = dialogue.index + 1 >= dialogue.lines.length;
  const done = shown >= line.length;
  // 포근이(상점 주인)와의 대화는 마지막 줄에서 "상점 열기" (Stage 5-3)
  const shopEnd = last && dialogue.villagerId === SHOP_KEEPER_ID;
  // 뚝딱(대장장이)은 마지막 줄에서 "대장간 열기" (업데이트 8-3C)
  const smithEnd = last && dialogue.villagerId === SMITH_ID;
  // 이 주민과 할 부탁이 있으면 마지막 줄에서 부탁 창으로 (Stage 5-4)
  const quest = last ? questInteraction(questState, dialogue.villagerId) : null;
  // 업데이트 8-2: 오늘 이 주민의 부탁 (연속 퀘스트·상점·대장간 버튼이 있어도 따로 보인다)
  const dailyIt = last ? dailyInteraction(daily, dialogue.villagerId, inventory) : null;
  const dailyOpen = dailyIt && dailyIt.kind !== 'done' ? dailyIt : null;
  const dailyLabel = dailyOpen ? (dailyOpen.kind === 'claim' ? '📋 오늘의 부탁 보고' : '📋 오늘의 부탁 듣기') : '';
  // 다른 마지막 버튼이 없으면 오늘의 부탁이 첫 버튼 (confirmDialogue 와 같은 순서)
  const dailyIsPrimary = !!dailyOpen && !quest && !shopEnd && !smithEnd;
  const lastLabel = quest
    ? quest.kind === 'offer'
      ? '📜 부탁 듣기'
      : quest.kind === 'claim'
        ? '🎁 완료 보고'
        : '📜 진행 상황'
    : shopEnd
      ? '🛒 상점 열기'
      : smithEnd
        ? '🔨 대장간 열기'
        : dailyIsPrimary
          ? dailyLabel
          : '고마워!';
  const onClick = () => {
    if (!done) setShown(line.length); // 먼저 누르면 문장을 한 번에 보여 주기
    else confirmDialogue();
  };
  return (
    <div className="dialogue-wrap">
      <div className={`hud-card dialogue-box dialogue-${def?.species ?? 'rabbit'}`} role="dialog" aria-label={`${withJosa(def?.name ?? '주민', '와/과')} 대화`}>
        <div className="dialogue-portrait" aria-hidden>
          {def?.emoji ?? '🐾'}
        </div>
        <div className="dialogue-body">
          <div className="dialogue-name">
            {def?.name ?? '주민'}
            {dialogue.visits > 1 && <span className="dialogue-visits">💛 {dialogue.visits}번째 만남</span>}
          </div>
          <p className="dialogue-text" aria-live="polite">
            {line.slice(0, shown)}
            <span className="dialogue-rest" aria-hidden>
              {line.slice(shown)}
            </span>
          </p>
          <div className="dialogue-actions">
            <button type="button" className="small-button" onClick={close} onMouseDown={noFocus}>
              그만 이야기하기 <kbd>Esc</kbd>
            </button>
            {dailyOpen && !dailyIsPrimary && done && (
              <button
                type="button"
                className="small-button daily-button"
                onMouseDown={noFocus}
                onClick={() => {
                  close();
                  openDailyPanel(dialogue.villagerId);
                }}
              >
                {dailyLabel}
              </button>
            )}
            <button type="button" className="dialogue-next" onClick={onClick} onMouseDown={noFocus}>
              {last && done ? lastLabel : '다음'} <kbd>E</kbd>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

/** 대화 버튼은 포커스를 가져가지 않는다 (Enter 키가 버튼 클릭 + 다음 대사로 두 번 넘어가지 않도록) */
const noFocus = (e: MouseEvent) => e.preventDefault();

/** 낚시 중 안내: 찌를 보며 기다리다가, 입질이 오면 크게 "지금!" */
function FishingHud() {
  const bite = useActivityStore((s) => s.fishing === 'bite');
  const selfAction = useNetworkStore((s) => s.players.find((p) => p.isSelf)?.action ?? '');
  const waiting = selfAction === 'fishing';
  if (!bite && !waiting) return null;
  return (
    <div className="fishing-wrap">
      {bite ? (
        <button type="button" className="hud-card fishing-hud bite" onClick={() => interactWithCurrentTarget()}>
          <span className="fishing-icon" aria-hidden>
            ❗🐟
          </span>
          <span>
            입질이 왔어요! 지금 <kbd>E</kbd> 또는 <kbd>Space</kbd>
          </span>
        </button>
      ) : (
        <div className="hud-card fishing-hud" role="status">
          <span className="fishing-icon bob" aria-hidden>
            🎣
          </span>
          <span>찌를 보며 기다리는 중… 찌가 쏙 들어가면 당겨요. (움직이면 낚싯대를 거둬요)</span>
        </div>
      )}
    </div>
  );
}

/** 얻은 아이템 알림 (가방에 들어갔다는 것은 서버가 DB 에 저장한 뒤에만 온다) */
function RewardToasts() {
  const rewards = useActivityStore((s) => s.rewards);
  if (rewards.length === 0) return null;
  return (
    <div className="reward-stack" aria-live="polite">
      {rewards.map((r) => (
        <div key={r.id} className="hud-card reward-toast">
          <div className="reward-title">{r.title}</div>
          <div className="reward-items">
            {r.items.map((it) => (
              <span key={it.name} className="reward-item">
                <span className="reward-emoji" aria-hidden>
                  {it.emoji}
                </span>
                {it.name} ×{it.quantity}
              </span>
            ))}
            {r.currency > 0 && (
              <span className="reward-item">
                <span className="reward-emoji" aria-hidden>
                  {CURRENCY.emoji}
                </span>
                {CURRENCY.name} +{r.currency}
              </span>
            )}
          </div>
          <div className="reward-foot">🎒 가방에 넣었어요{r.newEntries.length > 0 && ` · 📖 도감에 새로: ${r.newEntries.join(', ')}`}</div>
        </div>
      ))}
    </div>
  );
}

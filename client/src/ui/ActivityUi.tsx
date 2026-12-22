import { useEffect, useState, type MouseEvent } from 'react';
import { CURRENCY, SHOP_KEEPER_ID, SMITH_ID, friendHearts, friendLevel, getVillager, questInteraction, withJosa } from '@little-forest/shared';
import { useActivityStore } from '../activity/activityStore';
import { useNetworkStore } from '../net/networkStore';
import { interactWithCurrentTarget } from '../game/interaction/interactables';
import { confirmDialogue, dialoguePlace, runDialogueEnd } from '../shop/shopActions';
import { useFriendshipStore } from '../friendship/friendshipStore';
import { findFriend, friendToday, openVillagerGift } from '../friendship/friendshipActions';
import { canOfferGift } from '../friendship/friendshipModel';
import { dialogueEndChoice, type DialogueEndAction } from '../activity/dialogueEnd';
import { useQuestStore } from '../quest/questStore';
import { useProgressStore } from '../progress/progressStore';
import { dailyInteraction } from '../quest/dailyJournal';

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
  const friendsLoaded = useFriendshipStore((s) => s.loaded);
  const friends = useFriendshipStore((s) => s.friends);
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
  // 마지막 줄 버튼: 큰 버튼(E)과 옆 작은 버튼. E 키(confirmDialogue)와 같은 규칙 (activity/dialogueEnd.ts)
  const end = last
    ? dialogueEndChoice({
        quest: !!questInteraction(questState, dialogue.villagerId),
        daily: dailyInteraction(daily, dialogue.villagerId, inventory)?.kind ?? null,
        place: dialoguePlace(dialogue.villagerId),
      })
    : null;
  const dailyKind = dailyInteraction(daily, dialogue.villagerId, inventory)?.kind;
  const label = (action: DialogueEndAction): string => {
    if (action === 'quest') {
      const q = questInteraction(questState, dialogue.villagerId);
      return q?.kind === 'offer' ? '📜 부탁 듣기' : q?.kind === 'claim' ? '🎁 완료 보고' : '📜 진행 상황';
    }
    if (action === 'daily') return dailyKind === 'claim' ? '📋 오늘의 부탁 보고' : dailyKind === 'offer' ? '📋 오늘의 부탁 듣기' : '📋 오늘의 부탁 보기';
    if (action === 'shop') return '🛒 상점 열기';
    if (action === 'smith') return '🔨 대장간 열기';
    if (action === 'hide') return '🙈 놀러 들어가기';
    if (action === 'hideRules') return '📖 규칙 듣기';
    return '고마워!';
  };
  // 업데이트 26-B: 이름 옆 하트와 "🎁 선물하기" (E 키가 하는 일은 그대로)
  const friend = findFriend(friendsLoaded, friends, dialogue.villagerId);
  const canGift = last && done && canOfferGift(friend, inventory, friendToday());
  const lastLabel = end ? label(end.primary) : '고마워!';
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
            {friend && (
              <span className="dialogue-hearts" aria-label={`친밀도 ${friendLevel(friend.points)}단계`}>
                {friendHearts(friendLevel(friend.points))}
                {!!dialogue.gained && <small> +{dialogue.gained}</small>}
              </span>
            )}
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
            {canGift && (
              <button type="button" className="small-button" onMouseDown={noFocus} onClick={() => openVillagerGift(dialogue.villagerId)}>
                🎁 선물하기
              </button>
            )}
            {end?.secondary && done && (
              <button type="button" className="small-button daily-button" onMouseDown={noFocus} onClick={() => runDialogueEnd(end.secondary!)}>
                {label(end.secondary)}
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

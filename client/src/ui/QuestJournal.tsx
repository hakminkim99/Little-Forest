import { useState, type ReactNode } from 'react';
import { CURRENCY, fillQuestName, getVillager, type QuestDef } from '@little-forest/shared';
import { useNetworkStore } from '../net/networkStore';
import { useProgressStore } from '../progress/progressStore';
import { buildDailyJournal, formatResetCountdown } from '../quest/dailyJournal';
import { useQuestStore } from '../quest/questStore';
import { buildQuestJournal, defaultJournalTab, giverPlaceName, type JournalTab } from '../quest/questJournal';
import { useUiStore } from '../store/uiStore';
import { DailyObjectiveList, ObjectiveList, useMinuteClock } from './QuestUi';

/**
 * 업데이트 6-2: 퀘스트 일지 (Q 키 / 📜 버튼). 보이는 진행도·상태는 모두 서버가 보낸 값.
 * 수락·보상은 지금처럼 주민과 대화해서 한다 — 이 창은 보기만 한다.
 */
export function QuestJournal({ onClose }: { onClose: () => void }) {
  const state = useQuestStore((s) => s.state);
  const requested = useUiStore((s) => s.questJournalTab);
  const myName = useNetworkStore((s) => s.players.find((p) => p.isSelf)?.name ?? '');
  const journal = buildQuestJournal(state);
  const daily = useQuestStore((s) => s.daily);
  const inventory = useProgressStore((s) => s.progress?.inventory);
  const dailyRows = buildDailyJournal(daily, inventory);
  const now = useMinuteClock();
  const [tab, setTab] = useState<JournalTab>(() => requested ?? defaultJournalTab(journal));

  const tabs: [JournalTab, string, number][] = [
    ['available', '시작 가능', journal.available ? 1 : 0],
    ['inProgress', '진행 중', journal.inProgress ? 1 : 0],
    ['completed', '완료', journal.completed.length],
    ['daily', '오늘의 부탁 📋', dailyRows.filter((r) => r.kind !== 'done').length],
  ];

  return (
    <div className="menu-backdrop" onClick={onClose}>
      <div className="hud-card admin-panel bag-panel quest-journal" role="dialog" aria-modal="true" aria-label="퀘스트" onClick={(e) => e.stopPropagation()}>
        <header className="admin-head">
          <h2>📜 퀘스트</h2>
          <button type="button" className="message-close" onClick={onClose} aria-label="닫기">
            ✕
          </button>
        </header>
        <div className="gate-tabs" role="tablist">
          {tabs.map(([id, label, count]) => (
            <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => setTab(id)}>
              {label} <span className="quest-journal-count">{count}</span>
            </button>
          ))}
        </div>
        {/* 탭 내용 칸: 창 높이를 넘으면 이 칸만 스크롤 (제목·탭은 고정) */}
        <div className="bag-panel-body">
          {tab === 'daily' ? (
            !daily ? (
              <p className="admin-empty">불러오는 중…</p>
            ) : (
              <>
                <p className="quest-journal-guide">⏰ 다음 부탁까지 {formatResetCountdown(daily.resetAt - now)} · 매일 한국 시간 자정에 바뀌어요</p>
                {dailyRows.length === 0 ? (
                  <p className="admin-empty">오늘은 부탁하는 주민이 없어요.</p>
                ) : (
                  dailyRows.map((r) => (
                    <section key={r.villagerId} className={`quest-journal-card daily-card daily-${r.kind}`}>
                      <h3 className="quest-journal-title">
                        {r.template.emoji} {r.template.title} <span className="daily-status">{r.statusLabel}</span>
                      </h3>
                      <p className="quest-journal-giver">
                        {r.villagerEmoji} {r.villagerName}의 부탁 · 📍 {r.place} 근처에 있어요
                      </p>
                      {r.kind === 'offer' ? (
                        <p className="quest-journal-guide">💬 {r.villagerName}에게 말을 걸어 받아요</p>
                      ) : r.kind === 'done' ? (
                        <p className="quest-journal-ready">✅ 보상을 받았어요. 내일 또 만나요!</p>
                      ) : (
                        <>
                          <DailyObjectiveList rows={r.objectives} />
                          {r.kind === 'claim' && <p className="quest-journal-ready">✅ 다 했어요! {r.villagerName}에게 보고하러 가요</p>}
                          <p className="quest-reward">
                            보상: {CURRENCY.emoji} 도토리 {r.template.rewardCurrency}개 · 🪙 은색 동전 {r.template.rewardCoins}개
                          </p>
                        </>
                      )}
                    </section>
                  ))
                )}
              </>
            )
          ) : !journal.ready ? (
            <p className="admin-empty">불러오는 중…</p>
          ) : tab === 'available' ? (
            <>
              {journal.available ? (
                // 시작 전에는 목표·보상을 미리 보여 주지 않는다 (주민에게 말을 걸면 부탁 창에서 알려 준다)
                <QuestCard quest={journal.available} showDetails={false}>
                  <p className="quest-journal-guide">💬 {getVillager(journal.available.giver)?.name ?? '주민'}에게 말을 걸어 시작해요</p>
                </QuestCard>
              ) : journal.allDone ? (
                <p className="admin-empty">🎉 지금 있는 부탁을 모두 들어줬어요! 새 소식을 기다려 주세요.</p>
              ) : journal.inProgress ? (
                <p className="admin-empty">지금 하고 있는 부탁을 먼저 끝내 볼까요?</p>
              ) : (
                <p className="admin-empty">지금 시작할 수 있는 부탁이 없어요.</p>
              )}
              {journal.lockedCount > 0 && <p className="quest-journal-locked">🔒 다음 퀘스트 {journal.lockedCount}개는 앞의 퀘스트를 끝내면 열려요</p>}
            </>
          ) : tab === 'inProgress' ? (
            journal.inProgress ? (
              <QuestCard quest={journal.inProgress.quest} current={journal.inProgress.current}>
                <p className="quest-journal-line">“{fillQuestName(journal.inProgress.quest.inProgress, myName)}”</p>
                {journal.inProgress.current.status === 'ready_to_claim' && (
                  <p className="quest-journal-ready">✅ 다 모았어요! {getVillager(journal.inProgress.quest.giver)?.name ?? '주민'}에게 보고하러 가요</p>
                )}
              </QuestCard>
            ) : (
              <p className="admin-empty">진행 중인 부탁이 없어요. '시작 가능' 탭을 확인해 보세요.</p>
            )
          ) : journal.completed.length === 0 ? (
            <p className="admin-empty">아직 완료한 퀘스트가 없어요. 첫 부탁을 들어 볼까요?</p>
          ) : (
            <ol className="quest-journal-done">
              {journal.completed.map((q) => {
                const giver = getVillager(q.giver);
                return (
                  <li key={q.id}>
                    <span className="quest-journal-done-title">
                      {q.emoji} {q.title}
                    </span>
                    <span className="quest-journal-done-meta">
                      {giver?.emoji} {giver?.name} · {CURRENCY.emoji} {q.rewardCurrency} 받음 ✅
                    </span>
                  </li>
                );
              })}
            </ol>
          )}
        </div>
      </div>
    </div>
  );
}

function QuestCard({
  quest,
  current = null,
  showDetails = true,
  children,
}: {
  quest: QuestDef;
  current?: Parameters<typeof ObjectiveList>[0]['current'];
  /** 목표·보상을 보여 줄지 (시작 가능 탭은 숨김) */
  showDetails?: boolean;
  children?: ReactNode;
}) {
  const giver = getVillager(quest.giver);
  return (
    <section className="quest-journal-card">
      <h3 className="quest-journal-title">
        {quest.emoji} {quest.title}
      </h3>
      <p className="quest-journal-giver">
        {giver?.emoji} {giver?.name ?? '주민'}의 부탁 · 📍 {giverPlaceName(quest.giver)} 근처에 있어요
      </p>
      {children}
      {showDetails && (
        <>
          <ObjectiveList quest={quest} current={current} />
          <p className="quest-reward">
            보상: {CURRENCY.emoji} 도토리 {quest.rewardCurrency}개
          </p>
        </>
      )}
    </section>
  );
}

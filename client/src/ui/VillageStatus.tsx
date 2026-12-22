import { useEffect, useState } from 'react';
import { useProgressStore } from '../progress/progressStore';
import { EMOTE_INFO, MAX_PLAYERS, SPECIES_INFO } from '@little-forest/shared';
import { useNetworkStore, type ConnectionStatus } from '../net/networkStore';
import { getVillageConnection } from '../net/villageConnection';
import { useSocialStore } from '../social/socialStore';
import { useCompactHud } from './compactHud';
import { useHudPopup } from './hudPopup';

const STATUS_LABEL: Record<ConnectionStatus, string> = {
  connecting: '마을에 들어가는 중…',
  connected: '연결됨',
  reconnecting: '다시 연결하는 중…',
  offline: '혼자 걷는 중 (서버 연결 안 됨)',
  replaced: '다른 창에서 접속 중',
  rejected: '입장할 수 없어요',
};

/** 휴대폰 단추에 들어가는 짧은 글 (자세한 안내는 NetworkBanner 와 aria-label 이 한다) */
const STATUS_SHORT: Record<ConnectionStatus, string> = {
  connecting: '접속 중…',
  connected: '연결됨',
  reconnecting: '재연결 중…',
  offline: '연결 끊김',
  replaced: '다른 창 접속',
  rejected: '입장 불가',
};

/** 연결 상태 + 접속 인원 + 이름 목록. 휴대폰은 작은 단추 + 겹쳐 뜨는 창 (업데이트 26-0) */
export function VillagePlayers() {
  return useCompactHud() ? <VillagePlayersChip /> : <VillagePlayersCard />;
}

/** 업데이트 26-0: 휴대폰 — "● 👥 1" 단추. 목록은 다른 요소를 밀지 않는 작은 창으로 */
function VillagePlayersChip() {
  const status = useNetworkStore((s) => s.status);
  const count = useNetworkStore((s) => s.players.length);
  const [open, setOpen] = useHudPopup('friends');
  const online = status === 'connected' || status === 'reconnecting';
  return (
    <div className="hud-chip-wrap friends-chip-wrap" data-hud-popup="friends">
      <button
        type="button"
        className="hud-card hud-chip"
        disabled={!online}
        aria-expanded={online && open}
        aria-label={online ? `마을 친구 ${count}명 — 눌러서 목록 보기` : STATUS_LABEL[status]}
        onClick={() => setOpen(!open)}
      >
        <span className={`status-dot status-${status}`} aria-hidden />
        {status === 'connected' ? <span>👥 {count}</span> : <span>{STATUS_SHORT[status]}</span>}
      </button>
      {online && open && (
        <div className="hud-card hud-popover hud-popover-left" role="dialog" aria-label="마을 친구">
          <div className="hud-popover-head">
            <strong>
              마을 친구 {count}
              <small>/{MAX_PLAYERS}</small>
            </strong>
            <PingBadge />
          </div>
          <PlayerList />
        </div>
      )}
    </div>
  );
}

/** 왼쪽 위 카드 (컴퓨터·태블릿, 접었다 펼 수 있음) */
function VillagePlayersCard() {
  const status = useNetworkStore((s) => s.status);
  const players = useNetworkStore((s) => s.players);
  const [open, setOpen] = useState(true);
  const online = status === 'connected' || status === 'reconnecting';

  return (
    <div className="hud-card village-players">
      <button type="button" className="village-players-head" onClick={() => setOpen(!open)} aria-expanded={open}>
        <span className={`status-dot status-${status}`} aria-hidden />
        <span className="village-players-title">
          {online ? (
            <>
              마을 친구 <b>{players.length}</b>
              <small>/{MAX_PLAYERS}</small>
            </>
          ) : (
            STATUS_LABEL[status]
          )}
        </span>
        {online && <PingBadge />}
        {online && <span className="village-players-toggle">{open ? '▴' : '▾'}</span>}
      </button>
      {online && open && <PlayerList />}
    </div>
  );
}

function PlayerList() {
  const players = useNetworkStore((s) => s.players);
  const muted = useProgressStore((s) => s.settings.mutedUserIds);
  const toggleMute = useSocialStore((s) => s.toggleMute);
  return (
    <ul className="village-players-list" aria-label="지금 마을에 있는 친구">
      {players.map((p) => (
        <li key={p.sessionId} className={p.connected ? '' : 'away'}>
          <span aria-hidden>{SPECIES_INFO[p.species].emoji}</span>
          <span className="village-player-name">{p.name}</span>
          {p.isSelf && <span className="me-badge">나</span>}
          {!p.connected && <span className="away-badge">연결 중…</span>}
          {p.emote && (
            <span className="emote-badge" title={EMOTE_INFO[p.emote].name}>
              {EMOTE_INFO[p.emote].emoji}
            </span>
          )}
          {!p.isSelf && (
            <button
              type="button"
              className={muted.includes(p.userId) ? 'mute-button on' : 'mute-button'}
              onClick={() => toggleMute(p.userId)}
              aria-pressed={muted.includes(p.userId)}
              aria-label={muted.includes(p.userId) ? `${p.name} 음소거 해제` : `${p.name} 채팅 음소거`}
              title={muted.includes(p.userId) ? '음소거 해제' : '이 친구의 채팅 숨기기'}
            >
              {muted.includes(p.userId) ? '🔇' : '🔈'}
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}

/** 서버까지 왕복 시간. 느리면 노란색·빨간색 */
const SLOW_PING_MS = 250;
const VERY_SLOW_PING_MS = 600;

function PingBadge() {
  const ping = useNetworkStore((s) => s.pingMs);
  if (ping === null) return null;
  const level = ping >= VERY_SLOW_PING_MS ? 'bad' : ping >= SLOW_PING_MS ? 'slow' : 'good';
  return (
    <span className={`ping-badge ping-${level}`} title="서버까지 왕복 시간">
      📶 {ping}ms
    </span>
  );
}

/** 화면 위쪽 가운데: 연결 문제 안내 */
export function NetworkBanner() {
  const status = useNetworkStore((s) => s.status);
  const detail = useNetworkStore((s) => s.detail);
  const retryAt = useNetworkStore((s) => s.retryAt);
  const seconds = useCountdown(retryAt);

  const ping = useNetworkStore((s) => s.pingMs);
  if (status === 'connected' && ping !== null && ping >= VERY_SLOW_PING_MS) {
    // 연결은 되어 있지만 아주 느림: 막지 않고 살짝 알려만 준다
    return (
      <div className="network-banner-wrap">
        <div className="hud-card network-banner banner-slow" role="status">
          <div className="network-banner-title">연결이 느려요 🐢</div>
          <div className="network-banner-text">친구들의 움직임이 조금 늦게 보일 수 있어요. 와이파이·네트워크 상태를 확인해 주세요.</div>
        </div>
      </div>
    );
  }
  if (status === 'connected' || status === 'connecting') return null;

  let title = '';
  let body = detail ?? '';
  let action: { label: string; run: () => void } | null = null;
  if (status === 'reconnecting') {
    title = '연결이 잠깐 끊겼어요';
    body = '자동으로 다시 연결하는 중이에요. 내 캐릭터는 잠시 마을에 그대로 남아 있어요.';
  } else if (status === 'offline') {
    title = '마을 서버와 연결되지 않았어요';
    body = `${detail ?? ''} 지금은 혼자 걸을 수 있어요. ${seconds !== null ? `${seconds}초 뒤 다시 시도해요.` : '다시 연결하는 중…'}`;
    action = { label: '지금 다시 연결', run: () => getVillageConnection()?.retryNow() };
  } else if (status === 'replaced') {
    title = '다른 창에서 접속했어요';
    action = { label: '이 창에서 계속하기', run: () => window.location.reload() };
  } else if (status === 'rejected') {
    title = '마을에 들어갈 수 없어요';
    action = { label: '다시 시도', run: () => window.location.reload() };
  }

  return (
    <div className="network-banner-wrap">
      <div className={`hud-card network-banner banner-${status}`} role="alert">
        <div className="network-banner-title">
          {status === 'reconnecting' && <span className="spinner" aria-hidden />}
          {title}
        </div>
        <div className="network-banner-text">{body}</div>
        {action && (
          <button type="button" className="network-banner-action" onClick={action.run}>
            {action.label}
          </button>
        )}
      </div>
    </div>
  );
}

function useCountdown(target: number | null): number | null {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (target === null) return;
    const id = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(id);
  }, [target]);
  if (target === null) return null;
  return Math.max(0, Math.ceil((target - now) / 1000));
}

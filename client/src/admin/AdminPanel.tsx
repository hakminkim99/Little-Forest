import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { WELCOME_MESSAGE_MAX_LENGTH } from '@little-forest/shared';
import { ApiError, gameApi, type InviteRow, type MemberRow, type MyVillage } from '../api/gameApi';
import { useProgressStore } from '../progress/progressStore';

/**
 * 게임 안 "마을 관리" 창 (마을 소유자 전용).
 * 이 창이 보이는지와 상관없이, 모든 요청은 서버가 "이 사람이 이 마을의 소유자인가"를 다시 확인한다.
 */
export function AdminPanel({ village, onClose }: { village: MyVillage; onClose: () => void }) {
  const [tab, setTab] = useState<'invites' | 'members' | 'settings'>('invites');
  return (
    <div className="menu-backdrop" onClick={onClose}>
      <div className="hud-card admin-panel" role="dialog" aria-modal="true" aria-label="마을 관리" onClick={(e) => e.stopPropagation()}>
        <header className="admin-head">
          <h2>🔑 {village.name} 관리</h2>
          <button type="button" className="message-close" onClick={onClose} aria-label="닫기">
            ✕
          </button>
        </header>
        <div className="gate-tabs" role="tablist">
          <button type="button" role="tab" aria-selected={tab === 'invites'} onClick={() => setTab('invites')}>
            초대 링크
          </button>
          <button type="button" role="tab" aria-selected={tab === 'members'} onClick={() => setTab('members')}>
            마을 구성원
          </button>
          <button type="button" role="tab" aria-selected={tab === 'settings'} onClick={() => setTab('settings')}>
            마을 설정
          </button>
        </div>
        {tab === 'invites' ? (
          <InvitesTab villageId={village.id} />
        ) : tab === 'members' ? (
          <MembersTab villageId={village.id} />
        ) : (
          <SettingsTab villageId={village.id} />
        )}
      </div>
    </div>
  );
}

const EXPIRY_OPTIONS = [
  { hours: 1, label: '1시간' },
  { hours: 24, label: '1일' },
  { hours: 72, label: '3일' },
  { hours: 168, label: '7일' },
  { hours: 720, label: '30일' },
];
const USE_OPTIONS = [
  { uses: 1, label: '1회용' },
  { uses: 3, label: '3회' },
  { uses: 5, label: '5회' },
  { uses: 10, label: '10회' },
  { uses: 30, label: '30회' },
];

const STATUS_LABEL: Record<InviteRow['status'], string> = {
  active: '사용 가능',
  expired: '기간 만료',
  revoked: '폐기됨',
  used_up: '횟수 소진',
};

const errorText = (e: unknown) => (e instanceof ApiError ? e.message : '문제가 생겼어요. 다시 시도해 주세요.');

function InvitesTab({ villageId }: { villageId: string }) {
  const [invites, setInvites] = useState<InviteRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [label, setLabel] = useState('');
  const [hours, setHours] = useState(168);
  const [uses, setUses] = useState(1);
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState<{ url: string; expiresAt: string; maxUses: number } | null>(null);

  const refresh = useCallback(async () => {
    try {
      setInvites((await gameApi.listInvites(villageId)).invites);
      setError(null);
    } catch (e) {
      setError(errorText(e));
    }
  }, [villageId]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const create = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await gameApi.createInvite(villageId, { label: label.trim(), expiresInHours: hours, maxUses: uses });
      setCreated(r);
      setLabel('');
      await refresh();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const revoke = async (id: string) => {
    try {
      await gameApi.revokeInvite(villageId, id);
      await refresh();
    } catch (e) {
      setError(errorText(e));
    }
  };

  return (
    <div className="admin-body">
      <form className="admin-create" onSubmit={create}>
        <label>
          메모 (선택)
          <input value={label} onChange={(e) => setLabel(e.target.value)} maxLength={30} placeholder="예: 단짝 친구" />
        </label>
        <div className="admin-row">
          <label>
            유효 기간
            <select value={hours} onChange={(e) => setHours(Number(e.target.value))}>
              {EXPIRY_OPTIONS.map((o) => (
                <option key={o.hours} value={o.hours}>
                  {o.label}
                </option>
              ))}
            </select>
          </label>
          <label>
            사용 횟수
            <select value={uses} onChange={(e) => setUses(Number(e.target.value))}>
              {USE_OPTIONS.map((o) => (
                <option key={o.uses} value={o.uses}>
                  {o.label}
                </option>
              ))}
            </select>
          </label>
        </div>
        <button type="submit" className="menu-item primary" disabled={busy}>
          {busy ? '만드는 중…' : '💌 초대 링크 만들기'}
        </button>
      </form>

      {created && <NewLink {...created} onDone={() => setCreated(null)} />}
      {error && <div className="gate-notice error">{error}</div>}

      <h3 className="admin-sub">만든 초대 링크</h3>
      {invites === null ? (
        <p className="admin-empty">불러오는 중…</p>
      ) : invites.length === 0 ? (
        <p className="admin-empty">아직 만든 링크가 없어요.</p>
      ) : (
        <ul className="admin-list">
          {invites.map((inv) => (
            <li key={inv.id} className={inv.status === 'active' ? '' : 'inactive'}>
              <div className="admin-line">
                <b>{inv.label || '이름 없는 링크'}</b>
                <span className={`invite-status s-${inv.status}`}>{STATUS_LABEL[inv.status]}</span>
              </div>
              <div className="admin-meta">
                남은 사용 {Math.max(inv.maxUses - inv.useCount, 0)}회 / 최대 {inv.maxUses}회 (사용 {inv.useCount}회)
              </div>
              <div className="admin-meta">유효 기간: {formatDate(inv.expiresAt)} 까지 {inv.status === 'active' && `(${timeLeft(inv.expiresAt)})`}</div>
              {inv.status === 'active' && <ConfirmButton label="링크 폐기" confirmLabel="정말 폐기할까요?" onConfirm={() => revoke(inv.id)} />}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** 방금 만든 링크: 원문은 서버에 남지 않으므로 지금 복사해야 한다 */
function NewLink({ url, expiresAt, maxUses, onDone }: { url: string; expiresAt: string; maxUses: number; onDone: () => void }) {
  const [copied, setCopied] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
    } catch {
      // 클립보드 권한이 없으면 글자를 선택해 두어 Ctrl+C 로 복사할 수 있게
      input.current?.select();
    }
  };
  return (
    <div className="new-link">
      <div className="new-link-title">새 초대 링크가 만들어졌어요!</div>
      <div className="new-link-row">
        <input ref={input} readOnly value={url} onFocus={(e) => e.currentTarget.select()} aria-label="초대 링크" />
        <button type="button" className="chat-send" onClick={copy}>
          {copied ? '복사됨 ✓' : '링크 복사'}
        </button>
      </div>
      <small>
        {maxUses === 1 ? '1회용' : `${maxUses}명까지`} · {formatDate(expiresAt)} 까지. 이 링크는 보안을 위해 지금만 보여 줘요 — 지금 복사해 두세요.
      </small>
      <button type="button" className="link-button" onClick={onDone}>
        닫기
      </button>
    </div>
  );
}

function MembersTab({ villageId }: { villageId: string }) {
  const [members, setMembers] = useState<MemberRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      setMembers((await gameApi.listMembers(villageId)).members);
      setError(null);
    } catch (e) {
      setError(errorText(e));
    }
  }, [villageId]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const remove = async (userId: string) => {
    try {
      await gameApi.removeMember(villageId, userId);
      await refresh();
    } catch (e) {
      setError(errorText(e));
    }
  };

  return (
    <div className="admin-body">
      <p className="admin-empty">이 마을에 들어올 수 있는 사람이에요. 접근을 해제하면 지금 접속 중이어도 바로 마을에서 나가게 돼요.</p>
      {error && <div className="gate-notice error">{error}</div>}
      {members === null ? (
        <p className="admin-empty">불러오는 중…</p>
      ) : (
        <ul className="admin-list">
          {members.map((m) => (
            <li key={m.userId}>
              <div className="admin-line">
                <b>{m.displayName}</b>
                {m.role === 'owner' ? <span className="me-badge">관리자</span> : <span className="invite-status s-active">주민</span>}
              </div>
              <div className="admin-meta">{formatDate(m.joinedAt)} 가입</div>
              {m.role !== 'owner' && (
                <ConfirmButton label="접근 권한 해제" confirmLabel={`${m.displayName} 님을 내보낼까요?`} onConfirm={() => remove(m.userId)} />
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** 실수로 누르지 않게 두 번 눌러야 실행 */
function ConfirmButton({ label, confirmLabel, onConfirm }: { label: string; confirmLabel: string; onConfirm: () => Promise<void> }) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!asking) {
    return (
      <button type="button" className="danger-button" onClick={() => setAsking(true)}>
        {label}
      </button>
    );
  }
  return (
    <div className="confirm-row">
      <button
        type="button"
        className="danger-button strong"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          await onConfirm();
          setBusy(false);
          setAsking(false);
        }}
      >
        {confirmLabel}
      </button>
      <button type="button" className="link-button" onClick={() => setAsking(false)}>
        취소
      </button>
    </div>
  );
}

function formatDate(iso: string): string {
  return new Date(iso).toLocaleString('ko-KR', { month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function timeLeft(iso: string): string {
  const ms = new Date(iso).getTime() - Date.now();
  if (ms <= 0) return '만료됨';
  const h = Math.floor(ms / 3600_000);
  if (h >= 48) return `${Math.floor(h / 24)}일 남음`;
  if (h >= 1) return `${h}시간 남음`;
  return `${Math.max(1, Math.floor(ms / 60_000))}분 남음`;
}

/** 마을 이름·인사말·꾸미기 권한 (저장은 서버가 소유자인지 확인한 뒤 DB 에) */
function SettingsTab({ villageId }: { villageId: string }) {
  const info = useProgressStore((s) => s.village);
  const [name, setName] = useState(info?.name ?? '');
  const [welcome, setWelcome] = useState(info?.settings.welcomeMessage ?? '');
  const [membersCanDecorate, setMembersCanDecorate] = useState(info?.settings.membersCanDecorate ?? true);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);

  if (!info) return <p className="admin-empty">마을 서버에 연결되면 설정을 바꿀 수 있어요.</p>;

  const save = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setResult(null);
    try {
      const r = await gameApi.updateVillage(villageId, name.trim(), { welcomeMessage: welcome.trim(), membersCanDecorate });
      useProgressStore.getState().setVillage(r);
      setResult({ tone: 'ok', text: '저장했어요. 지금 마을에 있는 친구들에게도 바로 적용돼요.' });
    } catch (err) {
      setResult({ tone: 'error', text: errorText(err) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="admin-body">
      <form className="admin-create" onSubmit={save}>
        <label>
          마을 이름
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={20} required />
        </label>
        <label>
          들어올 때 인사말 (선택)
          <input
            value={welcome}
            onChange={(e) => setWelcome(e.target.value)}
            maxLength={WELCOME_MESSAGE_MAX_LENGTH}
            placeholder="예: 작은 숲에 온 걸 환영해요!"
          />
        </label>
        <label className="check-row">
          <input type="checkbox" checked={membersCanDecorate} onChange={(e) => setMembersCanDecorate(e.target.checked)} />
          주민도 장식물을 놓을 수 있어요 (끄면 관리자만)
        </label>
        <button type="submit" className="menu-item primary" disabled={busy || !name.trim()}>
          {busy ? '저장하는 중…' : '💾 마을 설정 저장'}
        </button>
      </form>
      {result && <div className={`gate-notice ${result.tone === 'ok' ? 'ok' : 'error'}`}>{result.text}</div>}
      <p className="admin-empty">
        마을이 생긴 날: {new Date(info.createdAt).toLocaleDateString('ko-KR')} · 장식물은 관리자가 모두 치울 수 있고, 주민은 자기가 놓은 것만 치울 수 있어요.
      </p>
    </div>
  );
}

import type { ReactNode } from 'react';

/** 로그인·초대 화면 공통 틀: 숲 배경 + 가운데 카드 */
export function ForestPanel({ title, subtitle, children }: { title: string; subtitle?: ReactNode; children: ReactNode }) {
  return (
    <div className="gate">
      <div className="gate-card">
        <div className="gate-brand">🌿 LITTLE FOREST</div>
        <h1>{title}</h1>
        {subtitle && <p className="gate-sub">{subtitle}</p>}
        {children}
      </div>
    </div>
  );
}

export function Notice({ tone = 'info', children }: { tone?: 'info' | 'error' | 'ok'; children: ReactNode }) {
  return (
    <div className={`gate-notice ${tone}`} role={tone === 'error' ? 'alert' : 'status'}>
      {children}
    </div>
  );
}

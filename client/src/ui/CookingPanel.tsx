import { COOK_RECIPES, CONSUMABLES, SELL_PRICES, checkCookRecipe, getCollectible, type CookRecipeId } from '@little-forest/shared';
import { useNetworkStore } from '../net/networkStore';
import { NO_COLLECTION, useProgressStore } from '../progress/progressStore';
import { cookRecipe } from '../cooking/cookingActions';
import { useCookingStore } from '../cooking/cookingStore';

/**
 * 업데이트 10: 모닥불 부엌 요리 창. 재료 가진 수는 가방(서버 값).
 * "요리하기" 를 누르면 캐릭터가 솥을 젓고(1.8초), 서버 답이 올 때까지 버튼이 잠긴다. 걸으면 요리가 멈춘다.
 */
export function CookingPanel({ onClose }: { onClose: () => void }) {
  const online = useNetworkStore((s) => s.status === 'connected');
  const inventory = useProgressStore((s) => s.progress?.inventory ?? null);
  const collection = useProgressStore((s) => s.progress?.collection ?? NO_COLLECTION);
  const pending = useCookingStore((s) => s.pending);
  const notice = useCookingStore((s) => s.notice);
  const done = useCookingStore((s) => s.done);
  const made = new Set(collection.map((c) => c.itemId));
  const disabled = !online || !!pending || inventory === null;

  return (
    <div className="menu-backdrop" onClick={onClose}>
      <div className="hud-card admin-panel shop-panel cook-panel" role="dialog" aria-modal="true" aria-label="모닥불 부엌" onClick={(e) => e.stopPropagation()}>
        <header className="admin-head">
          <div className="shop-title">
            <h2>🍳 모닥불 부엌</h2>
            <span className="shop-keeper">재료를 모아 솥에 넣어 보세요</span>
          </div>
          <button type="button" className="message-close" onClick={onClose} aria-label="닫기">
            ✕
          </button>
        </header>
        {!online && <div className="gate-notice error">연결이 끊겨 있어요. 다시 연결되면 요리할 수 있어요.</div>}
        <p className="admin-hint">요리는 모험의 숲에서 먹으면 HP·MP 가 많이 차고, 포근이에게 팔 수도 있어요. 처음 만든 요리는 도감에 올라요.</p>
        <ul className="admin-list cook-list">
          {COOK_RECIPES.map((r) => {
            const def = getCollectible(r.id);
            const check = checkCookRecipe(r, inventory ?? []);
            const eat = CONSUMABLES[r.id as CookRecipeId];
            const effect = [('hp' in eat ? `HP +${eat.hp}` : ''), ('mp' in eat ? `MP +${eat.mp}` : '')].filter(Boolean).join(' · ');
            const cooking = pending?.recipeId === r.id;
            const sparkle = done?.recipeId === r.id;
            return (
              <li key={r.id} className={`bag-row cook-row${sparkle ? ' sparkle' : ''}`}>
                <span className="bag-emoji" aria-hidden>
                  {def?.emoji ?? '🍲'}
                </span>
                <div className="bag-row-main">
                  <strong>
                    {def?.name ?? r.id} {!made.has(r.id) && <span className="cook-new">처음!</span>}
                  </strong>
                  <span className="admin-meta">
                    {effect} · 팔면 🌰 {SELL_PRICES[r.id as keyof typeof SELL_PRICES] ?? '–'}
                  </span>
                  <ul className="smithy-costs cook-costs" aria-label="재료">
                    {check.costs.map((c) => {
                      const g = getCollectible(c.itemId);
                      return (
                        <li key={c.itemId} className={`smithy-cost${c.enough ? ' ok' : ' short'}`}>
                          <span aria-hidden>{g?.emoji}</span> {g?.name ?? c.itemId}
                          <span className="smithy-cost-count">
                            {c.have} / {c.need}
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                </div>
                <button type="button" className="small-button shop-action" disabled={disabled || !check.canCook} onClick={() => cookRecipe(r.id)}>
                  {cooking ? '보글보글…' : '요리하기'}
                </button>
              </li>
            );
          })}
        </ul>
        <p className={`shop-notice${notice ? (notice.ok ? ' ok' : ' error') : ''}`} aria-live="polite">
          {notice?.text ?? (pending ? '솥을 휘휘 젓는 중… 움직이면 멈춰요.' : '')}
        </p>
      </div>
    </div>
  );
}

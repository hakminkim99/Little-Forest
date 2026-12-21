import { SMITH_SHORT_MESSAGE } from '@little-forest/shared';
import { makeOreCraft } from '../smith/smithActions';
import { oreCraftCards } from '../smith/oreCraftModel';
import { useSmithStore } from '../smith/smithStore';
import type { Equipment } from '@little-forest/shared';

/**
 * 업데이트 25-B: 대장간 "🧰 도구" 탭 — 구리·철로 만드는 생활 도구 3가지와 장식물 2가지.
 * 가진 도구는 방 상태(서버 값), 재료·장식물 가진 수는 가방(서버 값). 버튼을 누르면 서버 답이 올 때까지 잠긴다.
 */
export function SmithyToolsTab({
  gear,
  have,
  decorationCount,
  known,
  disabled,
}: {
  gear: Equipment;
  have: (itemId: string) => number;
  decorationCount: (itemId: string) => number;
  /** 가방을 받았는지 (아직이면 가진 수를 ? 로) */
  known: boolean;
  disabled: boolean;
}) {
  const making = useSmithStore((s) => s.making);
  const flash = useSmithStore((s) => s.madeFlash);
  const cards = oreCraftCards(gear, have, decorationCount);
  return (
    <div className="smithy-tools">
      {(['tool', 'decoration'] as const).map((kind) => (
        <section key={kind} aria-label={kind === 'tool' ? '생활 도구' : '장식물'}>
          <h3 className="smithy-tools-title">{kind === 'tool' ? '🧰 생활 도구 (하나씩만, 가지고만 있으면 효과)' : '🏡 장식물 (여러 개, 마을에 놓기)'}</h3>
          {cards
            .filter((c) => c.kind === kind)
            .map((c) => (
              <div
                key={c.def.id}
                className={`smithy-next smithy-tool${c.owned ? ' owned' : ''}${flash?.itemId === c.def.id ? ' made' : ''}`}
              >
                <div className="smithy-next-head">
                  <span className="smithy-icon small smithy-tool-icon" aria-hidden>
                    {c.def.emoji}
                  </span>
                  <span className="bag-name">{c.def.name}</span>
                  {c.kind === 'decoration' && c.decorationCount > 0 && <span className="bag-qty">가진 것 ×{c.decorationCount}</span>}
                </div>
                <p className="smithy-tool-effect">{c.def.effect}</p>
                {c.owned ? (
                  <p className="smithy-max">✅ 가지고 있어요</p>
                ) : (
                  <>
                    <ul className="smithy-costs" aria-label="필요한 것">
                      {c.costs.map((x) => (
                        <li key={x.itemId} className={`smithy-cost${x.enough ? ' ok' : ' short'}`}>
                          <span aria-hidden>{x.emoji}</span> {x.name}
                          <span className="smithy-cost-count">
                            {known ? x.have : '?'} / {x.quantity}
                          </span>
                        </li>
                      ))}
                    </ul>
                    <button type="button" className="small-button shop-action smithy-action" disabled={disabled || !!making || !c.canMake} onClick={() => makeOreCraft(c.def.id)}>
                      {making?.itemId === c.def.id ? '뚝딱뚝딱…' : c.canMake ? '🔨 만들기' : '🔒 만들기'}
                    </button>
                    {!c.canMake && <p className="smithy-short">{SMITH_SHORT_MESSAGE}</p>}
                  </>
                )}
              </div>
            ))}
        </section>
      ))}
    </div>
  );
}

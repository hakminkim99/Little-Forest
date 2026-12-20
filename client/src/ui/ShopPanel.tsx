import { useState } from 'react';
import {
  ACORN_GOODS_CATEGORIES,
  COIN_SHOP_GREETING,
  COIN_SHOP_ITEM_IDS,
  COIN_SHOP_PRICES,
  COIN_SHOP_SHORT_MESSAGE,
  CURRENCY,
  FURNITURE_PRICES,
  FURNITURE_STORAGE_MAX,
  HOME_FURNITURE_KINDS,
  PETS,
  PET_KINDS,
  SELLABLE_ITEM_IDS,
  SELL_PRICES,
  SHOP_MAX_SELL,
  SHOP_MAX_BUY,
  SHOP_NAME,
  getCollectible,
  type AcornGoodsCategory,
  type AcornGoodsDef,
  type CoinShopItemId,
  type HomeFurnitureKind,
  type SellableItemId,
} from '@little-forest/shared';
import { HOME_FURNITURE_INFO } from '../game/homeEdit/homeEditModel';
import { useNetworkStore } from '../net/networkStore';
import { useProgressStore } from '../progress/progressStore';
import { usePetStore } from '../pets/petStore';
import { buyGoods, buyPet, buyWithCoins, sendTrade } from '../shop/shopActions';
import { goodsOfCategory, goodsRowView } from '../shop/goodsModel';
import { useShopStore } from '../shop/shopStore';
import { OutfitShopTab } from './OutfitShopTab';

type Tab = 'sell' | 'buy' | 'pet' | 'coin' | 'goods' | 'outfit';

const SHOP_HINT: Record<Tab, string> = {
  sell: '모은 채집물을 도토리로 바꿔 줄게!',
  buy: '산 가구는 내 집 꾸미기의 보관함에 들어가요.',
  pet: '같은 친구는 한 번만 데려올 수 있어요. 데리고 다닐 친구는 가방에서 골라요.',
  // 업데이트 8-4
  coin: COIN_SHOP_GREETING,
  // 업데이트 20-B
  goods: '편하게 쓰는 물건이야. 복숭아·레몬은 은색 동전으로 사는 게 더 알차지!',
  // 업데이트 22-A
  outfit: '한 번 사면 계속 네 거야! 입기는 가방이나 메뉴의 👕 옷 입기에서 해.',
};

/** 가구는 싼 것부터 */
const FURNITURE_BY_PRICE: HomeFurnitureKind[] = [...HOME_FURNITURE_KINDS].sort((a, b) => FURNITURE_PRICES[a] - FURNITURE_PRICES[b] || a.localeCompare(b));

/**
 * Stage 5-3 포근이의 도토리 상점 창.
 * 보이는 잔액·보유 수량은 모두 서버가 보낸 값. 거래 버튼을 누르면 서버 답이 올 때까지 모든 거래 버튼이 잠긴다.
 */
export function ShopPanel({ onClose }: { onClose: () => void }) {
  const [tab, setTab] = useState<Tab>('sell');
  const currency = useProgressStore((s) => s.progress?.currency ?? null);
  const online = useNetworkStore((s) => s.status === 'connected');
  const pending = useShopStore((s) => s.pending);
  const notice = useShopStore((s) => s.notice);

  return (
    <div className="menu-backdrop" onClick={onClose}>
      <div className="hud-card admin-panel shop-panel" role="dialog" aria-modal="true" aria-label={SHOP_NAME} onClick={(e) => e.stopPropagation()}>
        <header className="admin-head">
          <div className="shop-title">
            <h2>🌰 {SHOP_NAME}</h2>
            <span className="shop-keeper">🦝 포근이</span>
          </div>
          <span className="bag-currency" title={CURRENCY.name}>
            {CURRENCY.emoji} {currency === null ? '–' : currency.toLocaleString('ko-KR')}
            <span className="shop-currency-name"> {CURRENCY.name}</span>
          </span>
          <button type="button" className="message-close" onClick={onClose} aria-label="닫기">
            ✕
          </button>
        </header>
        {!online && <div className="gate-notice error">연결이 끊겨 있어요. 다시 연결되면 거래할 수 있어요.</div>}
        <div className="gate-tabs" role="tablist">
          {(
            [
              ['sell', '채집물 판매'],
              ['buy', '가구 구매'],
              ['pet', '반려동물 🐾'],
              ['coin', '잡화 🪙'],
              ['goods', '실용품 🌰'],
              ['outfit', '👒 옷'],
            ] as const
          ).map(([id, label]) => (
            <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => setTab(id)}>
              {label}
            </button>
          ))}
        </div>
        <div className="shop-list">
          {tab === 'sell' ? (
            <SellTab disabled={!online || !!pending} />
          ) : tab === 'buy' ? (
            <BuyTab disabled={!online || !!pending} />
          ) : tab === 'pet' ? (
            <PetTab disabled={!online || !!pending} />
          ) : tab === 'goods' ? (
            <GoodsTab disabled={!online || !!pending} />
          ) : tab === 'outfit' ? (
            <OutfitShopTab disabled={!online || !!pending} />
          ) : (
            <CoinTab disabled={!online || !!pending} />
          )}
        </div>
        <p className={`shop-notice${notice ? (notice.ok ? ' ok' : ' error') : ''}`} aria-live="polite">
          {pending ? '포근이가 거래를 확인하는 중이에요…' : (notice?.text ?? SHOP_HINT[tab])}
        </p>
      </div>
    </div>
  );
}

function SellTab({ disabled }: { disabled: boolean }) {
  return (
    <ul className="shop-rows">
      {SELLABLE_ITEM_IDS.map((id) => (
        <SellRow key={id} itemId={id} disabled={disabled} />
      ))}
    </ul>
  );
}

function SellRow({ itemId, disabled }: { itemId: SellableItemId; disabled: boolean }) {
  const have = useProgressStore((s) => s.progress?.inventory.find((i) => i.itemId === itemId)?.quantity ?? 0);
  const busy = useShopStore((s) => s.pending?.productId === itemId);
  const [want, setWant] = useState(1);
  const def = getCollectible(itemId);
  const price = SELL_PRICES[itemId];
  const max = Math.min(have, SHOP_MAX_SELL);
  // 팔고 나서 보유량이 줄면 고른 수량도 그 안으로
  const qty = max < 1 ? 0 : Math.min(Math.max(want, 1), max);
  const set = (n: number) => setWant(Math.min(Math.max(n, 1), Math.max(max, 1)));
  return (
    <li className="bag-row shop-row">
      <span className="bag-emoji" aria-hidden>
        {def?.emoji ?? '❔'}
      </span>
      <div className="bag-row-main">
        <span className="bag-name">{def?.name ?? itemId}</span>
        <span className="bag-qty">
          가진 것 {have}개 · 개당 {CURRENCY.emoji} {price}
        </span>
      </div>
      <div className="shop-qty" aria-label={`${def?.name ?? itemId} 판매 수량`}>
        <button type="button" onClick={() => set(qty - 1)} disabled={disabled || qty <= 1} aria-label="하나 줄이기">
          −
        </button>
        <span className="shop-qty-value">{qty}</span>
        <button type="button" onClick={() => set(qty + 1)} disabled={disabled || qty >= max} aria-label="하나 늘리기">
          +
        </button>
        <button type="button" className="shop-qty-all" onClick={() => set(max)} disabled={disabled || max < 1 || qty >= max}>
          전부
        </button>
      </div>
      <button type="button" className="small-button shop-action" disabled={disabled || qty < 1} onClick={() => sendTrade('sell', itemId, qty)}>
        {busy ? '파는 중…' : qty < 1 ? '없어요' : `팔기 +${price * qty}`}
      </button>
    </li>
  );
}

function BuyTab({ disabled }: { disabled: boolean }) {
  const currency = useProgressStore((s) => s.progress?.currency ?? 0);
  const storage = useShopStore((s) => s.storage);
  const pendingId = useShopStore((s) => s.pending?.productId);
  return (
    <ul className="shop-rows">
      {FURNITURE_BY_PRICE.map((kind) => {
        const info = HOME_FURNITURE_INFO[kind];
        const price = FURNITURE_PRICES[kind];
        const owned = storage?.find((s) => s.kind === kind)?.quantity ?? 0;
        const full = owned >= FURNITURE_STORAGE_MAX;
        const poor = currency < price;
        return (
          <li key={kind} className="bag-row shop-row">
            <span className="bag-emoji" aria-hidden>
              {info.emoji}
            </span>
            <div className="bag-row-main">
              <span className="bag-name">{info.name}</span>
              <span className="bag-qty">보관함 {storage === null ? '?' : owned}개</span>
            </div>
            <span className="shop-price">
              {CURRENCY.emoji} {price}
            </span>
            <button type="button" className="small-button shop-action" disabled={disabled || poor || full} onClick={() => sendTrade('buy', kind, 1)}>
              {pendingId === kind ? '사는 중…' : full ? '가득 참' : poor ? '도토리 부족' : '사기'}
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/** 업데이트 6-1A: 반려동물 탭. 가진 것은 "함께하는 중" (다시 살 수 없음), 도토리가 모자라면 잠금 (최종 확인은 서버·DB) */
function PetTab({ disabled }: { disabled: boolean }) {
  const currency = useProgressStore((s) => s.progress?.currency ?? 0);
  const owned = usePetStore((s) => s.pets);
  const loaded = usePetStore((s) => s.loaded);
  const pendingId = useShopStore((s) => s.pending?.productId);
  return (
    <ul className="shop-rows">
      {PET_KINDS.map((kind) => {
        const pet = PETS[kind];
        const have = owned.some((p) => p.kind === kind);
        const poor = currency < pet.price;
        return (
          <li key={kind} className="bag-row shop-row pet-shop-row">
            <span className="bag-emoji" aria-hidden>
              {pet.emoji}
            </span>
            <div className="bag-row-main">
              <span className="bag-name">{pet.name}</span>
              <span className="bag-qty">{pet.description}</span>
              {!have && poor && <span className="pet-shop-poor">도토리가 조금 모자라요</span>}
            </div>
            <span className="shop-price">
              {CURRENCY.emoji} {pet.price}
            </span>
            <button
              type="button"
              className="small-button shop-action"
              disabled={disabled || !loaded || have || poor}
              onClick={() => buyPet(kind)}
            >
              {pendingId === `pet_${kind}` ? '데려오는 중…' : have ? '함께하는 중 💕' : poor ? '도토리 부족' : '데려오기'}
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/** 업데이트 8-4: 잡화 🪙 탭 — 은색 동전으로 복숭아·레몬·씨앗 사기 (수량 1~10). 동전이 모자라면 잠금 (최종 확인은 서버·DB) */
function CoinTab({ disabled }: { disabled: boolean }) {
  const coins = useProgressStore((s) => s.progress?.inventory.find((i) => i.itemId === 'silver_coin')?.quantity ?? 0);
  return (
    <>
      <p className="admin-hint shop-coin-balance">🪙 가진 은색 동전 {coins}개 — 모험의 숲에서 몬스터를 잡으면 받을 수 있어요.</p>
      <ul className="shop-rows">
        {COIN_SHOP_ITEM_IDS.map((id) => (
          <CoinRow key={id} itemId={id} coins={coins} disabled={disabled} />
        ))}
      </ul>
    </>
  );
}

function CoinRow({ itemId, coins, disabled }: { itemId: CoinShopItemId; coins: number; disabled: boolean }) {
  const have = useProgressStore((s) => s.progress?.inventory.find((i) => i.itemId === itemId)?.quantity ?? 0);
  const busy = useShopStore((s) => s.pending?.productId === itemId);
  const [qty, setQty] = useState(1);
  const def = getCollectible(itemId);
  const price = COIN_SHOP_PRICES[itemId];
  const total = price * qty;
  const poor = coins < total;
  const set = (n: number) => setQty(Math.min(Math.max(n, 1), SHOP_MAX_BUY));
  return (
    <li className="bag-row shop-row">
      <span className="bag-emoji" aria-hidden>
        {def?.emoji ?? '❔'}
      </span>
      <div className="bag-row-main">
        <span className="bag-name">{def?.name ?? itemId}</span>
        <span className="bag-qty">
          가진 것 {have}개 · 개당 🪙 {price}
        </span>
        {poor && <span className="pet-shop-poor">{COIN_SHOP_SHORT_MESSAGE}</span>}
      </div>
      <div className="shop-qty" aria-label={`${def?.name ?? itemId} 구매 수량`}>
        <button type="button" onClick={() => set(qty - 1)} disabled={disabled || qty <= 1} aria-label="하나 줄이기">
          −
        </button>
        <span className="shop-qty-value">{qty}</span>
        <button type="button" onClick={() => set(qty + 1)} disabled={disabled || qty >= SHOP_MAX_BUY} aria-label="하나 늘리기">
          +
        </button>
      </div>
      <button type="button" className="small-button shop-action" disabled={disabled || poor} onClick={() => buyWithCoins(itemId, qty)}>
        {busy ? '사는 중…' : poor ? '동전 부족' : `사기 🪙 ${total}`}
      </button>
    </li>
  );
}

/** 업데이트 20-B: 실용품 🌰 탭 — 몬스터·농사·요리 세 갈래. 가격·하루 남은 개수·가방 개수를 보여 주고, 최종 확인은 서버·DB */
function GoodsTab({ disabled }: { disabled: boolean }) {
  const [category, setCategory] = useState<AcornGoodsCategory>('monster');
  return (
    <>
      <div className="gate-tabs shop-subtabs" role="tablist" aria-label="실용품 분류">
        {ACORN_GOODS_CATEGORIES.map((c) => (
          <button key={c.id} type="button" role="tab" aria-selected={category === c.id} onClick={() => setCategory(c.id)}>
            {c.emoji} {c.label}
          </button>
        ))}
      </div>
      <ul className="shop-rows">
        {goodsOfCategory(category).map((g) => (
          <GoodsRow key={g.id} def={g} disabled={disabled} />
        ))}
      </ul>
    </>
  );
}

function GoodsRow({ def, disabled }: { def: AcornGoodsDef; disabled: boolean }) {
  const currency = useProgressStore((s) => s.progress?.currency ?? 0);
  const have = useProgressStore((s) => s.progress?.inventory.find((i) => i.itemId === def.grant.itemId)?.quantity ?? 0);
  const bought = useShopStore((s) => s.goodsBought[def.id] ?? 0);
  const busy = useShopStore((s) => s.pending?.productId === def.id);
  const [want, setWant] = useState(1);
  const item = getCollectible(def.grant.itemId);
  const view = goodsRowView(def, want, currency, bought);
  const set = (n: number) => setWant(Math.min(Math.max(n, 1), Math.max(view.maxQty, 1)));
  const name = def.grant.quantity > 1 ? `${item?.name ?? def.id} 꾸러미 (${def.grant.quantity}개)` : (item?.name ?? def.id);
  return (
    <li className="bag-row shop-row">
      <span className="bag-emoji" aria-hidden>
        {item?.emoji ?? '❔'}
      </span>
      <div className="bag-row-main">
        <span className="bag-name">{name}</span>
        <span className="bag-qty">
          가방 {have}개 · 개당 {CURRENCY.emoji} {def.price}
        </span>
        <span className="bag-qty">{item?.description}</span>
        {view.limitText && <span className="pet-shop-poor">{view.limitText}</span>}
      </div>
      <div className="shop-qty" aria-label={`${name} 구매 수량`}>
        <button type="button" onClick={() => set(view.qty - 1)} disabled={disabled || view.qty <= 1} aria-label="하나 줄이기">
          −
        </button>
        <span className="shop-qty-value">{view.qty}</span>
        <button type="button" onClick={() => set(view.qty + 1)} disabled={disabled || view.qty >= view.maxQty} aria-label="하나 늘리기">
          +
        </button>
      </div>
      <button type="button" className="small-button shop-action" disabled={disabled || view.reason !== null} onClick={() => buyGoods(def.id, view.qty)}>
        {busy ? '사는 중…' : view.reason === 'soldOut' ? '오늘은 끝' : view.reason === 'poor' ? '도토리 부족' : `사기 ${CURRENCY.emoji} ${view.total}`}
      </button>
    </li>
  );
}

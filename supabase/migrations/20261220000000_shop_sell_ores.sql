-- 업데이트 3-C: 광산에서 캔 광석을 포근이에게 팔 수 있게 한다.
--  · shop_products 에 판매 상품 6개(돌멩이·석탄·구리 광석·철 광석·금 광석·다이아몬드)를 더한다.
--    shared/src/data/shop.ts 의 SELL_PRICES 와 같아야 한다 (테스트로 확인).
--  · 판매 함수(lf_shop_sell 등)는 이 표에서 가격을 읽으므로 바꿀 것이 없다.
--  · 같은 스크립트를 두 번 실행해도 결과가 같다 (이미 있으면 거래 종류·가격만 이 값으로 맞춘다).
insert into public.shop_products (product_id, trade_type, unit_price) values
  ('stone', 'sell', 1),
  ('coal', 'sell', 2),
  ('copper_ore', 'sell', 3),
  ('iron_ore', 'sell', 6),
  ('gold_ore', 'sell', 20),
  ('diamond', 'sell', 60)
on conflict (product_id) do update set trade_type = excluded.trade_type, unit_price = excluded.unit_price;

-- 도토리 상점: 사과·산딸기·튤립·데이지·코스모스도 포근이에게 팔 수 있게 한다.
--  · shop_products 에 판매 상품 5개를 더한다. shared/src/data/shop.ts 의 SELL_PRICES 와 같아야 한다 (테스트로 확인).
--  · 판매 함수(lf_shop_sell 등)는 이 표에서 가격을 읽으므로 바꿀 것이 없다.
--  · 같은 스크립트를 두 번 실행해도 결과가 같다 (이미 있으면 거래 종류·가격만 이 값으로 맞춘다).
insert into public.shop_products (product_id, trade_type, unit_price) values
  ('apple', 'sell', 4),
  ('raspberry', 'sell', 2),
  ('tulip', 'sell', 2),
  ('daisy', 'sell', 2),
  ('cosmos', 'sell', 2)
on conflict (product_id) do update set trade_type = excluded.trade_type, unit_price = excluded.unit_price;

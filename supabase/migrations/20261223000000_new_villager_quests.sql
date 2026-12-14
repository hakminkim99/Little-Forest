-- 업데이트 6-3B: 새 주민(망고·루루·호두·코코)의 퀘스트 (기존 연속 퀘스트 10개 뒤에 order 11~14 로 이어 붙인다)
--
--   · quest_defs / quest_objectives 에 4개 퀘스트와 목표 6개를 더한다. shared/src/data/quests.ts 와 같아야 한다 (questRepo.test.ts 로 확인).
--   · 기존 사건 종류만 쓴다: 사과·산딸기·꽃·철 광석은 'gather', 분수에 동전 던지기는 'wish'. 새 함수·새 사건 종류는 없다.
--   · 다음 퀘스트는 quest_order 순서로 DB 가 고르므로, 이미 10번까지 끝낸 사람은 망고에게 말을 걸면 11번을 받을 수 있다.
--   · 같은 스크립트를 두 번 실행해도 결과가 같다.
--   · 20261222000000 은 업데이트 1(반려동물) 마이그레이션 자리로 비워 둔다.
--
-- 기존 마이그레이션은 바꾸지 않는다 (forward-only).

insert into public.quest_defs (quest_id, quest_order, giver, reward_currency) values
  ('mango_fruit_basket', 11, 'mango', 45),
  ('lulu_delivery_flowers', 12, 'lulu', 45),
  ('hodu_brave_miner', 13, 'hodu', 60),
  ('coco_old_wish', 14, 'coco', 50)
on conflict (quest_id) do update set quest_order = excluded.quest_order, giver = excluded.giver, reward_currency = excluded.reward_currency;

insert into public.quest_objectives (quest_id, objective_id, event_type, item_id, target) values
  ('mango_fruit_basket', 'apple', 'gather', 'apple', 3),
  ('mango_fruit_basket', 'raspberry', 'gather', 'raspberry', 3),
  ('lulu_delivery_flowers', 'cosmos', 'gather', 'cosmos', 3),
  ('lulu_delivery_flowers', 'wildflower', 'gather', 'wildflower', 3),
  ('hodu_brave_miner', 'iron', 'gather', 'iron_ore', 3),
  ('coco_old_wish', 'wish', 'wish', null, 2)
on conflict (quest_id, objective_id) do update set event_type = excluded.event_type, item_id = excluded.item_id, target = excluded.target;

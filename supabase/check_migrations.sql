-- ============================================================================
-- Little Forest — 운영 DB 마이그레이션 점검 (업데이트 9 작업 3)
--
-- 무엇: supabase/migrations/ 의 파일마다 "그 파일이 만든 대표 표·함수·데이터" 하나가
--       DB 에 있는지 보고 ✅ / ❌ 로 보여 준다.
-- 어떻게: Supabase → SQL Editor → 이 파일 내용을 통째로 붙여 넣기 → Run
--       ❌ 가 있으면 그 파일부터 **이름 순서대로** 한 번씩 실행한다 (✅ 인 파일은 다시 실행하지 않는다).
--
-- 이 SQL 은 **읽기만** 한다 (DB 를 바꾸는 명령이 없다 — server 테스트가 확인).
-- 데이터만 넣는 파일(상점 상품·퀘스트)은 그 행이 있는지 본다. 표가 아직 없어도 오류가 나지 않도록
-- query_to_xml 로 "있을 때만" 센다.
--
-- ⚠️ 새 마이그레이션을 추가하면 아래 목록에도 한 줄 추가한다.
--    (빠뜨리면 server/src/db/checkMigrations.test.ts 가 실패해서 알려 준다)
-- ============================================================================
select
  t.n as "순서",
  t.migration as "마이그레이션 파일",
  t.what as "확인한 것",
  case when t.ok then '✅' else '❌' end as "결과"
from (values
    (1, '20261208000000_auth_invites.sql', '표 invites (초대 링크)',
     to_regclass('public.invites') is not null),
    (2, '20261209000000_player_data.sql', '표 placed_decorations (놓인 장식물)',
     to_regclass('public.placed_decorations') is not null),
    (3, '20261210000000_villagers_activities.sql', '표 garden_plots (공용 꽃밭)',
     to_regclass('public.garden_plots') is not null),
    (4, '20261211000000_personal_homes.sql', '표 personal_homes (개인 집)',
     to_regclass('public.personal_homes') is not null),
    (5, '20261212000000_home_furniture_sort_order.sql', '칸 home_furniture.sort_order',
     exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'home_furniture' and column_name = 'sort_order')),
    (6, '20261213000000_home_furniture_edit.sql', '함수 lf_home_move_furniture (가구 옮기기)',
     exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'lf_home_move_furniture')),
    (7, '20261214000000_home_furniture_storage.sql', '함수 lf_home_storage (가구 보관함)',
     exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'lf_home_storage')),
    (8, '20261215000000_acorn_shop.sql', '표 shop_products (도토리 상점)',
     to_regclass('public.shop_products') is not null),
    (9, '20261216000000_npc_quests.sql', '표 quest_defs (주민 퀘스트)',
     to_regclass('public.quest_defs') is not null),
    (10, '20261217000000_gather_events.sql', '표 gather_events (채집 기록)',
     to_regclass('public.gather_events') is not null),
    (11, '20261218000000_shop_sell_fruit_flowers.sql', '상점 상품 cosmos (꽃 팔기)',
     case when to_regclass('public.shop_products') is null then false
          else (xpath('/row/n/text()', query_to_xml('select count(*) as n from public.shop_products where product_id = ''cosmos''', false, true, '')))[1]::text::int > 0 end),
    (12, '20261219000000_wish_fountain.sql', '함수 lf_throw_coin (분수 소원)',
     exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'lf_throw_coin')),
    (13, '20261220000000_shop_sell_ores.sql', '상점 상품 diamond (광석 팔기)',
     case when to_regclass('public.shop_products') is null then false
          else (xpath('/row/n/text()', query_to_xml('select count(*) as n from public.shop_products where product_id = ''diamond''', false, true, '')))[1]::text::int > 0 end),
    (14, '20261221000000_more_npc_quests.sql', '함수 lf_throw_coin_tracked (소원 퀘스트)',
     exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'lf_throw_coin_tracked')),
    (15, '20261222000000_pets.sql', '표 owned_pets (반려동물)',
     to_regclass('public.owned_pets') is not null),
    (16, '20261223000000_new_villager_quests.sql', '퀘스트 coco_old_wish (새 주민 퀘스트)',
     case when to_regclass('public.quest_defs') is null then false
          else (xpath('/row/n/text()', query_to_xml('select count(*) as n from public.quest_defs where quest_id = ''coco_old_wish''', false, true, '')))[1]::text::int > 0 end),
    (17, '20261224000000_adventure_combat.sql', '표 monster_kills (몬스터 잡기)',
     to_regclass('public.monster_kills') is not null),
    (18, '20261225000000_blacksmith.sql', '표 smith_recipes (대장간)',
     to_regclass('public.smith_recipes') is not null),
    (19, '20261226000000_peach_lemon.sql', '표 coin_shop_products (은색 동전 잡화점)',
     to_regclass('public.coin_shop_products') is not null),
    (20, '20261227000000_daily_quests.sql', '표 player_daily_quests (오늘의 부탁)',
     to_regclass('public.player_daily_quests') is not null),
    (21, '20261228000000_quest_start_from_bag.sql', '함수 lf_quest_bag_start (가방 수량부터 세기)',
     exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'lf_quest_bag_start')),
    (22, '20261229000000_cooking_collection_titles.sql', '표 cook_recipes (요리) · collection_rewards (도감 보상)',
     to_regclass('public.cook_recipes') is not null and to_regclass('public.collection_rewards') is not null),
    (23, '20261230000000_forest_boss.sql', '표 boss_rewards (보스 보상) · 함수 lf_boss_reward',
     to_regclass('public.boss_rewards') is not null
     and exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'lf_boss_reward')),
    (24, '20261231000000_friends_gifts_board.sql', '함수 lf_send_gift (선물) · 표 board_posts (마을 게시판)',
     to_regclass('public.board_posts') is not null
     and exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'lf_send_gift')),
    (25, '20270101000000_pet_care.sql', '표 pet_care_daily (반려동물 돌봄) · 함수 lf_pet_feed (간식)',
     to_regclass('public.pet_care_daily') is not null
     and exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'lf_pet_feed')),
    (26, '20270102000000_pet_treasure.sql', '함수 lf_pet_treasure (반려동물 보물 찾기)',
     exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'lf_pet_treasure')),
    (27, '20270103000000_home_balcony_farm.sql', '함수 lf_home_plot_harvest (집 발코니 개인 밭)',
     exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'lf_home_plot_harvest')),
    (28, '20270104000000_acorn_goods.sql', '표 acorn_goods (도토리 실용품) · 함수 lf_home_plot_fertilize (비료)',
     to_regclass('public.acorn_goods') is not null
     and exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'lf_home_plot_fertilize')),
    (29, '20270105000000_hide_and_seek.sql', '표 hide_seek_daily (숨바꼭질 보상) · 함수 lf_hide_seek_reward',
     to_regclass('public.hide_seek_daily') is not null
     and exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'lf_hide_seek_reward')),
    (30, '20270106000000_balcony_deco.sql', '표 home_balcony_items (발코니 가구) · 함수 lf_home_plot_water_help',
     to_regclass('public.home_balcony_items') is not null
     and exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'lf_home_plot_water_help')),
    (31, '20270107000000_village_events.sql', '표 event_progress (마을 이벤트) · 함수 lf_event_reward',
     to_regclass('public.event_progress') is not null
     and exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'lf_event_reward')),
    (32, '20270108000000_visit_games.sql', '표 visit_game_daily (방문 놀이 보상) · 함수 lf_visit_game_reward',
     to_regclass('public.visit_game_daily') is not null
     and exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'lf_visit_game_reward')),
    (33, '20270109000000_outfits.sql', '표 owned_outfits (옷·모자) · 함수 lf_outfit_wear',
     to_regclass('public.owned_outfits') is not null
     and exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'lf_outfit_wear')),
    (34, '20270110000000_crops_garden.sql', '표 garden_help_daily (텃밭 함께 가꾸기) · 함수 lf_garden_water_help',
     to_regclass('public.garden_help_daily') is not null
     and exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'lf_garden_water_help')),
    (35, '20270111000000_fish_bugs.sql', '표 bug_catch_events (곤충 도감) · 함수 lf_bug_catch',
     to_regclass('public.bug_catch_events') is not null
     and exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'lf_bug_catch')),
    (36, '20270112000000_outfits_bottom_holiday.sql', '칸 profiles.outfit_bottom (바지) · 함수 lf_outfit_wear4',
     exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'profiles' and column_name = 'outfit_bottom')
     and exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'lf_outfit_wear4')),
    (37, '20270113000000_crystal_cave.sql', '함수 lf_boss_reward2 · lf_monster_reward2 (수정 동굴 보상·동굴 정복자 칭호)',
     exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'lf_boss_reward2')
     and exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'lf_monster_reward2')),
    (38, '20270114000000_sword_enhance.sql', '함수 lf_sword_enhance (다이아 칼 강화 · 마검)',
     exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'lf_sword_enhance')),
    (39, '20270115000000_wish_gifts.sql', '표 wish_gift_items (분수 선물) · 함수 lf_throw_coin2_tracked',
     to_regclass('public.wish_gift_items') is not null
     and exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'lf_throw_coin2_tracked')),
    (40, '20270116000000_ore_crafts.sql', '표 smith_make_items · player_tools (구리·철 도구) · 함수 lf_smith_make',
     to_regclass('public.player_tools') is not null
     and exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'lf_smith_make')),
    (41, '20270117000000_watering_can.sql', '함수 lf_garden_water_pair · lf_home_plot_water_pair · lf_home_plot_water_help_pair (구리 물뿌리개)',
     exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'lf_garden_water_pair')
     and exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'lf_home_plot_water_pair')
     and exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'lf_home_plot_water_help_pair')),
    (42, '20270118000000_villager_friendship_points.sql', '표 villager_favorites · villager_friend_events · villager_friend_rewards, 함수 lf_villager_friend_gift 등 (주민 친밀도)',
     to_regclass('public.villager_friend_events') is not null
     and to_regclass('public.villager_friend_rewards') is not null
     and exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'lf_villager_friend_claim'))
) as t(n, migration, what, ok)
order by t.n;

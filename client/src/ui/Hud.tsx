import { useCompactHud } from './compactHud';
import { showsInteractButton } from './compactModel';
import { useHudPopupCloser } from './hudPopup';
import { useState, type MouseEvent } from 'react';
import { loadControlsHelpOpen, saveControlsHelpOpen } from './controlsHelp';
import { useNetworkStore } from '../net/networkStore';
import { Minimap, MinimapBigOverlay } from './Minimap';
import { SPECIES_INFO, isHideSeekSpace, type AvatarAppearance } from '@little-forest/shared';
import type { MyVillage } from '../api/gameApi';
import { AdminPanel } from '../admin/AdminPanel';
import { useUiStore } from '../store/uiStore';
import { interactWithCurrentTarget } from '../game/interaction/interactables';
import { GameMenu } from './GameMenu';
import { NetworkBanner, VillagePlayers } from './VillageStatus';
import { ChatWindow } from './ChatWindow';
import { EmotePalette, SocialToasts } from './EmotePalette';
import { BagPanel } from './BagPanel';
import { ShopPanel } from './ShopPanel';
import { SmithyPanel } from './SmithyPanel';
import { CookingPanel } from './CookingPanel';
import { closeKitchen } from '../cooking/cookingActions';
import { ForestClock } from './ForestClock';
import { NowAppearing } from './NowAppearing';
import { SeedPicker } from './SeedPicker';
import { VillagerGiftPicker } from './VillagerGiftPicker';
import { closeSmithy } from '../smith/smithActions';
import { QuestPanel, QuestTracker, DailyTracker } from './QuestUi';
import { QuestJournal } from './QuestJournal';
import { closeShop } from '../shop/shopActions';
import { HomeEditController, HomeEditPanel } from './HomeEditUi';
import { GuestVisitBanner, HomeGuestButton, HomeGuestPanel, HomeInviteController, InvitePopup } from './HomeInviteUi';
import { ActivityUi } from './ActivityUi';
import { BossBar, CombatBars, CombatButtons, useInAdventure } from './CombatHud';
import { MobileControls, useTouchControls } from './VirtualJoystick';
import { useProgressStore } from '../progress/progressStore';
import { useQuestStore } from '../quest/questStore';
import { PetBar } from './PetBar';
import { BalconyDecoPanel } from './BalconyDecoPanel';
import { VillageEventBanner, VillageEventPanel } from './VillageEventUi';
import { VisitGameButton, VisitGameWindow } from '../visitGame/VisitGameUi';
import { HideSeekBanner, HideSeekLobby, HideSeekOverlay } from './HideSeekUi';
import { CavePortalDialog } from './CavePortalDialog';
import { CURRENCY } from '@little-forest/shared';
import { OutfitPanel } from './OutfitPanel';
import { GiftPanel, ReceivedGifts } from './GiftPanel';
import { BoardPanel } from './BoardPanel';
import { useBoardUnread } from '../friends/friendsStore';
import { openGiftPanel } from '../friends/friendsActions';
import { usePhotoStore } from '../photo/photoStore';

interface HudProps {
  appearance: AvatarAppearance;
  village: MyVillage;
  onEditCharacter: () => void;
  onLogout: () => void;
  onExit: () => void;
}

/** 게임 화면 위에 겹쳐지는 UI. 패널 밖의 빈 곳은 클릭이 3D 화면으로 통과한다. */
export function Hud({ appearance, village, onEditCharacter, onLogout, onExit }: HudProps) {
  const adminOpen = useUiStore((s) => s.adminOpen);
  const setAdminOpen = useUiStore((s) => s.setAdminOpen);
  const placeName = useUiStore((s) => s.placeName);
  const menuOpen = useUiStore((s) => s.menuOpen);
  const setMenuOpen = useUiStore((s) => s.setMenuOpen);
  const bagOpen = useUiStore((s) => s.bagOpen);
  const setBagOpen = useUiStore((s) => s.setBagOpen);
  const shopOpen = useUiStore((s) => s.shopOpen);
  const smithOpen = useUiStore((s) => s.smithOpen);
  const cookOpen = useUiStore((s) => s.cookOpen);
  // 업데이트 6-2: 퀘스트 일지 (Q 키 / 📜 버튼). 보고할 수 있는 부탁이 있으면 버튼에 점
  const questJournalOpen = useUiStore((s) => s.questJournalOpen);
  const openQuestJournal = useUiStore((s) => s.openQuestJournal);
  const closeQuestJournal = useUiStore((s) => s.closeQuestJournal);
  const questReady = useQuestStore((st) => st.state?.current?.status === 'ready_to_claim');
  // 관리자가 이름을 바꾸면 서버가 알려 준 새 이름으로
  const villageName = useProgressStore((s) => s.village?.name) ?? village.name;
  const currency = useProgressStore((s) => s.progress?.currency);
  // 업데이트 8-3B: 은색 동전 (가방 아이템 silver_coin) 개수도 도토리 옆에
  const silver = useProgressStore((s) => (s.progress ? s.progress.inventory.find((i) => i.itemId === 'silver_coin')?.quantity ?? 0 : null));
  // 터치 기기: 아래쪽 UI 를 조이스틱·점프 버튼 위로 비켜 세운다 (global.css 의 .hud.touch)
  const touch = useTouchControls();
  // 업데이트 13: 휴대폰 크기 화면이면 간단 화면 (global.css 의 .hud.compact)
  const compact = useCompactHud();
  // 업데이트 26-0: 휴대폰의 작은 창은 한 번에 하나 (바깥을 누르거나 큰 창이 열리면 닫힘)
  useHudPopupCloser();

  // Stage 5-6: 부탁 창이 열려 있으면 터치 기기에서 아래쪽 HUD 를 잠시 숨긴다 (창 뒤로 겹쳐 보이지 않게, 닫으면 바로 돌아온다)
  const questOpen = useQuestStore((st) => st.panel !== null);
  // 업데이트 18: 마을 게시판에 새 쪽지가 있으면 ☰ 에 점 / 사진 모드 중에는 HUD 를 숨긴다 (꺼지지 않고 숨기만)
  const boardUnread = useBoardUnread(useProgressStore((st) => st.userId));
  const photo = usePhotoStore((st) => st.active);
  return (
    <div className={`hud${touch ? ' touch' : ''}${compact ? ' compact' : ''}${questOpen ? ' quest-open' : ''}${photo ? ' photo-hidden' : ''}`}>
      <div className="hud-top">
        <div className="hud-top-left">
          <div className="hud-card hud-title">
            <span className="hud-title-leaf" aria-hidden>
              🌿
            </span>
            <div>
              <div className="hud-title-main">LITTLE FOREST</div>
              <div className="hud-title-sub">🏡 {villageName}</div>
            </div>
          </div>
          {!compact && <VillagePlayers />}
          {/* Stage 5-4: 진행 중인 부탁 */}
          <QuestTracker />
          {/* 업데이트 8-2: 오늘의 부탁 한 줄 */}
          <DailyTracker />
          {/* 업데이트 26-0: 휴대폰에서는 집 단추와 이벤트 아이콘을 부탁 한 줄 아래에 작게 */}
          {compact && (
            <div className="hud-side-row">
              <HomeGuestButton />
              <VisitGameButton />
              <VillageEventBanner />
            </div>
          )}
        </div>
        <div className="hud-top-right-col">
        <div className="hud-top-right">
          {compact && <VillagePlayers />}
          <div className="hud-card hud-place" aria-live="polite">
            <span aria-hidden>📍</span> {placeName ?? '숲속 마을'}
          </div>
          {/* 업데이트 10: 숲의 시계 (계절·날짜·시각·날씨) */}
          <ForestClock />
          {/* 업데이트 22-C: 지금 나오는 물고기·곤충 (잡아 본 것만) */}
          <NowAppearing />
          {/* 개인 집 4-8단계: 내 집 안에서만 "손님 초대" */}
          {!compact && <HomeGuestButton />}
          {/* 업데이트 21-C: 집에 친구가 있을 때 가위바위보·주사위 */}
          {!compact && <VisitGameButton />}
          <button type="button" className="hud-card bag-button" aria-label="가방 열기 (B)" onClick={() => setBagOpen(true)}>
            🎒 <span className="bag-button-coins">{CURRENCY.emoji} {currency ?? '–'}</span>
            <span className="bag-button-coins bag-button-silver" title="은색 동전">
              🪙 {silver ?? '–'}
            </span>
          </button>
          <button
            type="button"
            className="hud-card icon-button quest-button"
            aria-label={questReady ? '퀘스트 열기 (Q) — 보고할 부탁이 있어요' : '퀘스트 열기 (Q)'}
            onClick={() => openQuestJournal()}
          >
            📜
            {questReady && (
              <span className="quest-button-dot" aria-hidden>
                ●
              </span>
            )}
          </button>
          <button
            type="button"
            className="hud-card icon-button quest-button"
            aria-label={boardUnread ? '메뉴 열기 — 마을 게시판에 새 쪽지가 있어요' : '메뉴 열기'}
            onClick={() => setMenuOpen(true)}
          >
            ☰
            {boardUnread && (
              <span className="quest-button-dot board-dot" aria-hidden>
                ●
              </span>
            )}
          </button>
        </div>
          {/* 업데이트 8-1: 미니맵 (누르거나 M 으로 크게 보기) */}
          <Minimap touch={touch} />
        </div>
      </div>

      <MobileControls />
      {/* 개인 집 4-4단계: 내 집 꾸미기 (편집 중일 때만 조작판이 보인다) */}
      <HomeEditController />
      <HomeEditPanel />
      {/* 개인 집 4-8단계: 초대·손님 관리, 받은 초대, 손님일 때 안내 */}
      <HomeInviteController />
      <NetworkBanner />
      {/* 위쪽 가운데: 손님 안내 → 받은 초대 → 알림을 위에서부터 차례로 (서로 겹치지 않게) */}
      <div className="hud-top-center">
        {/* 업데이트 20-C: 숨바꼭질 단계 안내 (숨바꼭질 숲 안에서만) */}
        <HideSeekBanner />
        {!compact && <VillageEventBanner />}
        {/* 업데이트 17: 보스와 싸우는 동안 보스 체력바 */}
        <BossBar />
        <GuestVisitBanner />
        <InvitePopup />
        {/* 업데이트 18: 받은 선물 카드 */}
        <ReceivedGifts />
        <SocialToasts />
      </div>
      <MessageBubble />
      <ActivityUi />
      {/* 업데이트 20-C: 숨바꼭질 대기 정자 패널 · 화면 가리기 · 결과 */}
      <HideSeekLobby />
      {/* 업데이트 23-C: 숲 포탈 앞 확인창 */}
      <CavePortalDialog />
      <VillageEventPanel />
      <VisitGameWindow />
      <HideSeekOverlay />

      <div className="hud-bottom">
        <div className="hud-bottom-left">
          <ChatWindow />
          {/* 업데이트 8-3B: 모험의 숲에서만 HP·MP 바 */}
          <CombatBars />
          <div className="hud-bottom-row">
          <div className="hud-card player-card">
            <span className="player-card-emoji" aria-hidden>
              {SPECIES_INFO[appearance.species].emoji}
            </span>
            <span className="player-card-name">{appearance.name}</span>
          </div>
          {/* 업데이트 19-A: 데리고 다니는 반려동물이 있을 때만 🍎 간식 · ✏️ 이름 */}
          <PetBar />
          {/* 업데이트 26-0: 휴대폰은 왼쪽에 모은다 (상호작용 단추가 나타나도 자리가 바뀌지 않게) */}
          {compact && <EmotePalette />}
          <ControlsHelp />
          </div>
        </div>
        <div className="hud-bottom-right">
          {/* 업데이트 8-3B: 모험의 숲에서만 ⚔️ 공격 · 🌀 회오리 베기 (8-4: 🍑 · 🍋 먹기) */}
          <CombatButtons />
          {!compact && <EmotePalette />}
          <InteractButton />
        </div>
      </div>

      {menuOpen && (
        <GameMenu
          onClose={() => setMenuOpen(false)}
          onEditCharacter={onEditCharacter}
          onLogout={onLogout}
          onExit={onExit}
          // 관리 메뉴 버튼은 소유자에게만 보인다 (보안은 서버가 따로 검사 — 버튼을 숨기는 것만으로 막지 않음)
          onOpenAdmin={village.role === 'owner' ? () => setAdminOpen(true) : undefined}
        />
      )}
      {adminOpen && <AdminPanel village={{ ...village, name: villageName }} onClose={() => setAdminOpen(false)} />}
      {bagOpen && <BagPanel onClose={() => setBagOpen(false)} />}
      {shopOpen && <ShopPanel onClose={closeShop} />}
      {/* 업데이트 8-3C: 뚝딱의 대장간 */}
      {smithOpen && <SmithyPanel onClose={closeSmithy} />}
      {/* 업데이트 10: 모닥불 부엌 */}
      {cookOpen && <CookingPanel onClose={closeKitchen} />}
      {/* 업데이트 8-4: 텃밭 씨앗 고르기 */}
      <SeedPicker />
      {/* 업데이트 26-B: 주민에게 줄 선물 고르기 */}
      <VillagerGiftPicker />
      {/* 업데이트 21-A: 발코니 꾸미기 (집 주인이 뒤 난간 앞에서 E) */}
      <BalconyDecoPanel />
      {questJournalOpen && <QuestJournal onClose={closeQuestJournal} />}
      <MinimapBigOverlay />
      <QuestPanel />
      <HomeGuestPanel />
      {/* 업데이트 18: 선물하기 · 마을 게시판 */}
      <GiftPanel />
      <BoardPanel />
      {/* 업데이트 22-A: 옷 입기 */}
      <OutfitPanel />
    </div>
  );
}

/** 오른쪽 아래 상호작용 영역: 가까운 대상이 있으면 버튼이 켜진다 */
function InteractButton() {
  const target = useUiStore((s) => s.interactTarget);
  // 키보드(PC)는 "E 키를 눌러 …", 터치 기기는 짧은 이름만
  const touch = useTouchControls();
  // 업데이트 26-0: 휴대폰에서는 할 일이 있을 때만 보인다 (내 반려동물 쓰다듬기는 반려동물 단추에)
  const compact = useCompactHud();
  const self = useNetworkStore((s) => s.selfSessionId);
  if (compact && !showsInteractButton(target?.id, self)) return null;
  // 업데이트 18: 가까운 친구가 대상이면 옆에 🎁 선물 버튼 (인사는 큰 버튼 그대로)
  const friendSession = target?.id.startsWith('player:') ? target.id.slice('player:'.length) : null;
  return (
    <div className="interact-area">
      {friendSession && (
        <button type="button" className="hud-card gift-quick" onClick={() => openGiftPanel(friendSession)} aria-label="이 친구에게 선물하기">
          🎁<span className="gift-quick-label">선물</span>
        </button>
      )}
      <button
        type="button"
        className={target ? 'interact-button active' : 'interact-button'}
        disabled={!target}
        onClick={() => interactWithCurrentTarget()}
        aria-label={target ? target.actionLabel : '상호작용할 대상 없음'}
      >
        <span className="interact-key">E</span>
        <span className="interact-label">{target ? (touch ? target.actionLabel : target.keyboardLabel ?? target.actionLabel) : '···'}</span>
      </button>
      {!target && <div className="interact-hint">가까이 가면 할 수 있는 일이 나타나요</div>}
    </div>
  );
}

function MessageBubble() {
  const message = useUiStore((s) => s.message);
  const setMessage = useUiStore((s) => s.setMessage);
  if (!message) return null;
  return (
    <div className="message-wrap">
      <div className="hud-card message-bubble" role="status">
        <div className="message-title">{message.title}</div>
        <div className="message-text">{message.text}</div>
        <button type="button" className="message-close" onClick={() => setMessage(null)} aria-label="닫기">
          ✕
        </button>
      </div>
    </div>
  );
}

/** 화면 아래 조작 안내. 버튼으로 접고 펼 수 있다 (접은 상태는 이 기기에 기억) */
function ControlsHelp() {
  const [open, setOpen] = useState(loadControlsHelpOpen);
  // 업데이트 8-3B: 모험의 숲 안에서는 전투 키 위주로
  const inForest = useInAdventure();
  // 업데이트 20-C: 숨바꼭질 숲 안에서는 숨기·찾기 위주로
  const inHide = useNetworkStore((s) => isHideSeekSpace(s.selfSpace));
  const toggle = (e: MouseEvent<HTMLButtonElement>) => {
    // 버튼에 포커스가 남으면 다음 Enter(채팅)·Space 가 버튼을 또 누르므로 바로 놓는다
    e.currentTarget.blur();
    const next = !open;
    saveControlsHelpOpen(next);
    setOpen(next);
  };
  if (!open) {
    return (
      <button type="button" className="hud-card hud-help hud-help-folded" onClick={toggle} aria-expanded={false} aria-label="조작법 펼치기">
        ⌨️ 조작법 <span aria-hidden>▸</span>
      </button>
    );
  }
  return (
    <div className="hud-card hud-help">
      <button type="button" className="hud-help-toggle" onClick={toggle} aria-expanded aria-label="조작법 접기">
        <span aria-hidden>◂</span> 접기
      </button>
      <span>
        <kbd>W</kbd>
        <kbd>A</kbd>
        <kbd>S</kbd>
        <kbd>D</kbd>/방향키 이동
      </span>
      <span>마우스 오른쪽 드래그 카메라</span>
      {inHide ? (
        <>
          <span>
            <kbd>E</kbd> 숨기·찾기·나오기
          </span>
          <span>숨는 자리 앞에서 눌러요 🙈</span>
          <span>
            <kbd>3</kbd>~<kbd>7</kbd> 감정 표현
          </span>
          <span>
            <kbd>M</kbd> 지도
          </span>
          <span>
            <kbd>Esc</kbd> 메뉴
          </span>
        </>
      ) : inForest ? (
        <>
          <span>
            왼쪽 클릭·<kbd>J</kbd> 공격
          </span>
          <span>
            <kbd>Shift</kbd> 회오리 베기
          </span>
          {/* 업데이트 8-4: 숲 안에서만 1·2 = 먹기 (밖에서는 감정 표현) */}
          <span>
            <kbd>1</kbd> 복숭아 · <kbd>2</kbd> 레몬
          </span>
          {/* 업데이트 20-B: 물약·주먹밥·숫돌은 가방에서 (먹기/쓰기 버튼) */}
          <span>가방에서 물약·숫돌 쓰기</span>
          <span>
            <kbd>3</kbd>~<kbd>7</kbd> 감정 표현
          </span>
          <span>
            <kbd>E</kbd> 나가기
          </span>
          <span>
            <kbd>B</kbd> 가방
          </span>
          <span>
            <kbd>M</kbd> 지도
          </span>
          <span>
            <kbd>Esc</kbd> 메뉴
          </span>
        </>
      ) : (
        <>
      <span>휠 확대·축소</span>
      <span>
        <kbd>E</kbd> 대화·낚시·채집·곤충 잡기
      </span>
      <span>
        <kbd>1</kbd>~<kbd>7</kbd> 감정 표현
      </span>
      <span>
        <kbd>Enter</kbd> 채팅
      </span>
      <span>
        <kbd>B</kbd> 가방
      </span>
      <span>
        <kbd>Q</kbd> 퀘스트
      </span>
      <span>
        <kbd>M</kbd> 지도
      </span>
      <span>
        <kbd>Esc</kbd> 메뉴
      </span>
        </>
      )}
    </div>
  );
}

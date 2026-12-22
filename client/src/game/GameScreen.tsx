import { useOutfitStore } from '../outfits/outfitStore';
import { Component, useEffect, type ReactNode } from 'react';
import { EMOTES, decideSpaceAction, isBattleSpace, resolveMusicSettings, type AvatarAppearance } from '@little-forest/shared';
import type { MyVillage } from '../api/gameApi';
import { focusChat } from '../ui/ChatWindow';
import { sendEmote } from '../ui/EmotePalette';
import { GameCanvas } from './GameCanvas';
import { Hud } from '../ui/Hud';
import { LoadingOverlay } from '../ui/LoadingOverlay';
import { ScreenFade } from '../ui/ScreenFade';
import { attachKeyboard, onKeyPress, setCombatKeyHandler } from '../input/keyboardInput';
import { combatKey, digitKeyAction } from './combat/combatInput';
import { tryCombat, tryEat } from './combat/combatActions';
import { useNetworkStore } from '../net/networkStore';
import { useUiStore } from '../store/uiStore';
import { interactWithCurrentTarget } from './interaction/interactables';
import { acquireVillageConnection, releaseVillageConnection } from '../net/villageConnection';
import { useProgressStore } from '../progress/progressStore';
import { useActivityStore } from '../activity/activityStore';
import { tryLocalJump } from './player/localJump';
import { currentSpaceContext } from './player/jumpControls';
import { setSoundEnabled, startSoundscape, stopSoundscape } from '../sound/soundscape';
import { applyMusicSettings, setMusicPhase, setMusicPlace, startMusic, stopMusic } from '../sound/music';
import { placeForSpace } from '../sound/musicPlaylist';
import { useTimeModeStore } from '../settings/timeModeStore';
import { escapeGuestPanel } from '../net/homeInviteSync';
import { closeShop, confirmDialogue } from '../shop/shopActions';
import { closeSmithy } from '../smith/smithActions';
import { closeQuestPanel, questPrimary } from '../quest/questActions';
import { useQuestStore } from '../quest/questStore';
import { handleQuestJournalKey } from '../quest/questJournal';
import { handleMinimapKey } from './minimap/minimapKeys';
import { usePhotoStore } from '../photo/photoStore';
import { useFriendsStore } from '../friends/friendsStore';
import { useFriendshipStore, villagerGiftOpen } from '../friendship/friendshipStore';
import { closeBoard, closeGiftPanel } from '../friends/friendsActions';
import { PhotoMode } from '../ui/PhotoMode';

interface GameScreenProps {
  userId: string;
  /** DB 에 저장된 내 캐릭터 (서버도 입장할 때 같은 값을 DB 에서 읽는다) */
  appearance: AvatarAppearance;
  village: MyVillage;
  onEditCharacter: () => void;
  onLogout: () => void;
  /** 마을에서 나가기 (진행 상황은 서버가 저장) */
  onExit: () => void;
}

/** 게임 화면 = 3D 캔버스 + HUD. 단축키도 여기서 연결한다. */
export function GameScreen({ userId, appearance, village, onEditCharacter, onLogout, onExit }: GameScreenProps) {
  useEffect(() => attachKeyboard(), []);
  // 게임 서버 연결 (화면을 떠나면 마을에서 나간다)
  useEffect(() => {
    // 내 저장 데이터 상태 준비 (서버가 입장할 때 최신 값을 보내 준다)
    useProgressStore.getState().init(userId, village.role);
    const connection = acquireVillageConnection(village.id, JSON.stringify(appearance));
    return () => releaseVillageConnection(connection);
  }, [appearance, village.id, village.role, userId]);

  // 자연 소리·배경음악: 브라우저는 사용자가 한 번 누른 뒤에만 소리를 낼 수 있다 → 첫 클릭/키/터치 때 시작
  // (휴대폰 브라우저는 손가락을 "뗄 때"(pointerup·touchend)를 사용자 동작으로 쳐 주므로 그때도 시도한다.
  //  이미 시작했으면 멈춘 소리 장치만 깨우고, 음악은 이미 재생 중이면 다시 시작하지 않는다)
  useEffect(() => {
    const start = () => {
      startSoundscape();
      startMusic();
    };
    const events = ['pointerdown', 'pointerup', 'touchend', 'keydown'] as const;
    for (const e of events) window.addEventListener(e, start);
    const apply = () => {
      const settings = useProgressStore.getState().settings;
      setSoundEnabled(settings.soundOn !== false);
      const music = resolveMusicSettings(settings);
      applyMusicSettings(music.musicOn, music.musicVolume);
    };
    apply();
    const unsubscribe = useProgressStore.subscribe(apply);
    // 업데이트 7-B: 시간대(아침·낮·밤)가 바뀌면 곡도 바뀐다
    setMusicPhase(useTimeModeStore.getState().phase);
    const unsubscribePhase = useTimeModeStore.subscribe((s) => setMusicPhase(s.phase));
    // 업데이트 25-A: 장소(마을·광산·모험의 숲)가 바뀌면 그곳 곡으로 (공간이 바뀔 때만, 같은 장소면 아무 일 없음)
    setMusicPlace(placeForSpace(useNetworkStore.getState().selfSpace));
    const unsubscribePlace = useNetworkStore.subscribe((s) => setMusicPlace(placeForSpace(s.selfSpace)));
    return () => {
      for (const e of events) window.removeEventListener(e, start);
      unsubscribe();
      unsubscribePhase();
      unsubscribePlace();
      stopMusic();
      stopSoundscape();
    };
  }, []);

  // 업데이트 8-3B: 모험의 숲에서 J = 공격, Shift = 회오리 베기 (누르는 순간 한 번, 창이 열려 있으면 tryCombat 이 무시)
  useEffect(() => {
    setCombatKeyHandler((code, info) => {
      const move = combatKey(code, { inAdventure: isBattleSpace(useNetworkStore.getState().selfSpace), ...info });
      if (!move) return false;
      tryCombat(move);
      return true;
    });
    return () => setCombatKeyHandler(null);
  }, []);

  useEffect(
    () =>
      onKeyPress((code) => {
        const ui = useUiStore.getState();
        const activity = useActivityStore.getState();
        // Space: 대화 > 낚시 > 점프 순서로 하나만 (입력창에 글자를 칠 때·꾹 눌러 반복될 때는 여기까지 오지 않는다)
        if (code === 'Space') {
          const action = decideSpaceAction(currentSpaceContext());
          if (action === 'dialogue') confirmDialogue();
          else if (action === 'fish') interactWithCurrentTarget(); // 낚시는 Space 로도 던지고 당길 수 있다
          else if (action === 'jump') tryLocalJump();
          return;
        }
        // 업데이트 18: 사진 모드 — 숫자키 포즈(감정 표현)만, Esc 는 사진 모드 조작판이 받는다
        if (usePhotoStore.getState().active) {
          if (/^(Digit|Numpad)[1-7]$/.test(code)) {
            const digit = digitKeyAction(code, false);
            if (digit && 'emote' in digit) sendEmote(EMOTES[digit.emote]);
          }
          return;
        }
        // 업데이트 22-A: 옷 입기 창이 열려 있으면 Esc 로 닫기만
        if (useOutfitStore.getState().panelOpen) {
          if (code === 'Escape') useOutfitStore.getState().closePanel();
          return;
        }
        // 업데이트 18: 선물·게시판 창이 열려 있으면 Esc 로 닫기만
        const friends = useFriendsStore.getState();
        if (friends.giftOpen || friends.boardOpen) {
          if (code === 'Escape') {
            if (friends.giftOpen) closeGiftPanel();
            else closeBoard();
          }
          return;
        }
        // 업데이트 26-B: 주민 선물 고르기 창이 열려 있으면 Esc 로 닫기만
        if (villagerGiftOpen()) {
          if (code === 'Escape') useFriendshipStore.getState().closeGift();
          return;
        }
        // Stage 5-4 퀘스트 창: E·Enter 로 첫 버튼(수락·보상·닫기), Esc 로 닫기
        if (useQuestStore.getState().panel) {
          if (code === 'Escape') closeQuestPanel();
          else if (code === 'KeyE' || code === 'Enter' || code === 'NumpadEnter') questPrimary();
          return;
        }
        // 주민과 대화 중: E·Enter 로 다음 대사, Esc 로 닫기 (다른 조작은 받지 않음)
        if (activity.dialogue) {
          if (code === 'Escape') activity.closeDialogue();
          else if (code === 'KeyE' || code === 'Enter' || code === 'NumpadEnter') confirmDialogue();
          return;
        }
        // 마을 관리 창이 열려 있으면 Esc 로 닫기만 하고 게임 조작은 받지 않는다
        if (ui.adminOpen) {
          if (code === 'Escape') ui.setAdminOpen(false);
          return;
        }
        // 도토리 상점: 열려 있으면 Esc 로 닫기만 (게임 조작은 받지 않음)
        if (ui.shopOpen) {
          if (code === 'Escape') closeShop();
          return;
        }
        // 업데이트 8-3C 대장간: 열려 있으면 Esc 로 닫기만
        if (ui.smithOpen) {
          if (code === 'Escape') closeSmithy();
          return;
        }
        // 업데이트 10 모닥불 부엌: 열려 있으면 Esc 로 닫기만
        if (ui.cookOpen) {
          if (code === 'Escape') ui.setCookOpen(false);
          return;
        }
        // 업데이트 8-4 텃밭 씨앗 고르기: 열려 있으면 Esc 로 닫기만
        if (ui.seedPickerPlot) {
          if (code === 'Escape') ui.setSeedPickerPlot(null);
          return;
        }
        // 업데이트 6-2 퀘스트 일지: 열려 있으면 Q·Esc 로 닫기만, 닫혀 있으면 Q 로 열기
        // (다른 창·대화·가구 편집 중에는 열지 않는다. 편집 중 Q 는 keyboardInput 의 가로채기가 먼저 받아 회전만 한다)
        if (handleQuestJournalKey(code)) return;
        // 업데이트 8-1 미니맵: 크게 보는 중이면 M·Esc 로 닫기만, 아니면 M 으로 크게 보기
        if (handleMinimapKey(code)) return;
        // 가방: B 로 열고 닫기, 열려 있으면 Esc 로 닫기
        if (ui.bagOpen) {
          if (code === 'Escape' || code === 'KeyB') ui.setBagOpen(false);
          return;
        }
        // 손님 관리 창: Esc 는 한 겹씩 (내보내기 확인 → 관리 창). 가구 편집 중에는 이 창이 열리지 않는다 — 편집의 Esc 는 편집이 먼저 가로챈다
        if (ui.guestPanelOpen) {
          if (code === 'Escape') escapeGuestPanel();
          return;
        }
        if (code === 'KeyB' && !ui.menuOpen) {
          ui.setBagOpen(true);
          return;
        }
        if (code === 'Escape') {
          if (ui.message && !ui.menuOpen) ui.setMessage(null);
          else ui.setMenuOpen(!ui.menuOpen);
        } else if (code === 'KeyE' && !ui.menuOpen) {
          interactWithCurrentTarget();
        } else if (/^(Digit|Numpad)[1-7]$/.test(code) && !ui.menuOpen) {
          // 업데이트 8-4: 모험의 숲에서는 1 = 복숭아, 2 = 레몬. 그 밖(그리고 숲의 3~7)은 감정 표현 (😊 버튼과 같은 순서)
          const digit = digitKeyAction(code, isBattleSpace(useNetworkStore.getState().selfSpace));
          if (digit && 'eat' in digit) tryEat(digit.eat);
          else if (digit) sendEmote(EMOTES[digit.emote]);
        } else if ((code === 'Enter' || code === 'NumpadEnter') && !ui.menuOpen) {
          focusChat();
        } else if (code === 'KeyC' && import.meta.env.DEV) {
          ui.toggleColliders();
        }
      }),
    [],
  );

  // 게임 화면을 떠날 때 메뉴·말풍선 상태 정리
  useEffect(
    () => () => {
      const ui = useUiStore.getState();
      ui.setMenuOpen(false);
      ui.setGuestPanelOpen(false);
      ui.setMessage(null);
      ui.setInteractTarget(null);
      ui.setAdminOpen(false);
      ui.setSeedPickerPlot(null);
      useFriendshipStore.getState().closeGift();
      ui.setBagOpen(false);
      ui.closeQuestJournal();
      ui.setMinimapOpen(false);
      closeShop();
      closeQuestPanel();
      usePhotoStore.getState().close();
      useFriendsStore.getState().reset();
      ui.setSceneReady(false);
    },
    [],
  );

  return (
    <div className="game-root">
      <CanvasErrorBoundary>
        <GameCanvas appearance={appearance} />
      </CanvasErrorBoundary>
      <ScreenFade />
      <Hud appearance={appearance} village={village} onEditCharacter={onEditCharacter} onLogout={onLogout} onExit={onExit} />
      {/* 업데이트 18: 사진 찍기 모드 (켜져 있으면 HUD 는 숨는다) */}
      <PhotoModeLayer fallbackName={village.name} />
      <LoadingOverlay onLeave={onExit} />
    </div>
  );
}

function PhotoModeLayer({ fallbackName }: { fallbackName: string }) {
  const name = useProgressStore((s) => s.village?.name) ?? fallbackName;
  return <PhotoMode villageName={name} />;
}

/** WebGL 을 쓸 수 없는 환경 등에서 하얀 화면 대신 안내를 보여준다 */
class CanvasErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  render() {
    if (this.state.error) {
      return (
        <div className="fallback">
          <div className="hud-card">
            <h2>숲을 그리지 못했어요 🍂</h2>
            <p>이 브라우저에서 3D 그래픽(WebGL)을 사용할 수 없는 것 같아요.</p>
            <p>최신 Chrome·Edge·Safari 에서 하드웨어 가속을 켜고 다시 열어 주세요.</p>
            <small>{this.state.error.message}</small>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

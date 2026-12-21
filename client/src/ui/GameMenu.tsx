import { openOutfitPanel } from '../outfits/outfitActions';
import { useState } from 'react';
import { SoundTimeSettings } from './SoundSettings';
import { VersionLine } from './VersionLine';
import { resolveMinimapOn } from '@little-forest/shared';
import { useProgressStore } from '../progress/progressStore';
import { requestCameraReset } from '../game/camera/cameraFocus';
import { useUiStore } from '../store/uiStore';
import { openBoard, openGiftPanel } from '../friends/friendsActions';
import { useBoardUnread } from '../friends/friendsStore';
import { usePhotoStore } from '../photo/photoStore';

interface GameMenuProps {
  onClose: () => void;
  onEditCharacter: () => void;
  onLogout: () => void;
  onExit: () => void;
  /** 마을 관리자에게만 전달된다 */
  onOpenAdmin?: () => void;
}

/** 간단한 게임 메뉴 (Esc 또는 ☰ 버튼). 열려 있는 동안 캐릭터는 움직이지 않는다. */
export function GameMenu({ onClose, onEditCharacter, onLogout, onExit, onOpenAdmin }: GameMenuProps) {
  const [showHelp, setShowHelp] = useState(false);
  const [showSound, setShowSound] = useState(false);
  const showColliders = useUiStore((s) => s.showColliders);
  const toggleColliders = useUiStore((s) => s.toggleColliders);
  const boardUnread = useBoardUnread(useProgressStore((s) => s.userId));

  return (
    <div className="menu-backdrop" onClick={onClose}>
      <div className="hud-card menu-panel" role="dialog" aria-modal="true" aria-label="게임 메뉴" onClick={(e) => e.stopPropagation()}>
        <h2>🍃 메뉴</h2>
        <button type="button" className="menu-item primary" onClick={onClose} autoFocus>
          계속하기
        </button>
        {/* 업데이트 18: 친구와 함께 */}
        <div className="menu-friends" role="group" aria-label="친구와 함께">
          <button type="button" className="menu-item menu-friend" onClick={() => openGiftPanel()}>
            <span aria-hidden>🎁</span>
            <span>선물하기</span>
          </button>
          <button type="button" className="menu-item menu-friend" onClick={() => openBoard()}>
            <span aria-hidden>📌</span>
            <span>게시판</span>
            {boardUnread && <span className="menu-friend-new">새 쪽지</span>}
          </button>
          <button type="button" className="menu-item menu-friend" onClick={() => usePhotoStore.getState().open()}>
            <span aria-hidden>📷</span>
            <span>사진 찍기</span>
          </button>
          {/* 업데이트 22-A */}
          <button
            type="button"
            className="menu-item menu-friend"
            onClick={() => {
              onClose();
              openOutfitPanel();
            }}
          >
            <span aria-hidden>👕</span>
            <span>옷 입기</span>
          </button>
        </div>
        <button
          type="button"
          className="menu-item"
          onClick={() => {
            requestCameraReset();
            onClose();
          }}
        >
          카메라 시점 초기화
        </button>
        <button type="button" className="menu-item" onClick={() => setShowSound((v) => !v)} aria-expanded={showSound}>
          🔊 소리·시간대·화질 {showSound ? '▲' : '▼'}
        </button>
        {showSound && (
          <div className="menu-sound">
            <SoundTimeSettings />
          </div>
        )}
        <MinimapToggle />
        <button type="button" className="menu-item" onClick={() => setShowHelp((v) => !v)} aria-expanded={showHelp}>
          조작 방법 {showHelp ? '▲' : '▼'}
        </button>
        {showHelp && (
          <ul className="menu-help">
            <li>
              <kbd>W</kbd>
              <kbd>A</kbd>
              <kbd>S</kbd>
              <kbd>D</kbd> 또는 방향키 — 걷기 (카메라가 보는 방향 기준)
            </li>
            <li>마우스 오른쪽 드래그 — 시점 돌리기 (휴대폰은 손가락 드래그)</li>
            <li>모험의 숲: 왼쪽 클릭·J — 공격, Shift — 회오리 베기, 1 — 복숭아, 2 — 레몬</li>
            <li>가방의 "먹기"·"쓰기" — 모험의 숲에서 물약·주먹밥·요리를 먹고, 숫돌로 10분 동안 공격을 세게 해요 (포근이의 "실용품 🌰" 탭에서 살 수 있어요)</li>
            <li>마우스 휠 — 확대·축소</li>
            <li>
              <kbd>E</kbd> — 가까운 것과 상호작용 (주민과 이야기, 연못·강·바다 낚시, 곤충 잡기 🫙, 꽃·열매 따기, 꽃밭 가꾸기, 내 집 발코니 밭에 비료 주기, 친구에게 인사, 표지판)
            </li>
            <li>
              <kbd>1</kbd>~<kbd>7</kbd> 또는 😊 버튼 — 감정 표현 (손 흔들기·웃기·춤추기·앉기·하트·놀람·졸려요)
            </li>
            <li>
              <kbd>Enter</kbd> — 채팅 입력, 다시 <kbd>Enter</kbd> 로 보내기 (<kbd>Esc</kbd> 로 게임으로)
            </li>
            <li>
              <kbd>Space</kbd> — 낚시할 때 당기기, 대화 넘기기
            </li>
            <li>
              <kbd>E</kbd> — 숨바꼭질 숲(마을 남서쪽 정자·두리)에서 숨기·찾기·나오기
            </li>
            <li>
              🎉 마을 이벤트(주말 낚시 대회 · 매달 첫 주 꽃 축제) — 위쪽 안내 띠를 눌러 점수와 선물을 확인하고 🎁 받기
            </li>
            <li>
              <kbd>E</kbd> — 내 집 발코니 뒤 난간 앞에서 🎨 꾸미기(울타리 색·가구·밭 늘리기·친구 물 주기 허용), 친구 집에서는 허용된 밭에 물 주기
            </li>
            <li>
              🎲 같이 놀기 버튼 — 내 집에 친구가 한 명 놀러 와 있을 때(또는 친구 집에 놀러 갔을 때) 위쪽 버튼으로 가위바위보·주사위를 신청해요. 끝까지 하면 둘 다 소소한 🌰, 져도 잃는 건 없어요
            </li>
            <li>
              <kbd>B</kbd> — 가방 (가방·도감·장식물·반려동물·설정)
            </li>
            <li>
              👕 옷 입기 — 가방의 장비 칸이나 이 메뉴에서 모자·옷·소품을 골라 입어요. 새 옷은 포근이 상점의 "👒 옷" 탭에서 🌰 로 사요 (무료 옷도 있어요)
            </li>
            <li>🐾 반려동물을 데리고 다니면 왼쪽 아래 막대로 🍎 간식 주기 · ✏️ 이름 짓기 (가까이에서 <kbd>E</kbd> 는 쓰다듬기)</li>
            <li>친구 목록의 🔈 — 그 친구의 채팅 숨기기 (음소거)</li>
            <li>
              <kbd>M</kbd> 또는 오른쪽 위 미니맵 누르기 — 큰 지도 (나는 초록 점)
            </li>
            <li>
              <kbd>Esc</kbd> — 메뉴 열기·닫기 (소리·배경음악·시간대 설정도 여기에)
            </li>
          </ul>
        )}
        <button
          type="button"
          className="menu-item"
          onClick={() => {
            onClose();
            onEditCharacter();
          }}
        >
          캐릭터 바꾸기
        </button>
        {onOpenAdmin && (
          <button
            type="button"
            className="menu-item admin"
            onClick={() => {
              onClose();
              onOpenAdmin();
            }}
          >
            🔑 마을 관리 (초대·구성원)
          </button>
        )}
        <button type="button" className="menu-item" onClick={onExit}>
          🌙 마을에서 나가기
        </button>
        <button type="button" className="menu-item subtle" onClick={onLogout}>
          로그아웃
        </button>
        <p className="menu-note">💾 가방·도감·꽃밭·위치는 자동으로 저장돼요.</p>
        {import.meta.env.DEV && (
          <button type="button" className="menu-item dev" onClick={toggleColliders}>
            🛠 충돌 영역 {showColliders ? '숨기기' : '보기'} <kbd>C</kbd>
          </button>
        )}
        <VersionLine />
      </div>
    </div>
  );
}

/** 업데이트 8-1: 미니맵 보기 켜기·끄기 (계정에 저장) */
function MinimapToggle() {
  const on = useProgressStore((s) => resolveMinimapOn(s.settings));
  const update = useProgressStore((s) => s.updateSettings);
  return (
    <label className="check-row menu-check">
      <input type="checkbox" checked={on} onChange={(e) => update((s) => ({ ...s, minimapOn: e.target.checked }))} />
      🗺️ 미니맵 보기
    </label>
  );
}

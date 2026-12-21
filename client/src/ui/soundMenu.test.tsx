import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';

vi.mock('../sound/soundscape', () => ({ playSfx: () => undefined }));
const memoryStorage = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), clear: () => m.clear(), key: () => null, length: 0 };
};
vi.stubGlobal('window', { location: { protocol: 'http:', hostname: 'localhost', origin: 'http://localhost' } });
vi.stubGlobal('sessionStorage', memoryStorage());
vi.stubGlobal('localStorage', memoryStorage());

const { GameMenu } = await import('./GameMenu');
const { SoundTimeSettings } = await import('./SoundSettings');
const { SettingsTab } = await import('./BagPanel');

const noop = () => undefined;

describe('소리·시간대 설정은 Esc 메뉴에 (업데이트 7+)', () => {
  it('Esc 메뉴에 "소리·시간대" 묶음 버튼이 있고 처음에는 접혀 있다', () => {
    const html = renderToStaticMarkup(<GameMenu onClose={noop} onEditCharacter={noop} onLogout={noop} onExit={noop} />);
    expect(html).toContain('소리·시간대');
    expect(html).toMatch(/aria-expanded="false"[^>]*>🔊 소리·시간대/);
    expect(html).not.toContain('배경음악 듣기');
  });

  it('메뉴 맨 아래에 작은 버전 표시 (업데이트 9) — 내 PC 에서는 "local", 서버 값은 열 때 읽어 옴', () => {
    const html = renderToStaticMarkup(<GameMenu onClose={noop} onEditCharacter={noop} onLogout={noop} onExit={noop} />);
    expect(html).toContain('class="menu-version"');
    expect(html).toContain('화면 local · 서버 …');
    expect(html).not.toContain('새로고침');
  });

  it('메뉴에 "미니맵 보기" 켜기·끄기가 있고 처음에는 켜져 있다 (업데이트 8-1)', () => {
    const html = renderToStaticMarkup(<GameMenu onClose={noop} onEditCharacter={noop} onLogout={noop} onExit={noop} />);
    expect(html).toMatch(/<input type="checkbox" checked=""\/>🗺️ 미니맵 보기/);
  });

  it('펼치면 효과음·배경음악·음악 크기·시간대가 있다', () => {
    const html = renderToStaticMarkup(<SoundTimeSettings />);
    expect(html).toContain('자연 소리·효과음 듣기');
    expect(html).toContain('배경음악 듣기');
    expect(html).toContain('음악 크기');
    expect(html).toContain('type="range"');
    expect(html).toContain('시간대');
    expect(html).toContain('🕰️ 자동');
    expect(html).toContain('계정에 저장돼요');
  });

  it('가방 설정 탭에는 소리·시간대가 없고 Esc 메뉴로 안내한다 (채팅 설정은 그대로)', () => {
    const html = renderToStaticMarkup(<SettingsTab />);
    expect(html).not.toContain('배경음악 듣기');
    expect(html).not.toContain('자연 소리·효과음 듣기');
    expect(html).not.toContain('time-mode');
    expect(html).toContain('채팅창 펼쳐 두기');
    expect(html).toContain('채팅을 숨긴 친구');
    expect(html).toContain('소리·시간대');
  });
});

describe('업데이트 25-D: 화질 설정', () => {
  it('소리·시간대 설정 안에 화질(자동·선명하게·부드럽게)이 있고 기본은 자동', async () => {
    const html = renderToStaticMarkup(<SoundTimeSettings />);
    expect(html).toContain('🖼️ 화질');
    expect(html).toMatch(/aria-checked="true"[^>]*>🔄 자동/);
    expect(html).toContain('✨ 선명하게');
    expect(html).toContain('🍃 부드럽게');
  });

  it('고르면 이 기기에 저장되고, 다시 읽어도 같다', async () => {
    const { useQualityModeStore, loadQualityMode, QUALITY_MODE_STORAGE_KEY } = await import('../game/quality/qualityModeStore');
    useQualityModeStore.getState().setMode('sharp');
    expect(localStorage.getItem(QUALITY_MODE_STORAGE_KEY)).toBe('sharp');
    expect(loadQualityMode()).toBe('sharp');
    useQualityModeStore.getState().setMode('bogus' as never);
    expect(useQualityModeStore.getState().mode).toBe('sharp');
    localStorage.setItem(QUALITY_MODE_STORAGE_KEY, '이상한값');
    expect(loadQualityMode()).toBe('auto');
  });
});

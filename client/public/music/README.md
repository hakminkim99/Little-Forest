# 배경음악 파일 넣는 곳 (업데이트 25-A)

여기에 음원 파일을 넣고 `client/src/sound/musicPlaylist.ts` 의 `MUSIC_PLAYLIST` 에서 이름만 적으면 그 곡이 나와요.

```ts
export const MUSIC_PLAYLIST = {
  village: { morning: 'file:village.mp3', day: 'file:village.mp3', night: 'file:village.mp3' }, // 마을·집·발코니·숨바꼭질 숲
  mine: 'file:mine.mp3',           // 광산 1층·깊은 광산
  adventure: 'file:adventure.mp3', // 모험의 숲·수정 동굴
};
```

- **형식**: mp3 (128~192kbps 권장 — 아이폰·안드로이드·컴퓨터 모두 재생). m4a(AAC)도 돼요. ogg·wav 는 쓰지 않아요.
- **이름**: 영어 소문자·숫자·`-` 만 (예: `mine.mp3`, `forest-night.mp3`).
- **반복**: 곡 끝에서 처음으로 저절로 이어져요 (앞뒤 무음은 잘라서 반복). 끝과 처음이 자연스럽게 이어지는 곡이면 더 좋아요.
- **크기**: 그 장소에 처음 들어갈 때 받아요. 휴대폰을 위해 곡 하나에 5MB 안쪽을 권해요.
- **파일이 없거나 못 틀면** 음원 없이 합성한 곡(`'synth:village'`, `'synth:mine'`, `'synth:adventure'`)이 대신 나와요. 표의 값을 `'synth:morning'` 처럼 적으면 합성 곡을 바로 쓸 수 있어요 (`morning`·`afternoon`·`night`·`village`·`mine`·`adventure`).

## 저작권 주의
- 직접 만들었거나 **상업적 이용이 허락된** 곡만 넣어 주세요.
- 이 폴더의 `*.mp3`·`*.m4a` 는 `.gitignore` 로 **커밋·배포되지 않아요** (내 PC 에서만 들려요). 배포된 게임에서는 합성 곡이 나와요.
- 쓸 권리가 확인된 곡을 배포하려면 `.gitignore` 에 그 파일만 예외(`!client/public/music/그파일.mp3`)로 적고, 아래에 출처·라이선스를 남긴 뒤 커밋해요.

| 파일 | 곡 · 만든 사람 | 라이선스 / 출처 |
|---|---|---|
| (아직 없음) | | |

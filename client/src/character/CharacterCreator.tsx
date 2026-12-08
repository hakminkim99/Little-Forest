import { useMemo, useState, type FormEvent } from 'react';
import {
  AVATAR_COLORS,
  NAME_MAX_LENGTH,
  SPECIES,
  SPECIES_INFO,
  getAvatarColor,
  validateName,
  type AvatarAppearance,
  type Species,
} from '@little-forest/shared';
import { AvatarPreview } from './AvatarPreview';

interface CharacterCreatorProps {
  initial: AvatarAppearance | null;
  onStart: (appearance: AvatarAppearance) => void;
  /** 위쪽에 띄울 안내 (예: 초대 링크로 마을 주민이 되었어요) */
  notice?: string;
}

/** 캐릭터 만들기: 동물 → 색 → 이름 → 시작 */
export function CharacterCreator({ initial, onStart, notice }: CharacterCreatorProps) {
  const [species, setSpecies] = useState<Species>(initial?.species ?? 'rabbit');
  const [colorId, setColorId] = useState(initial?.colorId ?? AVATAR_COLORS.rabbit[0].id);
  const [name, setName] = useState(initial?.name ?? '');
  const [touched, setTouched] = useState(false);
  const [walking, setWalking] = useState(false);

  const nameCheck = validateName(name);
  const color = getAvatarColor(species, colorId);
  const preview = useMemo<AvatarAppearance>(
    () => ({ species, colorId: color.id, name: nameCheck.ok ? nameCheck.name : '' }),
    [species, color.id, nameCheck],
  );

  const chooseSpecies = (next: Species) => {
    setSpecies(next);
    // 같은 이름의 색이 없으면 첫 번째 색으로
    if (!AVATAR_COLORS[next].some((c) => c.id === colorId)) setColorId(AVATAR_COLORS[next][0].id);
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setTouched(true);
    if (!nameCheck.ok) return;
    onStart({ species, colorId: color.id, name: nameCheck.name });
  };

  return (
    <div className="creator">
      <div className="creator-preview">
        <AvatarPreview appearance={preview} walking={walking} />
        <div className="creator-preview-name">{nameCheck.ok ? nameCheck.name : '이름을 지어 주세요'}</div>
        <button type="button" className="chip-button" onClick={() => setWalking((w) => !w)}>
          {walking ? '🧍 멈추기' : '🚶 걸어 보기'}
        </button>
      </div>

      <form className="creator-panel" onSubmit={submit}>
        <header>
          <div className="creator-kicker">🌿 LITTLE FOREST</div>
          <h1>나만의 주민 만들기</h1>
          <p>작은 숲에서 지낼 모습을 골라 주세요.</p>
          {notice && <div className="gate-notice ok">{notice}</div>}
        </header>

        <section>
          <h2>동물</h2>
          <div className="species-grid" role="radiogroup" aria-label="동물 종류">
            {SPECIES.map((s) => (
              <button
                key={s}
                type="button"
                role="radio"
                aria-checked={species === s}
                className={species === s ? 'species-card selected' : 'species-card'}
                onClick={() => chooseSpecies(s)}
              >
                <span className="species-emoji" aria-hidden>
                  {SPECIES_INFO[s].emoji}
                </span>
                <span className="species-name">{SPECIES_INFO[s].name}</span>
                <span className="species-desc">{SPECIES_INFO[s].description}</span>
              </button>
            ))}
          </div>
        </section>

        <section>
          <h2>
            색 <span className="section-note">{color.name}</span>
          </h2>
          <div className="color-row" role="radiogroup" aria-label="캐릭터 색상">
            {AVATAR_COLORS[species].map((c) => (
              <button
                key={c.id}
                type="button"
                role="radio"
                aria-checked={c.id === color.id}
                aria-label={c.name}
                title={c.name}
                className={c.id === color.id ? 'swatch selected' : 'swatch'}
                style={{ background: `linear-gradient(135deg, ${c.main} 0 55%, ${c.patch ?? c.belly} 55% 100%)` }}
                onClick={() => setColorId(c.id)}
              />
            ))}
          </div>
        </section>

        <section>
          <h2>
            이름{' '}
            <span className="section-note">
              {Array.from(name.trim()).length}/{NAME_MAX_LENGTH}
            </span>
          </h2>
          <input
            className="name-input"
            value={name}
            maxLength={NAME_MAX_LENGTH + 10}
            placeholder="예: 모모"
            autoComplete="off"
            onChange={(e) => setName(e.target.value)}
            onBlur={() => setTouched(true)}
            aria-invalid={touched && !nameCheck.ok}
            aria-describedby="name-help"
          />
          <div id="name-help" className={touched && !nameCheck.ok ? 'field-help error' : 'field-help'}>
            {touched && !nameCheck.ok ? nameCheck.reason : '한글·영문·숫자, 최대 10글자'}
          </div>
        </section>

        <button type="submit" className="start-button" disabled={!nameCheck.ok}>
          숲으로 출발! 🌱
        </button>
        <p className="temp-note">💾 캐릭터는 내 계정에 저장돼요. 다른 기기에서 로그인해도 같은 모습이에요.</p>
      </form>
    </div>
  );
}

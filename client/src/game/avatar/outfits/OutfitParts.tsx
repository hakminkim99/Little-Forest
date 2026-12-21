import { getOutfit, type OutfitState } from '@little-forest/shared';
import { BodyAccessory, HeadAccessory } from './Accessories';
import { Bottom } from './Bottoms';
import { Hat } from './Hats';
import { Top } from './Tops';
import { hatTransform, splitOutfit, tailOutfitPosition } from './outfitPlacement';

/**
 * 업데이트 22-A: 옷을 캐릭터 묶음 안에 붙인다 (머리 묶음 / 몸통 묶음).
 * 묶음 안에 있으므로 걷기·앉기·감정 동작에 같이 움직인다. 옷이 없으면 아무것도 그리지 않는다.
 */
export function HeadOutfit({ outfit, species }: { outfit?: OutfitState; species: string }) {
  const parts = splitOutfit(outfit).head;
  if (parts.length === 0) return null;
  const hat = hatTransform(species);
  return (
    <group>
      {parts.map(({ slot, id }) => {
        const def = getOutfit(id)!;
        if (slot === 'hat') {
          return (
            <group key={slot} position={hat.position} rotation-x={hat.rotationX} scale={hat.scale}>
              <Hat def={def} />
            </group>
          );
        }
        return <HeadAccessory key={slot} def={def} species={species} />;
      })}
    </group>
  );
}

export function BodyOutfit({ outfit, species = 'rabbit' }: { outfit?: OutfitState; species?: string }) {
  const parts = splitOutfit(outfit).body;
  if (parts.length === 0) return null;
  return (
    <group>
      {parts.map(({ slot, id }) => {
        const def = getOutfit(id)!;
        if (slot === 'top') return <Top key={slot} def={def} species={species} />;
        if (slot === 'bottom') {
          return (
            <group key={slot} position={tailOutfitPosition(species)}>
              <Bottom def={def} />
            </group>
          );
        }
        return <BodyAccessory key={slot} def={def} />;
      })}
    </group>
  );
}

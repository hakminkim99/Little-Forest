import { useNetworkStore } from '../net/networkStore';
import { AvatarPreview } from '../character/AvatarPreview';
import type { OutfitState } from '@little-forest/shared';

/**
 * 업데이트 22-A: 내 캐릭터에 옷을 입혀 본 미리보기 (사지 않아도, 입지 않아도). 보여 주기만 한다.
 * 내 동물·색·이름은 방 상태(서버가 정한 값)에서 읽는다.
 */
export function OutfitPreview({ outfit }: { outfit: OutfitState }) {
  const self = useNetworkStore((s) => s.players.find((p) => p.isSelf));
  if (!self) return null;
  return (
    <div className="outfit-preview" aria-hidden>
      <AvatarPreview appearance={{ species: self.species, colorId: self.colorId, name: self.name, outfit }} walking={false} />
    </div>
  );
}

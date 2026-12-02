import {
  Archive, Bath, Bed, CookingPot, LampDesk, Sofa, Sprout, SquareDashed, WashingMachine,
  type LucideIcon,
} from 'lucide-react';

export type RoomIconTone =
  | 'indigo'
  | 'cyan'
  | 'blue'
  | 'amber'
  | 'violet'
  | 'emerald'
  | 'teal'
  | 'purple'
  | 'neutral';

export interface RoomIconInfo {
  Icon: LucideIcon;
  tone: RoomIconTone;
}

const ROOM_ICON_RULES: ReadonlyArray<{ pattern: RegExp; Icon: LucideIcon; tone: RoomIconTone }> = [
  { pattern: /bed|master|guest/i, Icon: Bed, tone: 'indigo' },
  { pattern: /bath|shower|powder|toilet/i, Icon: Bath, tone: 'cyan' },
  { pattern: /living|family|lounge|dining/i, Icon: Sofa, tone: 'blue' },
  { pattern: /kitchen|cook/i, Icon: CookingPot, tone: 'amber' },
  { pattern: /closet|wardrobe|storage|pantry/i, Icon: Archive, tone: 'violet' },
  { pattern: /porch|balcony|patio|deck|terrace|garden/i, Icon: Sprout, tone: 'emerald' },
  { pattern: /w\/d|laundry|utility|wash/i, Icon: WashingMachine, tone: 'teal' },
  { pattern: /office|study|desk/i, Icon: LampDesk, tone: 'purple' },
];

const FALLBACK_ICON: RoomIconInfo = { Icon: SquareDashed, tone: 'neutral' };

/** Picks a semantic icon and colour tone from a room's display name. */
export function getRoomIcon(name: string): RoomIconInfo {
  for (const rule of ROOM_ICON_RULES) {
    if (rule.pattern.test(name)) return { Icon: rule.Icon, tone: rule.tone };
  }
  return FALLBACK_ICON;
}

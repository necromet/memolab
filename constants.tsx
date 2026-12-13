import { THEME_PRESETS, getThemePreset } from '@memolab/ui/theme-presets';
import type { NeonVariant, ThemePresetDef } from '@memolab/ui/theme-presets';

export type { NeonVariant, ThemePresetDef };
export interface NeonPresetDef {
  id: string;
  name: string;
  primary: { dark: NeonVariant; light: NeonVariant };
  secondary: { dark: NeonVariant; light: NeonVariant };
  accent: { dark: NeonVariant; light: NeonVariant };
}

const v = (r: number, g: number, b: number): NeonVariant => ({ rgb: `${r}, ${g}, ${b}`, tailwind: `rgb(${r}, ${g}, ${b})` });

export const NEON_PRESETS: NeonPresetDef[] = [
  {
    id: 'yellow-ink', name: 'Yellow Ink',
    primary:   { dark: v(230,183,44), light: v(133,98,0) },
    secondary: { dark: v(242,211,119), light: v(110,83,8) },
    accent:    { dark: v(230,183,44), light: v(133,98,0) },
  },
  {
    id: 'riso-ink', name: 'Riso Ink',
    primary:   { dark: v(139,213,202), light: v(25,121,119) },
    secondary: { dark: v(245,189,230), light: v(168,58,132) },
    accent:    { dark: v(138,173,244), light: v(52,92,165) },
  },
  {
    id: 'garden', name: 'Garden',
    primary:   { dark: v(129,140,248), light: v(79,70,229) },
    secondary: { dark: v(45,212,191),  light: v(20,184,166) },
    accent:    { dark: v(252,211,77),  light: v(245,158,11) },
  },
  {
    id: 'cyber', name: 'Cyber',
    primary:   { dark: v(248,113,113), light: v(180,40,40) },
    secondary: { dark: v(34,211,238),  light: v(10,120,150) },
    accent:    { dark: v(192,132,252), light: v(100,50,170) },
  },
  {
    id: 'ocean', name: 'Ocean',
    primary:   { dark: v(96,165,250),  light: v(30,80,170) },
    secondary: { dark: v(45,212,191),  light: v(15,120,105) },
    accent:    { dark: v(34,211,238),  light: v(10,120,150) },
  },
  {
    id: 'sunset', name: 'Sunset',
    primary:   { dark: v(251,146,60),  light: v(190,80,15) },
    secondary: { dark: v(244,114,182), light: v(170,40,100) },
    accent:    { dark: v(250,204,21),  light: v(180,130,0) },
  },
  {
    id: 'forest', name: 'Forest',
    primary:   { dark: v(74,222,128),  light: v(22,120,60) },
    secondary: { dark: v(163,230,53),  light: v(100,150,10) },
    accent:    { dark: v(45,212,191),  light: v(15,120,105) },
  },
  {
    id: 'ember', name: 'Ember',
    primary:   { dark: v(251,113,133), light: v(180,40,55) },
    secondary: { dark: v(251,146,60),  light: v(190,80,15) },
    accent:    { dark: v(250,204,21),  light: v(180,130,0) },
  },
];

export { THEME_PRESETS };

export function getLabThemePreset(id: string): ThemePresetDef {
  return getThemePreset(id);
}

export const INDIVIDUAL_COLORS: Record<string, { dark: NeonVariant; light: NeonVariant }> = {
  red:    { dark: v(248,113,113), light: v(180,40,40) },
  orange: { dark: v(251,146,60),  light: v(190,80,15) },
  yellow: { dark: v(250,204,21),  light: v(180,130,0) },
  lime:   { dark: v(163,230,53),  light: v(100,150,10) },
  green:  { dark: v(74,222,128),  light: v(22,120,60) },
  cyan:   { dark: v(34,211,238),  light: v(10,120,150) },
  blue:   { dark: v(96,165,250),  light: v(30,80,170) },
  indigo: { dark: v(129,140,248), light: v(55,60,160) },
  purple: { dark: v(192,132,252), light: v(100,50,170) },
  pink:   { dark: v(244,114,182), light: v(170,40,100) },
  rose:   { dark: v(251,113,133), light: v(180,40,55) },
  teal:   { dark: v(45,212,191),  light: v(15,120,105) },
};

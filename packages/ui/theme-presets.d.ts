export interface NeonVariant {
  rgb: string;
  tailwind: string;
}

export interface ThemePresetDef {
  id: string;
  name: string;
  light: Record<string, string>;
  dark: Record<string, string>;
  preferredMode?: 'dark' | 'light';
  neon?: {
    light: { primary: NeonVariant; secondary: NeonVariant; accent: NeonVariant };
    dark: { primary: NeonVariant; secondary: NeonVariant; accent: NeonVariant };
  };
}

export const LOGO_THEME_PRESETS: ThemePresetDef[];
export const THEME_PRESETS: ThemePresetDef[];
export function getThemePreset(id: string): ThemePresetDef;

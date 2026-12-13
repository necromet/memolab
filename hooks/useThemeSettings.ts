import { useState, useEffect, useLayoutEffect, useCallback } from 'react';
import { requestFontFamily } from '../lib/fonts';

export const FONT_SIZE_MAP: Record<string, number> = { xs: 16, sm: 17, base: 18, lg: 20, xl: 22 };

export const FONT_FAMILY_MAP: Record<string, string> = {
  default: "'Plus Jakarta Sans', 'Google Sans', 'Open Sans', 'Fredoka', 'Comfortaa', ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Roboto, Ubuntu, Cantarell, 'Noto Sans', sans-serif",
  'plus-jakarta-sans': "'Plus Jakarta Sans', sans-serif",
  'google-sans': "'Google Sans', sans-serif",
  'open-sans': "'Open Sans', sans-serif",
  fredoka: "'Fredoka', sans-serif",
  comfortaa: "'Comfortaa', sans-serif",
  'space-grotesk': "'Space Grotesk', sans-serif",
  inter: "'Inter', sans-serif",
  'dm-sans': "'DM Sans', sans-serif",
  outfit: "'Outfit', sans-serif",
  manrope: "'Manrope', sans-serif",
  sora: "'Sora', sans-serif",
  poppins: "'Poppins', sans-serif",
  roboto: "'Roboto', sans-serif",
  'ibm-plex-sans': "'IBM Plex Sans', sans-serif",
  'work-sans': "'Work Sans', sans-serif",
  nunito: "'Nunito', sans-serif",
  figtree: "'Figtree', sans-serif",
  lato: "'Lato', sans-serif",
  rubik: "'Rubik', sans-serif",
  epilogue: "'Epilogue', sans-serif",
  'jetbrains-mono': "'JetBrains Mono', monospace",
  'ibm-plex-mono': "'IBM Plex Mono', monospace",
  'fira-code': "'Fira Code', monospace",
  'source-code-pro': "'Source Code Pro', monospace",
  'space-mono': "'Space Mono', monospace",
  'roboto-mono': "'Roboto Mono', monospace",
  inconsolata: "'Inconsolata', monospace",
  'playfair-display': "'Playfair Display', serif",
  lora: "'Lora', serif",
  merriweather: "'Merriweather', serif",
  'source-serif-4': "'Source Serif 4', serif",
  'libre-baskerville': "'Libre Baskerville', serif",
  'eb-garamond': "'EB Garamond', serif",
  fraunces: "'Fraunces', serif",
};

export interface DaisyThemeOption {
  id: string;
  name: string;
  scheme: 'light' | 'dark';
  group: 'recommended' | 'builtin';
}

export const DAISY_THEMES: DaisyThemeOption[] = [
  { id: 'memolab-dark', name: 'Memolab Dark', scheme: 'dark', group: 'recommended' },
  { id: 'memolab-light', name: 'Memolab Light', scheme: 'light', group: 'recommended' },
  { id: 'memolab-terminal', name: 'Memolab Terminal', scheme: 'dark', group: 'recommended' },
  { id: 'dark', name: 'Dark', scheme: 'dark', group: 'recommended' },
  { id: 'light', name: 'Light', scheme: 'light', group: 'recommended' },
  { id: 'nord', name: 'Nord', scheme: 'light', group: 'builtin' },
  { id: 'dracula', name: 'Dracula', scheme: 'dark', group: 'builtin' },
  { id: 'night', name: 'Night', scheme: 'dark', group: 'builtin' },
  { id: 'dim', name: 'Dim', scheme: 'dark', group: 'builtin' },
  { id: 'sunset', name: 'Sunset', scheme: 'dark', group: 'builtin' },
  { id: 'abyss', name: 'Abyss', scheme: 'dark', group: 'builtin' },
  { id: 'silk', name: 'Silk', scheme: 'light', group: 'builtin' },
  { id: 'caramellatte', name: 'Caramellatte', scheme: 'light', group: 'builtin' },
  { id: 'corporate', name: 'Corporate', scheme: 'light', group: 'builtin' },
  { id: 'business', name: 'Business', scheme: 'dark', group: 'builtin' },
  { id: 'emerald', name: 'Emerald', scheme: 'light', group: 'builtin' },
  { id: 'forest', name: 'Forest', scheme: 'dark', group: 'builtin' },
  { id: 'cupcake', name: 'Cupcake', scheme: 'light', group: 'builtin' },
  { id: 'bumblebee', name: 'Bumblebee', scheme: 'light', group: 'builtin' },
  { id: 'synthwave', name: 'Synthwave', scheme: 'dark', group: 'builtin' },
  { id: 'retro', name: 'Retro', scheme: 'light', group: 'builtin' },
  { id: 'cyberpunk', name: 'Cyberpunk', scheme: 'light', group: 'builtin' },
  { id: 'valentine', name: 'Valentine', scheme: 'light', group: 'builtin' },
  { id: 'halloween', name: 'Halloween', scheme: 'dark', group: 'builtin' },
  { id: 'garden', name: 'Garden', scheme: 'light', group: 'builtin' },
  { id: 'aqua', name: 'Aqua', scheme: 'dark', group: 'builtin' },
  { id: 'lofi', name: 'Lofi', scheme: 'light', group: 'builtin' },
  { id: 'pastel', name: 'Pastel', scheme: 'light', group: 'builtin' },
  { id: 'fantasy', name: 'Fantasy', scheme: 'light', group: 'builtin' },
  { id: 'wireframe', name: 'Wireframe', scheme: 'light', group: 'builtin' },
  { id: 'black', name: 'Black', scheme: 'dark', group: 'builtin' },
  { id: 'luxury', name: 'Luxury', scheme: 'dark', group: 'builtin' },
  { id: 'cmyk', name: 'CMYK', scheme: 'light', group: 'builtin' },
  { id: 'autumn', name: 'Autumn', scheme: 'light', group: 'builtin' },
  { id: 'acid', name: 'Acid', scheme: 'light', group: 'builtin' },
  { id: 'lemonade', name: 'Lemonade', scheme: 'light', group: 'builtin' },
  { id: 'coffee', name: 'Coffee', scheme: 'dark', group: 'builtin' },
  { id: 'winter', name: 'Winter', scheme: 'light', group: 'builtin' },
];

const DAISY_THEME_MAP = new Map(DAISY_THEMES.map((item) => [item.id, item]));

export type DesignSystem = 'memolab' | 'terminal';

export function useThemeSettings() {
  const [daisyTheme, setDaisyThemeState] = useState<string>(() => {
    const stored = localStorage.getItem('memolab_daisyTheme');
    if (stored && DAISY_THEME_MAP.has(stored)) return stored;
    return localStorage.getItem('memolab_theme') === 'light' ? 'memolab-light' : 'memolab-dark';
  });
  const [designSystem, setDesignSystemState] = useState<DesignSystem>(() => {
    const stored = localStorage.getItem('memolab_designSystem');
    return stored === 'terminal' ? 'terminal' : 'memolab';
  });
  const [fontSize, setFontSize] = useState<string>(() => {
    return localStorage.getItem('memolab_fontSize') || 'base';
  });
  const [fontFamily, setFontFamily] = useState<string>(() => {
    return localStorage.getItem('memolab_fontFamily') || 'default';
  });
  const [maxOutputTokens, setMaxOutputTokens] = useState<number | undefined>(() => {
    const stored = localStorage.getItem('memolab_maxOutputTokens');
    if (stored) {
      const val = parseInt(stored, 10);
      return isNaN(val) || val <= 0 ? undefined : val;
    }
    return undefined;
  });

  const activeMeta = DAISY_THEME_MAP.get(daisyTheme) ?? DAISY_THEMES[0];
  const theme: 'dark' | 'light' = activeMeta.scheme;

  const setDaisyTheme = useCallback((nextId: string) => {
    const resolved = DAISY_THEME_MAP.has(nextId) ? nextId : 'dark';
    setDaisyThemeState(resolved);
    if (resolved === 'memolab-terminal') {
      setDesignSystemState('terminal');
    } else if (designSystem === 'terminal') {
      setDesignSystemState('memolab');
    }
  }, [designSystem]);

  const setTheme = useCallback((mode: 'dark' | 'light') => {
    setDaisyThemeState((current) => {
      if (current === 'dark' || current === 'light') {
        return mode === 'dark' ? 'dark' : 'light';
      }
      return mode === 'dark' ? 'memolab-dark' : 'memolab-light';
    });
  }, []);

  const setDesignSystem = useCallback((next: DesignSystem) => {
    setDesignSystemState(next);
    if (next === 'terminal') {
      setDaisyThemeState('memolab-terminal');
    } else {
      setDaisyThemeState((current) => (current === 'memolab-terminal' ? 'memolab-dark' : current));
    }
  }, []);

  useLayoutEffect(() => {
    const root = document.documentElement;
    root.setAttribute('data-theme', daisyTheme);
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    localStorage.setItem('memolab_daisyTheme', daisyTheme);
    localStorage.setItem('memolab_theme', theme);
  }, [daisyTheme, theme]);

  useLayoutEffect(() => {
    document.documentElement.dataset.designSystem = designSystem;
    localStorage.setItem('memolab_designSystem', designSystem);
  }, [designSystem]);

  useEffect(() => {
    document.documentElement.style.setProperty('--app-font-size', `${FONT_SIZE_MAP[fontSize] || FONT_SIZE_MAP.base}px`);
    localStorage.setItem('memolab_fontSize', fontSize);
  }, [fontSize]);

  useEffect(() => {
    const stack = FONT_FAMILY_MAP[fontFamily] || FONT_FAMILY_MAP.default;
    requestFontFamily(stack);
    const root = document.documentElement;
    root.style.setProperty('--app-font-family', stack);
    root.style.setProperty('--font-sans', stack);
    root.style.setProperty('--default-font-family', stack);
    localStorage.setItem('memolab_fontFamily', fontFamily);

    const primary = stack.split(',')[0].replace(/['"]/g, '').trim();
    if (primary && 'fonts' in document) {
      void document.fonts.load(`400 16px "${primary}"`).catch(() => undefined);
      void document.fonts.load(`600 16px "${primary}"`).catch(() => undefined);
    }
  }, [fontFamily, designSystem, daisyTheme]);

  useEffect(() => {
    if (maxOutputTokens) {
      localStorage.setItem('memolab_maxOutputTokens', maxOutputTokens.toString());
    } else {
      localStorage.removeItem('memolab_maxOutputTokens');
    }
  }, [maxOutputTokens]);

  return {
    theme,
    setTheme,
    daisyTheme,
    setDaisyTheme,
    designSystem,
    setDesignSystem,
    fontSize,
    setFontSize,
    fontFamily,
    setFontFamily,
    maxOutputTokens,
    setMaxOutputTokens,
  };
}

const v = (r, g, b) => ({ rgb: `${r}, ${g}, ${b}`, tailwind: `rgb(${r}, ${g}, ${b})` });

// Each palette uses the background, foreground and accent from its Artboard 2.
const palettes = {
  dark: ['Dark', 'dark', '#0d0d0d', '#ffffff', '#3e3aff', 'light'],
  light: ['Light', 'light', '#ffffff', '#000000', '#3e3aff', 'dark'],
  'brand-blue': ['Brand Blue', 'dark', '#3e3aff', '#ffffff', '#ffffff', 'light-f5f6ff'],
  'dark-06060e': ['Midnight', 'dark', '#06060e', '#ffffff', '#3e3aff', 'light-f5f6ff'],
  'light-f5f6ff': ['Soft Light', 'light', '#f5f6ff', '#06060e', '#3e3aff', 'dark-06060e'],
  'monochrome-black': ['Monochrome Black', 'light', '#ffffff', '#000000', '#000000', 'monochrome-white'],
  'monochrome-white': ['Monochrome White', 'dark', '#000000', '#ffffff', '#ffffff', 'monochrome-black'],
  'catppuccin-latte': ['Catppuccin Latte', 'light', '#eff1f5', '#4c4f69', '#1e66f5', 'catppuccin-mocha'],
  'catppuccin-mocha': ['Catppuccin Mocha', 'dark', '#1e1e2e', '#cdd6f4', '#89b4fa', 'catppuccin-latte'],
  'solarized-light': ['Solarized Light', 'light', '#fdf6e3', '#073642', '#268bd2', 'solarized-dark'],
  'solarized-dark': ['Solarized Dark', 'dark', '#002b36', '#fdf6e3', '#268bd2', 'solarized-light'],
  'ayu-dark': ['Ayu Dark', 'dark', '#0b0e14', '#bfbdb6', '#e6b450'],
  dracula: ['Dracula', 'dark', '#282a36', '#f8f8f2', '#bd93f9'],
  'github-dark': ['GitHub Dark', 'dark', '#0d1117', '#f0f6fc', '#58a6ff'],
  'gruvbox-dark': ['Gruvbox Dark', 'dark', '#282828', '#ebdbb2', '#fe8019'],
  kanagawa: ['Kanagawa', 'dark', '#1f1f28', '#dcd7ba', '#7e9cd8'],
  'monokai-pro': ['Monokai Pro', 'dark', '#2d2a2e', '#fcfcfa', '#ffd866'],
  nord: ['Nord', 'dark', '#2e3440', '#eceff4', '#88c0d0'],
  'one-dark-pro': ['One Dark Pro', 'dark', '#282c34', '#abb2bf', '#61afef'],
  'rose-pine': ['Rosé Pine', 'dark', '#191724', '#e0def4', '#c4a7e7'],
  'tokyo-night': ['Tokyo Night', 'dark', '#1a1b26', '#c0caf5', '#7aa2f7'],
};

const black = [0, 0, 0];
const white = [255, 255, 255];
const rgb = (hexValue) => [1, 3, 5].map((index) => parseInt(hexValue.slice(index, index + 2), 16));
const hex = (color) => '#' + color.map((channel) => channel.toString(16).padStart(2, '0')).join('');
const mix = (start, end, weight) =>
  start.map((channel, index) => Math.round(channel * (1 - weight) + end[index] * weight));
const neon = (color) => ({ rgb: color.join(', '), tailwind: 'rgb(' + color.join(', ') + ')' });

function luminance(color) {
  const [r, g, b] = color
    .map((channel) => channel / 255)
    .map((channel) => (channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(first, second) {
  const a = luminance(first) + 0.05;
  const b = luminance(second) + 0.05;
  return Math.max(a, b) / Math.min(a, b);
}

function readable(color, foreground, ...surfaces) {
  for (let step = 0; step < 20; step++) {
    const candidate = mix(color, foreground, step / 20);
    if (surfaces.every((surface) => contrast(candidate, surface) >= 4.5)) return candidate;
  }
  return foreground;
}

function hsl(color) {
  const [r, g, b] = color.map((channel) => channel / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;
  const lightness = (max + min) / 2;
  if (delta === 0) return '0 0% ' + lightness * 100 + '%';
  const hue = max === r ? (g - b) / delta : max === g ? (b - r) / delta + 2 : (r - g) / delta + 4;
  const saturation = delta / (1 - Math.abs(2 * lightness - 1));
  return [(hue * 60 + 360) % 360, saturation * 100 + '%', lightness * 100 + '%'].join(' ');
}

function themeVariant([, mode, base, ink, highlight]) {
  const [background, foreground, accent] = [base, ink, highlight].map(rgb);
  const surface = mix(background, foreground, 0.06);
  const text = (weight) => readable(mix(foreground, background, weight), foreground, background, surface);
  const primary = readable(accent, foreground, background, surface);
  const primaryText = contrast(primary, black) >= contrast(primary, white) ? black : white;
  const border = (opacity) => 'rgba(' + foreground.join(', ') + ', ' + opacity + ')';
  const accentSurface = mix(surface, primary, 0.12);
  return {
    colors: {
      '--bg-0': hex(mix(background, mode === 'dark' ? black : white, 0.26)),
      '--bg-100': base,
      '--bg-100-rgb': background.join(', '),
      '--bg-200': hex(surface),
      '--bg-300': hex(mix(background, foreground, 0.11)),
      '--bg-400': hex(mix(background, foreground, 0.18)),
      '--text-100': ink,
      '--text-200': hex(text(0.1)),
      '--text-300': hex(text(0.2)),
      '--text-400': hex(text(0.28)),
      '--text-500': hex(text(0.35)),
      '--border-100': border(0.05),
      '--border-200': border(0.08),
      '--border-300': border(0.15),
      '--border-400': border(0.26),
      '--surface-hover': border(0.08),
      '--background': hsl(background),
      '--foreground': hsl(foreground),
      '--card': hsl(surface),
      '--card-foreground': hsl(foreground),
      '--popover': hsl(surface),
      '--popover-foreground': hsl(foreground),
      '--primary': hsl(primary),
      '--primary-foreground': hsl(primaryText),
      '--secondary': hsl(surface),
      '--secondary-foreground': hsl(foreground),
      '--muted': hsl(surface),
      '--muted-foreground': hsl(text(0.28)),
      '--accent': hsl(accentSurface),
      '--accent-foreground': hsl(readable(primary, foreground, accentSurface)),
      '--border': hsl(mix(background, foreground, 0.15)),
      '--input': hsl(mix(background, foreground, 0.26)),
      '--ring': hsl(primary),
    },
    neon: { primary: neon(primary), secondary: neon(text(0.1)), accent: neon(primary) },
  };
}

const variants = Object.fromEntries(Object.entries(palettes).map(([id, palette]) => [id, themeVariant(palette)]));

export const LOGO_THEME_PRESETS = Object.entries(palettes).map(([id, [name, mode, , , , opposite]]) => {
  const light = variants[mode === 'light' ? id : opposite ?? 'light'];
  const dark = variants[mode === 'dark' ? id : opposite ?? 'dark'];
  return {
    id,
    name,
    preferredMode: mode,
    light: light.colors,
    dark: dark.colors,
    neon: { light: light.neon, dark: dark.neon },
  };
});

export const THEME_PRESETS = [
  {
    id: 'yellow-ink',
    name: 'Yellow Ink',
    light: {
      '--bg-0': '#f5f5f3', '--bg-100': '#ffffff', '--bg-100-rgb': '255, 255, 255',
      '--bg-200': '#f3f3f1', '--bg-300': '#e9e9e6', '--bg-400': '#d9d9d5',
      '--text-100': '#191919', '--text-200': '#353535', '--text-300': '#565656',
      '--text-400': '#656565', '--text-500': '#6c6c6c',
      '--border-100': 'rgba(0,0,0,.04)', '--border-200': 'rgba(0,0,0,.07)',
      '--border-300': 'rgba(0,0,0,.10)', '--border-400': 'rgba(0,0,0,.18)',
      '--surface-hover': 'rgba(0,0,0,0.04)',
      '--background': '0 0% 100%', '--foreground': '0 0% 10%',
      '--card': '60 8% 95%', '--card-foreground': '0 0% 10%',
      '--popover': '0 0% 100%', '--popover-foreground': '0 0% 10%',
      '--primary': '45 79% 54%', '--primary-foreground': '0 0% 9%',
      '--secondary': '60 8% 95%', '--secondary-foreground': '0 0% 10%',
      '--muted': '60 8% 95%', '--muted-foreground': '0 0% 42%',
      '--accent': '45 80% 90%', '--accent-foreground': '44 100% 23%',
      '--border': '60 5% 90%', '--input': '60 5% 85%', '--ring': '43 100% 26%',
      '--sidebar-action-bg': '#e6b72c', '--sidebar-action-fg': '#191919',
      '--sidebar-selected-bg': '#fbf1ce', '--sidebar-selected-border': '#e6b72c',
    },
    dark: {
      '--bg-0': '#0e0e0e', '--bg-100': '#151515', '--bg-100-rgb': '21, 21, 21',
      '--bg-200': '#202020', '--bg-300': '#2a2a2a', '--bg-400': '#3a3a3a',
      '--text-100': '#f5f5f3', '--text-200': '#dededb', '--text-300': '#b7b7b2',
      '--text-400': '#999995', '--text-500': '#8e8e89',
      '--border-100': 'rgba(255,255,255,.05)', '--border-200': 'rgba(255,255,255,.08)',
      '--border-300': 'rgba(255,255,255,.11)', '--border-400': 'rgba(255,255,255,.20)',
      '--surface-hover': 'rgba(255,255,255,0.05)',
      '--background': '0 0% 8%', '--foreground': '60 9% 96%',
      '--card': '0 0% 13%', '--card-foreground': '60 9% 96%',
      '--popover': '0 0% 8%', '--popover-foreground': '60 9% 96%',
      '--primary': '45 79% 54%', '--primary-foreground': '0 0% 9%',
      '--secondary': '0 0% 16%', '--secondary-foreground': '60 9% 96%',
      '--muted': '0 0% 16%', '--muted-foreground': '60 2% 60%',
      '--accent': '43 24% 16%', '--accent-foreground': '45 79% 54%',
      '--border': '0 0% 17%', '--input': '0 0% 20%', '--ring': '45 79% 54%',
      '--sidebar-action-bg': '#e6b72c', '--sidebar-action-fg': '#191919',
      '--sidebar-selected-bg': '#302a1a', '--sidebar-selected-border': '#e6b72c',
    },
    neon: {
      light: { primary: v(133, 98, 0), secondary: v(110, 83, 8), accent: v(133, 98, 0) },
      dark: { primary: v(230, 183, 44), secondary: v(242, 211, 119), accent: v(230, 183, 44) },
    },
  },
  {
    id: 'terminal-macchiato',
    name: 'Terminal Macchiato',
    light: {
      '--bg-0': '#e8e4d7',
      '--bg-100': '#f4f0e5',
      '--bg-100-rgb': '244, 240, 229',
      '--bg-200': '#e8e4d7',
      '--bg-300': '#dcd7c9',
      '--bg-400': '#cac3b2',
      '--text-100': '#242733',
      '--text-200': '#363a4f',
      '--text-300': '#4a506b',
      '--text-400': '#555b75',
      '--text-500': '#5d6277',
      '--border-100': 'rgba(47,53,74,.04)',
      '--border-200': 'rgba(47,53,74,.07)',
      '--border-300': 'rgba(168,163,148,.20)',
      '--border-400': 'rgba(98,106,134,.36)',
      '--surface-hover': 'rgba(25,121,119,0.08)',
      '--background': '44 41% 93%',
      '--foreground': '230 17% 17%',
      '--card': '44 27% 88%',
      '--card-foreground': '230 17% 17%',
      '--popover': '44 41% 93%',
      '--popover-foreground': '230 17% 17%',
      '--secondary': '44 27% 88%',
      '--secondary-foreground': '230 17% 17%',
      '--muted': '44 27% 88%',
      '--muted-foreground': '230 14% 43%',
      '--accent': '43 18% 80%',
      '--accent-foreground': '179 66% 25%',
      '--border': '42 10% 85%',
      '--input': '42 10% 63%',
    },
    dark: {
      '--bg-0': '#0d0f14',
      '--bg-100': '#14161b',
      '--bg-100-rgb': '20, 22, 27',
      '--bg-200': '#1b1e27',
      '--bg-300': '#202431',
      '--bg-400': '#363a4f',
      '--text-100': '#cad3f5',
      '--text-200': '#b8c0e0',
      '--text-300': '#a5adcb',
      '--text-400': '#939ab7',
      '--text-500': '#7d88ab',
      '--border-100': 'rgba(74,85,120,.04)',
      '--border-200': 'rgba(74,85,120,.07)',
      '--border-300': 'rgba(47,53,74,.20)',
      '--border-400': 'rgba(74,85,120,.36)',
      '--surface-hover': 'rgba(139,213,202,0.08)',
      '--background': '225 15% 9%',
      '--foreground': '227 68% 88%',
      '--card': '225 20% 16%',
      '--card-foreground': '227 68% 88%',
      '--popover': '225 18% 13%',
      '--popover-foreground': '227 68% 88%',
      '--secondary': '225 20% 16%',
      '--secondary-foreground': '227 68% 88%',
      '--muted': '225 20% 16%',
      '--muted-foreground': '229 23% 58%',
      '--accent': '226 20% 23%',
      '--accent-foreground': '171 45% 69%',
      '--border': '226 22% 18%',
      '--input': '226 22% 24%',
    },
    neon: {
      light: { primary: v(25, 121, 119), secondary: v(168, 58, 132), accent: v(52, 92, 165) },
      dark: { primary: v(139, 213, 202), secondary: v(245, 189, 230), accent: v(138, 173, 244) },
    },
  },
  {
    id: 'default',
    name: 'Default',
    light: {
      '--bg-0': '#ffffff',
      '--bg-100': '#fcfcfc',
      '--bg-100-rgb': '252, 252, 252',
      '--bg-200': '#f3f3f3',
      '--bg-300': '#eaeaea',
      '--bg-400': '#dcdcdc',
      '--text-100': '#2b2b2b',
      '--text-200': '#4a4a4a',
      '--text-300': '#6b6b6b',
      '--text-400': '#656565',
      '--text-500': '#6c6c6c',
      '--border-100': 'rgba(0,0,0,.04)',
      '--border-200': 'rgba(0,0,0,.07)',
      '--border-300': 'rgba(0,0,0,.10)',
      '--border-400': 'rgba(0,0,0,.18)',
      '--surface-hover': 'rgba(0,0,0,0.05)',
    },
    dark: {
      '--bg-0': '#111111',
      '--bg-100': '#1a1a1a',
      '--bg-100-rgb': '26, 26, 26',
      '--bg-200': '#242424',
      '--bg-300': '#2e2e2e',
      '--bg-400': '#3a3a3a',
      '--text-100': '#ececec',
      '--text-200': '#d0d0d0',
      '--text-300': '#ababab',
      '--text-400': '#969696',
      '--text-500': '#8e8e8e',
      '--border-100': 'rgba(255,255,255,.05)',
      '--border-200': 'rgba(255,255,255,.08)',
      '--border-300': 'rgba(255,255,255,.11)',
      '--border-400': 'rgba(255,255,255,.20)',
      '--surface-hover': 'rgba(255,255,255,0.06)',
    },
  },
  {
    id: 'mint-garden',
    name: 'Mint Garden',
    light: {
      '--bg-0': '#ffffff',
      '--bg-100': '#fafcf9',
      '--bg-100-rgb': '250, 252, 249',
      '--bg-200': '#f1f5ee',
      '--bg-300': '#e7ede3',
      '--bg-400': '#d5ddd0',
      '--text-100': '#243022',
      '--text-200': '#445042',
      '--text-300': '#667064',
      '--text-400': '#5e685c',
      '--text-500': '#676f65',
      '--border-100': 'rgba(30,50,28,.04)',
      '--border-200': 'rgba(30,50,28,.07)',
      '--border-300': 'rgba(30,50,28,.10)',
      '--border-400': 'rgba(30,50,28,.18)',
      '--surface-hover': 'rgba(30,50,28,0.05)',
    },
    dark: {
      '--bg-0': '#101410',
      '--bg-100': '#181c18',
      '--bg-100-rgb': '24, 28, 24',
      '--bg-200': '#222822',
      '--bg-300': '#2c322c',
      '--bg-400': '#383e38',
      '--text-100': '#eceee9',
      '--text-200': '#d0d4cc',
      '--text-300': '#a8ada5',
      '--text-400': '#949a92',
      '--text-500': '#8d928b',
      '--border-100': 'rgba(220,240,220,.05)',
      '--border-200': 'rgba(220,240,220,.08)',
      '--border-300': 'rgba(220,240,220,.11)',
      '--border-400': 'rgba(220,240,220,.20)',
      '--surface-hover': 'rgba(220,240,220,0.06)',
    },
    neon: {
      light: { primary: v(79, 70, 229), secondary: v(20, 184, 166), accent: v(245, 158, 11) },
      dark: { primary: v(129, 140, 248), secondary: v(45, 212, 191), accent: v(252, 211, 77) },
    },
  },
  ...LOGO_THEME_PRESETS,
];

export function getThemePreset(id) {
  return THEME_PRESETS.find((preset) => preset.id === id) ?? THEME_PRESETS[0];
}

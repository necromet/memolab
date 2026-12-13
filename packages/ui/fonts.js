import { isPortfolioReadingFont } from '@memolab/config';

const portfolioFontStacks = {
  sans: 'ui-sans-serif, system-ui, sans-serif',
  serif: 'ui-serif, Georgia, serif',
  inter: '"Inter", ui-sans-serif, system-ui, sans-serif',
  lora: '"Lora", ui-serif, Georgia, serif',
};

export function portfolioReadingFontStack(value) {
  return isPortfolioReadingFont(value) ? portfolioFontStacks[value] : undefined;
}

// Optional faces are requested only when selected or previewed.
const FONT_STYLESHEETS = {
  'JetBrains Mono': 'JetBrains+Mono:wght@400;500;600;700',
  'Fredoka': 'Fredoka:wght@300;400;500;600;700',
  'Comfortaa': 'Comfortaa:wght@300;400;500;600;700',
  'Google Sans': 'Google+Sans:ital,opsz,wght@0,17..18,400..700;1,17..18,400..700',
  'Open Sans': 'Open+Sans:ital,wght@0,300..800;1,300..800',
  'Plus Jakarta Sans': 'Plus+Jakarta+Sans:ital,wght@0,200..800;1,200..800',
  'Space Grotesk': 'Space+Grotesk:wght@300..700',
  'Inter': 'Inter:ital,wght@0,300..700;1,300..700',
  'DM Sans': 'DM+Sans:ital,wght@0,300..700;1,300..700',
  'Outfit': 'Outfit:wght@300..700',
  'Manrope': 'Manrope:wght@300..700',
  'Sora': 'Sora:wght@300..700',
  'Poppins': 'Poppins:wght@300;400;500;600;700',
  'Roboto': 'Roboto:wght@300..700',
  'IBM Plex Sans': 'IBM+Plex+Sans:wght@300;400;500;600;700',
  'Work Sans': 'Work+Sans:wght@300..700',
  'Nunito': 'Nunito:wght@300..700',
  'Figtree': 'Figtree:wght@300..700',
  'Lato': 'Lato:wght@300;400;700',
  'Rubik': 'Rubik:wght@300..700',
  'Epilogue': 'Epilogue:wght@300..700',
  'IBM Plex Mono': 'IBM+Plex+Mono:wght@400;500;600;700',
  'Fira Code': 'Fira+Code:wght@400..700',
  'Source Code Pro': 'Source+Code+Pro:wght@300..700',
  'Space Mono': 'Space+Mono:wght@400;700',
  'Roboto Mono': 'Roboto+Mono:wght@300..700',
  'Inconsolata': 'Inconsolata:wght@300..700',
  'Playfair Display': 'Playfair+Display:wght@400..700',
  'Lora': 'Lora:ital,wght@0,400..700;1,400..700',
  'Merriweather': 'Merriweather:wght@300;400;700',
  'Source Serif 4': 'Source+Serif+4:wght@300..700',
  'Libre Baskerville': 'Libre+Baskerville:wght@400;700',
  'EB Garamond': 'EB+Garamond:wght@400..700',
  'Fraunces': 'Fraunces:wght@300..700',
};

export function requestFontFamily(stack) {
  if (typeof document === 'undefined') return;
  const family = stack.split(',')[0].trim().replace(/^['"]|['"]$/g, '');
  const spec = FONT_STYLESHEETS[family];
  if (!spec) return;
  const links = Array.from(document.querySelectorAll('link[rel="stylesheet"]'));
  if (links.some(link => link.dataset.appFontFamily === family || link.href.includes(`family=${spec}`))) return;
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.dataset.appFontFamily = family;
  link.href = `https://fonts.googleapis.com/css2?family=${spec}&display=swap`;
  document.head.appendChild(link);
}

// Resolve saved document faces as well as newly selected editor fonts.
export function requestDocumentFonts(value) {
  if (!value || typeof value !== 'object') return;
  if (Array.isArray(value)) { value.forEach(requestDocumentFonts); return; }
  if (typeof value.attrs?.fontFamily === 'string') requestFontFamily(value.attrs.fontFamily);
  if (value.marks) requestDocumentFonts(value.marks);
  if (value.content) requestDocumentFonts(value.content);
}

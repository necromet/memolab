import { clsx, type ClassValue } from 'clsx';
import { extendTailwindMerge } from 'tailwind-merge';

type DaisyClassGroupId =
  | 'btn-size'
  | 'btn-color'
  | 'btn-style'
  | 'input-size'
  | 'select-size'
  | 'textarea-size'
  | 'badge-size'
  | 'badge-color'
  | 'badge-style'
  | 'alert-color'
  | 'alert-style';

const merge = extendTailwindMerge<DaisyClassGroupId>({
  extend: {
    classGroups: {
      'font-size': [{ text: ['ui-meta', 'ui-label'] }],
      'btn-size': [{ btn: ['xs', 'sm', 'md', 'lg', 'xl'] }],
      'btn-color': [{ btn: ['neutral', 'primary', 'secondary', 'accent', 'info', 'success', 'warning', 'error'] }],
      'btn-style': [{ btn: ['outline', 'dash', 'soft', 'ghost', 'link'] }],
      'input-size': [{ input: ['xs', 'sm', 'md', 'lg', 'xl'] }],
      'select-size': [{ select: ['xs', 'sm', 'md', 'lg', 'xl'] }],
      'textarea-size': [{ textarea: ['xs', 'sm', 'md', 'lg', 'xl'] }],
      'badge-size': [{ badge: ['xs', 'sm', 'md', 'lg', 'xl'] }],
      'badge-color': [{ badge: ['neutral', 'primary', 'secondary', 'accent', 'info', 'success', 'warning', 'error'] }],
      'badge-style': [{ badge: ['outline', 'dash', 'soft', 'ghost'] }],
      'alert-color': [{ alert: ['info', 'success', 'warning', 'error'] }],
      'alert-style': [{ alert: ['outline', 'dash', 'soft'] }],
    },
  },
});

export function cn(...inputs: ClassValue[]) {
  return merge(clsx(inputs));
}

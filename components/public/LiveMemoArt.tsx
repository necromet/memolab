import React, { useId } from 'react';
import artwork from '../../src/assets/live-memo.svg?raw';
import styles from './PublicSite.module.css';

export function LiveMemoArt() {
  const id = useId();
  // Inline only the bundled SVG so it inherits the theme. Scope its paint and symbol references per instance.
  return (
    <div
      aria-hidden="true"
      className={styles.artwork}
      dangerouslySetInnerHTML={{ __html: artwork.replaceAll('memo-art-', `memo-art-${id}-`) }}
    />
  );
}

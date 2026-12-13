import React, { useEffect, useRef } from 'react';
import './artifacts.css';

export default function ArtifactDialog({ title, actions, onClose, children }) {
  const dialog = useRef(null);
  useEffect(() => {
    if (!dialog.current.open) dialog.current.showModal();
  }, []);

  return <dialog ref={dialog} className="artifact-dialog" aria-label={title} onClose={onClose}>
    <header className="artifact-header">
      <strong>{title}</strong>
      <div className="artifact-toolbar">
        {actions}
        <button type="button" onClick={() => dialog.current.close()}>Close</button>
      </div>
    </header>
    {children}
  </dialog>;
}

'use client';
import { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import styles from './Supercharts.module.css';

export interface DialogAction { kind: 'create' | 'rename' | 'delete' | 'preview'; id?: string; name?: string }
export default function LayoutDialog({ action, onClose, onSubmit }: {
  action: DialogAction; onClose: () => void; onSubmit: (name: string) => boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [name, setName] = useState(action.name || 'Untitled layout');
  const [error, setError] = useState('');
  useEffect(() => { dialog.current?.showModal(); }, []);
  const title = action.kind === 'create' ? 'Create new layout' : action.kind === 'rename' ? 'Rename layout' : action.kind === 'delete' ? 'Delete layout?' : action.name;
  return <dialog ref={dialog} className={styles.dialog} onCancel={onClose} onClick={e => { if (e.target === e.currentTarget) { const r = e.currentTarget.getBoundingClientRect(); if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) onClose(); } }} aria-labelledby="supercharts-dialog-title">
    <div className={styles.dialogHeading}><h2 id="supercharts-dialog-title">{title}</h2><button aria-label="Close dialog" onClick={onClose}><X size={20} /></button></div>
    {action.kind === 'preview' ? <><p>This tool is part of the Supercharts UI preview. Its data workspace will be added in a later stage.</p><button className={styles.primary} onClick={onClose}>Got it</button></> : <form onSubmit={e => { e.preventDefault(); if (action.kind !== 'delete' && !name.trim()) { setError('Enter a layout name.'); return; } if (!onSubmit(name.trim())) setError('Could not save. Browser storage may be full or unavailable.'); }}>
      {action.kind === 'delete' ? <p>Delete “{action.name}” and its saved chart from this browser? This cannot be undone.</p> : <><label htmlFor="layout-name">Layout name</label><input id="layout-name" autoFocus value={name} onChange={e => setName(e.target.value)} required maxLength={80} /><p>{action.kind === 'create' ? 'Your layout is saved on this device. Open it to start charting.' : 'Choose a name that is easy to find later.'}</p></>}
      {error && <p role="alert">{error}</p>}
      <div className={styles.dialogActions}><button type="button" onClick={onClose}>Cancel</button><button className={action.kind === 'delete' ? styles.danger : styles.primary} type="submit">{action.kind === 'create' ? 'Create layout' : action.kind === 'delete' ? 'Delete layout' : 'Save name'}</button></div>
    </form>}
  </dialog>;
}

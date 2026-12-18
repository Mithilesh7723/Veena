import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AudioLines, Check, ChevronDown, Languages, Quote, X } from 'lucide-react';
import { registerBackHandler } from '@/services/backHandler';
import { hapticSelection } from '@/services/haptics';
import { displayOptions, readingLabel, type DisplayScript } from '@/services/lyricDisplay';
import './lyricsPicker.css';

const marks = {
  Auto: <AudioLines size={19} />,
  Devanagari: 'अ',
  Romanized: 'Aa',
  Gurmukhi: 'ਅ',
  Original: <Quote size={17} />,
};

interface Props {
  value: DisplayScript;
  songOnly: boolean;
  onChange: (view: DisplayScript) => void;
}

export default function LyricsPicker({ value, songOnly, onChange }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open || !dialog.current) return;
    const sheet = dialog.current;
    sheet.showModal();
    sheet.querySelector<HTMLButtonElement>('[aria-pressed=true]')?.focus();
    const unregister = registerBackHandler(() => {
      sheet.close();
      return true;
    }, 310);
    return () => {
      unregister();
      sheet.close();
    };
  }, [open]);

  return <>
    <button type="button" aria-haspopup="dialog" aria-expanded={open}
      className="lyric-language-trigger" onClick={() => { hapticSelection(); setOpen(true); }}>
      <Languages size={15} aria-hidden />
      <span>{songOnly ? 'This song' : 'Read in'}</span>
      <strong>{readingLabel(value)}</strong>
      <ChevronDown size={13} aria-hidden />
    </button>
    {open && createPortal(
      <dialog ref={dialog} className="lyric-language-sheet" aria-labelledby="lyrics-language-title"
        onClose={() => setOpen(false)}
        onPointerDown={e => e.stopPropagation()} onTouchStart={e => e.stopPropagation()}
        onTouchMove={e => e.stopPropagation()} onTouchEnd={e => e.stopPropagation()}
        onClick={e => {
          e.stopPropagation();
          if (e.target === e.currentTarget) dialog.current?.close();
        }}>
        <div>
          <header>
            <h2 id="lyrics-language-title">{songOnly ? 'Language for this song' : 'Lyrics language'}</h2>
            <button type="button" aria-label="Close" onClick={() => dialog.current?.close()}><X size={18} /></button>
          </header>
          {displayOptions.map(view => (
            <button key={view} type="button" aria-pressed={view === value} onClick={() => {
              hapticSelection();
              dialog.current?.close();
              if (view !== value) onChange(view);
            }}>
              <span aria-hidden>{marks[view]}</span>
              {readingLabel(view)}
              {view === value && <Check size={19} aria-hidden />}
            </button>
          ))}
        </div>
      </dialog>, document.body)}
  </>;
}

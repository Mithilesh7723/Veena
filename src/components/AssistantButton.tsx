import { Capacitor } from '@capacitor/core';
import './assistant.css';

export default function AssistantButton({ player = false }: { player?: boolean }) {
  if (Capacitor.getPlatform() !== 'android') return null;
  return (
    <button type="button" aria-label="Veena Assistant" aria-haspopup="dialog"
      className="assistant-launch" data-player={player} onClick={event => {
        const rect = event.currentTarget.getBoundingClientRect();
        window.dispatchEvent(new CustomEvent('veena-assistant', {
          detail: { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 },
        }));
      }}>
      <span aria-hidden="true" className="assistant-jewel" />
    </button>
  );
}

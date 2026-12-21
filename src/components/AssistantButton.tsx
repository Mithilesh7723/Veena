import { useRef } from 'react';
import { Capacitor } from '@capacitor/core';
import './assistant.css';

function openAssistant(button: HTMLButtonElement) {
  const rect = button.getBoundingClientRect();
  window.dispatchEvent(new CustomEvent('veena-assistant', {
    detail: { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 },
  }));
}

export default function AssistantButton({ player = false }: { player?: boolean }) {
  const touch = useRef<{id:number; x:number; y:number} | null>(null);
  const ignoreClickUntil = useRef(0);
  if (Capacitor.getPlatform() !== 'android') return null;
  return (
    <button type="button" aria-label="Veena Assistant" aria-haspopup="dialog"
      className="assistant-launch" data-player={player}
      onPointerDown={event => {
        ignoreClickUntil.current = 0;
        touch.current = event.pointerType === 'touch' && event.isPrimary
          ? {id:event.pointerId, x:event.clientX, y:event.clientY} : null;
      }}
      onPointerMove={event => {
        const start = touch.current;
        if (start && (Math.abs(event.clientX-start.x)>8 || Math.abs(event.clientY-start.y)>8))
          touch.current = null;
      }}
      onPointerCancel={() => { touch.current = null; }}
      onPointerUp={event => {
        if (event.pointerType !== 'touch') return;
        const start = touch.current;
        touch.current = null;
        // Android can omit the compatibility click after dismissing a sheet.
        ignoreClickUntil.current = performance.now()+800;
        if (start?.id === event.pointerId && Math.abs(event.clientX-start.x)<=8 && Math.abs(event.clientY-start.y)<=8)
          openAssistant(event.currentTarget);
      }}
      onClick={event => {
        if (event.detail === 0 || performance.now() >= ignoreClickUntil.current)
          openAssistant(event.currentTarget);
      }}>
      <span aria-hidden="true" className="assistant-jewel" />
    </button>
  );
}

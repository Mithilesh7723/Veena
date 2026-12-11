export const isAndroidTv = typeof navigator !== 'undefined' && navigator.userAgent.includes('VeenaAndroidTV');

const controls = 'button, a[href], input, select, textarea, [role="button"], [tabindex]';
const directions = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']);

function visible(element: HTMLElement) {
  return element.getClientRects().length > 0
    && getComputedStyle(element).visibility === 'visible'
    && !element.closest('[inert], [aria-hidden="true"], .veena-occluded');
}

function navigate(event: KeyboardEvent) {
  if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
  const current = document.activeElement;
  if (!(current instanceof HTMLElement) || current.matches('textarea, [contenteditable="true"], input:not([type="range"])')) return;
  if (!directions.has(event.key)) return;
  if (current.matches('input[type="range"], [role="slider"]') && ['ArrowLeft', 'ArrowRight'].includes(event.key)) {
    event.stopPropagation();
    return;
  }
  event.preventDefault();
  event.stopPropagation();

  const dialogs = [...document.querySelectorAll<HTMLElement>('[role="dialog"]')].filter(visible);
  const scope = dialogs[dialogs.length - 1]
    ?? document.querySelector<HTMLElement>('[data-tv-player]')
    ?? document.body;
  const buttons = [...scope.querySelectorAll<HTMLElement>(controls)]
    .filter((element) => !element.matches(':disabled, [aria-disabled="true"]') && element.tabIndex >= 0 && visible(element));
  if (!buttons.includes(current)) {
    buttons[0]?.focus();
    return;
  }
  const origin = current.getBoundingClientRect();
  const horizontal = event.key === 'ArrowLeft' || event.key === 'ArrowRight';
  const sign = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : -1;
  let next: HTMLElement | undefined;
  let best = Infinity;
  for (const button of buttons) {
    if (button === current) continue;
    const box = button.getBoundingClientRect();
    const dx = (box.left + box.right - origin.left - origin.right) / 2;
    const dy = (box.top + box.bottom - origin.top - origin.bottom) / 2;
    const forward = (horizontal ? dx : dy) * sign;
    if (forward < 1) continue;
    const sideways = Math.abs(horizontal ? dy : dx);
    const score = forward + sideways * 3;
    if (score < best) {
      next = button;
      best = score;
    }
  }
  next?.focus({ preventScroll: true });
  next?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

export function enableTvNavigation() {
  if (!isAndroidTv) return;
  document.documentElement.dataset.veenaTv = 'true';
  window.addEventListener('keydown', navigate, true);
}

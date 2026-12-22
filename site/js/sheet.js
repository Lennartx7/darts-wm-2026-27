// Copyright (c) 2026 Lennartx7. Alle Rechte vorbehalten. Siehe LICENSE.
// Swipe down to close for the player dialog where it is a bottom sheet (below 720 px).

const FLICK = 0.5; // px per ms
const VELOCITY_WINDOW = 100; // ms

export function swipeToClose(dialog) {
  const isSheet = matchMedia('(max-width: 719.98px)');
  let drag = null; // null, or { origin, base, y, samples } while the sheet follows the finger
  let start = null;

  const place = y => { dialog.style.transform = y ? `translateY(${y}px)` : ''; };
  const currentY = () => new DOMMatrix(getComputedStyle(dialog).transform).m42;

  function hold(y) {
    dialog.classList.add('is-dragging');
    place(y);
  }

  dialog.addEventListener('touchstart', event => {
    if (!isSheet.matches || event.touches.length !== 1) return;
    const { clientX: x, clientY: y } = event.touches[0];
    const base = currentY();
    start = { x, y, base };
    // Caught while still moving: stop it under the finger.
    if (base > 0) hold(base);
  }, { passive: true });

  dialog.addEventListener('touchmove', event => {
    if (!start && !drag) return;
    const { clientX: x, clientY: y } = event.touches[0];
    if (!drag) {
      const down = y - start.y;
      const vertical = Math.abs(down) > Math.abs(x - start.x);
      // The first real move decides: a drag of the sheet, or a scroll of its content.
      if (start.base <= 0 && !(vertical && down > 0 && dialog.scrollTop <= 0)) {
        if (down || x !== start.x) start = null;
        return;
      }
      drag = { origin: y, base: start.base, samples: [] };
    }
    if (event.cancelable) event.preventDefault();
    drag.y = Math.max(0, drag.base + y - drag.origin);
    drag.samples = [...drag.samples.filter(s => event.timeStamp - s.t < VELOCITY_WINDOW), { t: event.timeStamp, y: drag.y }];
    hold(drag.y);
  }, { passive: false });

  async function settle(event) {
    const caught = dialog.classList.contains('is-dragging');
    const last = drag;
    start = null;
    drag = null;
    if (!caught) return;
    const y = last ? last.y : currentY();
    const oldest = last?.samples[0];
    const velocity = oldest && event.timeStamp > oldest.t ? (y - oldest.y) / (event.timeStamp - oldest.t) : 0;
    const close = event.type === 'touchend' && (velocity > FLICK || y > dialog.offsetHeight * 0.4);
    dialog.classList.remove('is-dragging');
    place(close ? dialog.offsetHeight : 0);
    if (!close) return;
    try {
      // Reduced motion leaves no transition to wait for.
      await Promise.all(dialog.getAnimations().map(animation => animation.finished));
    } catch {
      return; // caught again on the way out
    }
    if (!drag && !start) dialog.close();
  }
  dialog.addEventListener('touchend', settle);
  dialog.addEventListener('touchcancel', settle);
  dialog.addEventListener('close', () => {
    start = null;
    drag = null;
    dialog.classList.remove('is-dragging');
    place(0);
  });
}

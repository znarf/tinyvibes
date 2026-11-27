const ACTIVATION = 5000; // how long a click lets a page act

// Whether what a frame asks follows a click or a key in it (SWA 6.7): the page has an activation, the frame
// has the focus, and the activation isn't plainly the page's own.
let input = { at: -Infinity };
for (const type of ['pointerdown', 'keydown']) {
  addEventListener(type, (event) => (input = { at: performance.now(), key: event.key }), true);
}
export function mayAct(frame) {
  if (document.activeElement !== frame || navigator.userActivation?.isActive === false) return false;
  return frame.matches(':hover') || input.key === 'Tab' || performance.now() - input.at > ACTIVATION;
}

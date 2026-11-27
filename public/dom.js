/** An element with attributes, and children or text. */
export function element(tag, attributes = {}, ...children) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
  node.append(...children);
  return node;
}

/** Says something to everyone: shown for a while, and read by screen readers. */
export function announce(text) {
  const status = document.getElementById('status');
  clearTimeout(announce.timer);
  status.textContent = text;
  announce.timer = setTimeout(() => (status.textContent = ''), 6000);
}

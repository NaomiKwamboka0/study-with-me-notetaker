// Calls: which apps we help open, and which call links we accept.
// WhatsApp and Instagram have no way for a bot to join a personal call, so the
// person joins on this computer and the app listens to both sides.
export const CALL_APPS = {
  whatsapp: { name: 'WhatsApp', open: 'whatsapp://', webOpen: 'https://web.whatsapp.com/', hosts: ['whatsapp.com', 'wa.me'] },
  instagram: { name: 'Instagram', open: 'https://www.instagram.com/direct/inbox/', hosts: ['instagram.com', 'ig.me'] },
};

// Returns the address to open, or null when a pasted link is not from that app.
export function callTarget(appId, link, web = false) {
  const app = CALL_APPS[appId];
  const text = (link || '').trim();
  if (!text) return (web && app.webOpen) || app.open;
  let url;
  try { url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(text) ? text : `https://${text}`); } catch { return null; }
  const ours = app.hosts.some((h) => url.hostname === h || url.hostname.endsWith(`.${h}`));
  return url.protocol === 'https:' && ours ? url.href : null;
}

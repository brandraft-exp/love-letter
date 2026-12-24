/** Copy text, also on plain http where navigator.clipboard is missing. */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(text); return true; }
  } catch { /* fall through */ }
  const el = document.createElement('textarea');
  el.value = text;
  el.readOnly = true;
  el.style.cssText = 'position:fixed;opacity:0';
  document.body.append(el);
  el.select();
  el.setSelectionRange(0, text.length);
  try { return document.execCommand('copy'); } catch { return false; } finally { el.remove(); }
}

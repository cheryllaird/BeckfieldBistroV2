/**
 * Copies text that may still be on its way, such as a link being made. Safari
 * only allows a copy started by the tap itself, so the clipboard is handed the
 * promise straight away rather than the text once it arrives.
 */
export async function copyText(text: Promise<string>): Promise<void> {
  if (typeof ClipboardItem !== 'undefined' && typeof navigator.clipboard.write === 'function') {
    try {
      const blob = text.then((t) => new Blob([t], { type: 'text/plain' }));
      blob.catch(() => {}); // the caller hears about it from `text`
      await navigator.clipboard.write([new ClipboardItem({ 'text/plain': blob })]);
      return;
    } catch {
      // Not every browser takes a promise here: copy it the plain way.
    }
  }
  await navigator.clipboard.writeText(await text);
}

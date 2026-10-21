// Source status wording shared by the desk server (log line) and the browser (source chip, connection dialog).

/**
 * An SDK alert's own text and code as one phrase: `"text" (rp N)`, `"text"` or `rp N`; '' when there is neither.
 * The text is the provider's, quoted as received (the bridge has already cleaned and bounded it).
 * @param {{ message?: string | null, code?: number | null }} s
 */
export function sourceAlertText(s) {
  const text = s?.message ? '"' + s.message + '"' : '', code = s?.code != null ? 'rp ' + s.code : '';
  return text && code ? text + ' (' + code + ')' : text || code;
}

/** One line for a source status: `state — reason (detail): "text" (rp N)`. */
export function sourceStatusText(s) {
  if (!s) return 'stopped';
  const alert = sourceAlertText(s);
  return (s.state || 'stopped') + (s.reason ? ' — ' + s.reason : '') + (s.detail ? ' (' + s.detail + ')' : '') + (alert ? ': ' + alert : '');
}

/** The DOM footer's book wording: "price book refused (rp N)" while a refused image left the book empty. */
export function bookStateText(state, refused) {
  return state === 'empty' && refused != null ? 'price book refused (rp ' + refused + ')' : 'book ' + state;
}

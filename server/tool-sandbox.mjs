// The sandboxed tool frame (docs/TOOLS.md#sandbox): one fixed page, served by the hub with its own policy. The tool's code is
// not in it: the desk hands the bundle text over a MessageChannel port with the start message, and the loader imports it
// from a blob: URL. The page runs only in <iframe sandbox="allow-scripts"> (opaque origin); its CSP also says sandbox.
import { createHash } from 'node:crypto';
import { sandboxBoot } from '../src/core/tool-sandbox-boot.mjs';

const loader = `(function () {
  var boot = ${sandboxBoot.toString()};
  function first(e) {
    if (e.source !== window.parent || !e.data || e.data.t !== 'td-init' || !e.ports || !e.ports[0]) return;
    window.removeEventListener('message', first);
    var init = e.data.init || {};
    if (init.theme) { document.body.style.background = init.theme.bg || ''; document.body.style.color = init.theme.fg || ''; }
    boot(e.ports[0], init, { root: document.getElementById('root'), now: function () { return performance.now(); },
      importCode: function (code) { var u = URL.createObjectURL(new Blob([code], { type: 'text/javascript' })); return import(u).finally(function () { URL.revokeObjectURL(u); }); } });
  }
  window.addEventListener('message', first);
})();`;
const hash = createHash('sha256').update(loader).digest('base64');
export const SANDBOX_HTML = '<!doctype html><html><head><meta charset="utf-8"><title>tool</title><style>html,body{margin:0;height:100%;font:12px system-ui,sans-serif;background:#111;color:#ddd}#root{height:100%;overflow:auto}</style></head><body><div id="root"></div><script>' + loader + '</script></body></html>';
export const SANDBOX_CSP = "sandbox allow-scripts; default-src 'none'; script-src 'sha256-" + hash + "' blob:; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'none'; frame-src 'none'; child-src 'none'; worker-src 'none'; object-src 'none'; media-src 'none'; manifest-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors 'self'";

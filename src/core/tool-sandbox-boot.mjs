// The loader that runs inside a sandboxed tool frame (docs/TOOLS.md#sandbox). Self-contained on purpose: the hub inlines this
// function's source into /tool-sandbox.html (server/tool-sandbox.mjs) and tests run it in Node with a MessageChannel port.
// Everything goes through `port` (transferred once with the start message); the tool gets the same context shape as in the
// page; each delivery to the tool is timed and the times are reported with the next pong.
//   init: { api, hostApis, settings, market, state, channels, code }   env: { root, importCode(code), now() }
export function sandboxBoot(port, init, env) {
  const subs = new Map(); let nextSid = 1, instance = null, dead = false, state = init.state ?? null;
  const cpu = []; const controller = new AbortController();
  const send = m => { if (!dead) port.postMessage(m); };
  const fail = e => { send({ t: 'error', message: String((e && e.message) || e).slice(0, 300) }); };
  const timed = (fn, arg) => { const t0 = env.now(); try { fn(arg); } catch (e) { fail(e); } finally { cpu.push(Math.round((env.now() - t0) * 100) / 100); if (cpu.length > 200) cpu.shift(); } };
  const sub = (channel, cb) => {
    const sid = nextSid++; subs.set(sid, { channel, cb }); send({ t: 'sub', sid, channel });
    let open = true; return () => { if (!open) return; open = false; subs.delete(sid); send({ t: 'unsub', sid }); };
  };
  const declared = init.channels || [];
  const base = { element: env.root, settings: init.settings, signal: controller.signal, market: init.market, getState: () => state };
  const context = init.api >= 2
    ? { ...base, api: 2, hostApis: init.hostApis,
        subscribe(channel, cb) { if (!declared.includes(channel)) throw Error('channel "' + channel + '" is not declared in the manifest'); return sub(channel, cb); },
        report(text) { send({ t: 'report', text: String(text).slice(0, 200) }); },
        budget() { return init.lastBudget || null; } }
    : { ...base,
        subscribe(cb) { return sub('state', cb); },
        subscribeEvents(cb) { return sub('bars', batch => { for (const e of batch.events) cb(e); }); } };
  port.onmessage = ev => {
    const m = ev.data; if (!m || typeof m !== 'object' || dead) return;
    if (m.t === 'd') { const s = subs.get(m.sid); if (!s) return; if (s.channel === 'state') state = m.data; timed(s.cb, m.data); }
    else if (m.t === 'ping') { init.lastBudget = m.budget || null; send({ t: 'pong', n: m.n, cpu: cpu.splice(0) }); }
    else if (m.t === 'refused') { const s = subs.get(m.sid); subs.delete(m.sid); fail(Error('subscription refused: ' + m.reason + (s ? ' (' + s.channel + ')' : ''))); }
    else if (m.t === 'stop') { dead = true; controller.abort(); subs.clear(); try { instance && instance.destroy(); } catch { /* stopping */ } }
  };
  env.importCode(init.code).then(mod => {
    if (dead) return;
    if (!mod || typeof mod.mount !== 'function') throw Error('the tool has no mount()');
    const t0 = env.now(); instance = mod.mount(context); cpu.push(Math.round((env.now() - t0) * 100) / 100);
    if (!instance || typeof instance.destroy !== 'function') throw Error('the tool must return destroy()');
    send({ t: 'ready' });
  }).catch(fail);
  return { context };
}

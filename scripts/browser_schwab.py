"""Actual durable Schwab observations rendered offline; no provider/credential IO."""
import json,os,socket,subprocess,time,urllib.request,sqlite3
from pathlib import Path
from playwright.sync_api import sync_playwright
ROOT=Path(__file__).resolve().parents[1];OUT=ROOT/'output/schwab';OUT.mkdir(parents=True,exist_ok=True)
PORT=8744;BASE=f'http://127.0.0.1:{PORT}';checks=[];errors=[];outbound=[];proc=None
layout=ROOT/'runtime/layout.json';prior=layout.read_bytes() if layout.exists() else None

def passed(name):checks.append({'check':name,'passed':True});print('PASS '+name,flush=True)
try:
 db=sqlite3.connect((ROOT/'runtime/schwab/captures.sqlite').as_uri()+'?mode=ro',uri=True)
 capture_id,body=db.execute('SELECT id,body FROM captures ORDER BY seq DESC LIMIT 1').fetchone();db.close();capture=json.loads(body)
 ids={s:'schwab-'+s.lower()+'-'+capture_id[:16] for s in ('QQQ','SPY')}
 originals={r['symbol']:r for r in capture['results'] if r['operation']=='history'}
 for symbol in ids:
  original=originals[symbol];export=json.loads((ROOT/'runtime/schwab/datasets'/(ids[symbol]+'.json')).read_text())
  assert len(export['bars'])==len(original['rows'])
  assert all(capture['start']<=r['bar_start'] and r['bar_end']<=capture['end'] for r in original['rows'])
  assert export['bars'][-1]['close']==original['rows'][-1]['close']
 passed('Read-only durable reopen matches stored observations and requested bounds')
 with socket.socket() as probe:assert probe.connect_ex(('127.0.0.1',PORT))!=0
 proc=subprocess.Popen(['node','server/hub.mjs'],cwd=ROOT,env={**os.environ,'TRADEDESK_PORT':str(PORT)},stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,creationflags=subprocess.CREATE_NO_WINDOW)
 for _ in range(60):
  try:urllib.request.urlopen(BASE+'/api/health');break
  except OSError:time.sleep(.1)
 with sync_playwright() as pw:
  browser=pw.chromium.launch(headless=True,executable_path=r'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe');ctx=browser.new_context(viewport={'width':1440,'height':1000})
  def route(r):
   if not r.request.url.startswith(BASE+'/'):outbound.append(r.request.url);r.abort()
   else:r.continue_()
  ctx.route('**/*',route);page=ctx.new_page();page.on('pageerror',lambda e:errors.append(str(e)));page.goto(BASE)
  page.wait_for_selector('#dataset option[value="'+ids['QQQ']+'"]', state='attached')
  page.locator('#dataset').select_option(ids['QQQ']);page.wait_for_function('()=>document.querySelector("#contract").textContent==="QQQ"')
  count=len(originals['QQQ']['rows']);page.locator('#cursor').evaluate('(e,n)=>{e.value=String(n);e.dispatchEvent(new Event("input"))}',count)
  q=originals['QQQ']['rows'][-1]
  assert float(page.locator('#bar-close').inner_text().replace(',',''))==round(q['close'],2)
  assert 'completion unverified' in page.locator('#quality').inner_text()
  assert 'candle start; completion unknown' in page.locator('#time').inner_text()
  assert 'other hours unknown' in page.locator('#gaps').inner_text()
  assert '2026-10-02 23:59:00' in page.locator('#time').inner_text()
  passed('QQQ offline chart shows final extended-hours minute and honest source/finality/gaps')
  first=page.locator('.comparison').first;first.locator('.source').select_option(ids['SPY'])
  page.wait_for_function('(id)=>window.tradeDesk.diagnostics().desk[0].numeric.dataset===id',arg=ids['SPY'])
  first.locator('.seek').evaluate('(e,n)=>{e.value=String(n);e.dispatchEvent(new Event("input"))}',len(originals['SPY']['rows']))
  numeric=page.evaluate('window.tradeDesk.diagnostics().desk[0].numeric')
  expected=originals['SPY']['rows'][-1]
  assert numeric['bar']['close']==expected['close'] and numeric['bar']['volume']==expected['volume']
  assert numeric['options']['result'] is None and numeric['options']['status']=='unavailable'
  assert numeric['delta']['delta'] is None
  assert 'completion unverified' in first.locator('.context').inner_text()
  passed('SPY independently matches durable OHLCV; options/session completion and aggressor truth withheld')
  damaged=json.loads((ROOT/'runtime/schwab/datasets'/(ids['QQQ']+'.json')).read_text())
  for bar in damaged['bars']:bar.pop('availableTime');bar.pop('finality')
  failed_url='**/api/history?dataset='+ids['QQQ']
  page.route(failed_url,lambda r:r.fulfill(status=200,content_type='application/json',body=json.dumps(damaged)))
  first.locator('.source').select_option(ids['QQQ'])
  page.wait_for_function('()=>document.querySelector(".comparison .context").textContent.includes("Selected source failed")')
  assert page.evaluate('window.tradeDesk.diagnostics().desk[0].numeric.dataset')==ids['SPY']
  assert first.locator('.source').input_value()==ids['SPY']
  page.unroute(failed_url)
  passed('Damaged REST metadata refused without replacing prior comparison chart')
  page.reload();page.wait_for_function('()=>document.querySelector("#contract").textContent==="QQQ"')
  passed('Offline capture selection survives reload without provider requests')
  page.screenshot(path=str(OUT/'desktop.png'),full_page=True);page.set_viewport_size({'width':390,'height':900});page.screenshot(path=str(OUT/'mobile.png'),full_page=True)
  assert page.evaluate('document.documentElement.scrollWidth<=innerWidth');assert not errors and not outbound
  passed('Desktop/mobile no overflow, page errors or outbound browser requests')
  browser.close()
finally:
 if proc and proc.poll() is None:proc.terminate();proc.wait(timeout=10)
 if prior is not None:layout.write_bytes(prior)
 else:layout.unlink(missing_ok=True)
 (OUT/'acceptance.json').write_text(json.dumps({'checks':checks,'errors':errors,'outbound':outbound,'ownHubStopped':proc is None or proc.poll() is not None},indent=2),encoding='utf-8')

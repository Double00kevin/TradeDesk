"""Phase 3 Windows acceptance; only own loopback hub, no outbound page requests."""
import json,math,os,socket,subprocess,time,urllib.request
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
ROOT=Path(__file__).resolve().parents[1];OUT=ROOT/'output/phase3';OUT.mkdir(parents=True,exist_ok=True)
PORT=8742;BASE=f'http://127.0.0.1:{PORT}';checks=[];errors=[];outbound=[]
layout=ROOT/'runtime/layout.json';prior=layout.read_bytes() if layout.exists() else None
proc=None

def passed(name,evidence=None):checks.append({'check':name,'passed':True,'evidence':evidence});print('PASS '+name,flush=True)
def diagnostic(page):return page.evaluate('window.tradeDesk.diagnostics().desk')
def seek(panel,n):panel.locator('.seek').evaluate('(e,n)=>{e.value=String(n);e.dispatchEvent(new Event("input"));e.dispatchEvent(new Event("change"))}',n)
def numeric(page,index=0):return diagnostic(page)[index]['numeric']
try:
 with socket.socket() as probe:assert probe.connect_ex(('127.0.0.1',PORT))!=0
 if layout.exists():layout.unlink()
 proc=subprocess.Popen(['node','server/hub.mjs'],cwd=ROOT,env={**os.environ,'TRADEDESK_PORT':str(PORT)},stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,creationflags=subprocess.CREATE_NO_WINDOW)
 for _ in range(60):
  try:urllib.request.urlopen(BASE+'/api/health');break
  except OSError:time.sleep(.1)
 with sync_playwright() as pw:
  browser=pw.chromium.launch(headless=True,executable_path=r'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe');ctx=browser.new_context(viewport={'width':1600,'height':1000})
  def route(r):
   if not r.request.url.startswith(BASE+'/'):outbound.append(r.request.url);r.abort()
   else:r.continue_()
  ctx.route('**/*',route);page=ctx.new_page();page.on('pageerror',lambda e:errors.append(str(e)));page.goto(BASE)
  page.wait_for_function('()=>window.tradeDesk?.diagnostics().desk.length===2 && window.tradeDesk.diagnostics().desk.every(p=>p.numeric)')
  assert page.title().startswith('TradeDesk');assert page.locator('.comparison').count()==2;assert page.evaluate('window.tradeDesk.diagnostics().activeCharts')==3
  passed('Three owned charts render independently without framework overlay')
  first=page.locator('.comparison').nth(0);second=page.locator('.comparison').nth(1)
  second_before=numeric(page,1)['cursor'];seek(first,8);assert numeric(page)['cursor']==8 and numeric(page,1)['cursor']==second_before
  raw=json.loads((ROOT/'runtime/fixtures/desk-es.json').read_text())['bars'][:8];n=numeric(page);assert n['bar']['close']==raw[-1]['close'];assert n['bar']['volume']==raw[-1]['volume'];assert n['sma'] is None
  assert n['options']['status']=='as-of';chain=n['options']['chain'];assert chain['availableAt']<=raw[-1]['time']+60
  total=sum((1 if c['put_call']=='CALL' else -1)*c['gamma']*c['open_interest']*100*chain['spot']**2 for c in chain['contracts']);assert math.isclose(n['options']['result']['net'],total,rel_tol=1e-12)
  assert all(math.isclose(l['price'],l['sourcePrice']*chain['ratio'],rel_tol=1e-12) for l in n['options']['result']['levels'])
  passed('Independent ES OHLCV and saved SPY/ES GEX/projections at receipt cutoff',{'net':total,'chain':chain['id']})
  seek(first,1);assert numeric(page)['options']['status']=='unavailable';seek(first,120);assert numeric(page)['options']['status']=='stale';passed('No future options and stale overlays withheld on seek')
  first.locator('.source').select_option('desk-nq');page.wait_for_function('()=>window.tradeDesk.diagnostics().desk[0].numeric.dataset==="desk-nq"');seek(first,8);n=numeric(page);assert n['options']['status']=='as-of';chain=n['options']['chain'];expected=sum((1 if c['put_call']=='CALL' else -1)*c['gamma']*c['open_interest']*100*chain['spot']**2 for c in chain['contracts']);assert math.isclose(expected,n['options']['result']['net'],rel_tol=1e-12);passed('Independent saved QQQ/NQ GEX and projection')
  assert numeric(page,1)['dataset']=='desk-qqq';page.wait_for_function('()=>window.tradeDesk.diagnostics().desk[1].numeric.dataset==="desk-qqq"');seek(second,20);n=numeric(page,1);raw=json.loads((ROOT/'runtime/fixtures/desk-qqq.json').read_text())['bars'][:20];assert n['delta']['knownDelta']==0 and n['delta']['unknownVolume']==sum(b['volume'] for b in raw);assert math.isclose(n['profile']['total'],sum(b['volume'] for b in raw));assert math.isclose(sum(b['volume'] for b in n['profile']['buckets']),n['profile']['total']);assert math.isclose(n['sma'],sum(b['close'] for b in raw[-10:])/10)
  passed('ETF delta stays unknown, profile conserves volume and numeric SMA matches')
  second.locator('.frame').select_option('300');n=numeric(page,1);last=raw[-5:];assert n['bar']['open']==last[0]['open'] and n['bar']['high']==max(b['high'] for b in last) and n['bar']['low']==min(b['low'] for b in last) and n['bar']['volume']==sum(b['volume'] for b in last);passed('Independent comparison five-minute OHLCV')
  # Hold an old source response, alter timeframe/cursor on newer loaded source, then release old.
  held=[]
  page.route('**/api/history?dataset=desk-spy',lambda r:held.append(r));first.locator('.source').select_option('desk-spy');page.wait_for_timeout(100);assert held
  first.locator('.source').select_option('desk-es');page.wait_for_function('()=>window.tradeDesk.diagnostics().desk[0].numeric.dataset==="desk-es"');first.locator('.frame').select_option('300');seek(first,11);held[0].continue_();page.wait_for_timeout(200);assert numeric(page)['dataset']=='desk-es' and numeric(page)['cursor']==11;assert numeric(page)['bar']['time']==(json.loads((ROOT/'runtime/fixtures/desk-es.json').read_text())['bars'][10]['time']//300)*300;page.unroute('**/api/history?dataset=desk-spy');passed('Source/timeframe/seek async race isolated between charts')
  seek(first,60);first.locator('.fit').click();first.locator('.draw').select_option('horizontal');canvas=first.locator('.compare-chart');canvas.click(position={'x':200,'y':120});assert len(numeric(page)['drawings'])==1
  horizontal=numeric(page)['drawings'][0];first.locator('.draw').select_option('trend');targets=numeric(page)['drawingTargets'];assert targets[0]['x']!=targets[1]['x'];canvas.click(position=targets[0]);page.wait_for_timeout(350);canvas.click(position=targets[1]);page.wait_for_timeout(350);assert len(numeric(page)['drawings'])==2
  canvas.hover();page.mouse.wheel(0,-200);page.mouse.move(250,canvas.bounding_box()['y']+150);page.mouse.down();page.mouse.move(320,canvas.bounding_box()['y']+150);page.mouse.up();assert numeric(page)['drawings'][0]==horizontal
  first.locator('.source').select_option('desk-nq');page.wait_for_function('()=>window.tradeDesk.diagnostics().desk[0].numeric.dataset==="desk-nq"');assert not numeric(page)['drawings'];first.locator('.source').select_option('desk-es');page.wait_for_function('()=>window.tradeDesk.diagnostics().desk[0].numeric.dataset==="desk-es"');assert len(numeric(page)['drawings'])==2
  page.wait_for_timeout(200);page.reload();page.wait_for_function('()=>window.tradeDesk?.diagnostics().desk.every(p=>p.numeric)');assert len(numeric(page)['drawings'])==2;passed('Horizontal/trend drawings scope, pan, zoom and reload persistence')
  first=page.locator('.comparison').nth(0);second=page.locator('.comparison').nth(1)
  rows=page.locator('.watch-row');initial=rows.all_text_contents();rows.nth(1).get_by_role('button',name='Move up').click();assert rows.all_text_contents()[0]==initial[1];rows.nth(0).get_by_role('button',name='Hide').click();assert rows.count()==3;page.wait_for_timeout(200);page.reload();page.wait_for_function('()=>window.tradeDesk?.diagnostics().desk.every(p=>p.numeric)');assert page.locator('.watch-row').count()==3;page.get_by_role('button',name='Reset watchlist').click();assert page.locator('.watch-row').count()==4
  passed('Watchlist reorder/hide/persist/reset')
  page.get_by_label('Layout name',exact=True).fill('Phase3 acceptance');page.get_by_role('button',name='Save named layout',exact=True).click();expect(page.locator('.named-status')).to_have_text('Named layout saved locally');saved_cursor=numeric(page)['cursor'];seek(page.locator('.comparison').nth(0),3);
  with page.expect_navigation():page.get_by_role('button',name='Load named layout',exact=True).click()
  page.wait_for_function('()=>window.tradeDesk?.diagnostics().desk.length===2 && window.tradeDesk.diagnostics().desk.every(p=>p.numeric)');assert numeric(page)['cursor']==saved_cursor;passed('Named runtime layout save/restore with drawings and per-chart state')
  first=page.locator('.comparison').nth(0);first.locator('.source').select_option('synthetic-nq');page.wait_for_function('()=>window.tradeDesk.diagnostics().desk[0].numeric.dataset==="synthetic-nq"');assert 'gap' in page.locator('.context').first.inner_text();passed('Synthetic gap context remains explicit; no recorded claim')
  first.locator('.source').select_option('desk-es');page.wait_for_function('()=>window.tradeDesk.diagnostics().desk[0].numeric.dataset==="desk-es"');seek(first,1)
  page.locator('#dataset').select_option('desk-nq');page.wait_for_function('()=>document.querySelector("#dataset").value==="desk-nq" && document.querySelector("#contract").textContent==="NQZ6"');assert 'stale' in page.locator('.watchlist').inner_text();passed('Watchlist stale relative to independent primary cursor')
  page.locator('.link').check();page.locator('#cursor').evaluate('(e)=>{e.value="15";e.dispatchEvent(new Event("input"))}');assert all(p['numeric']['cursor']==15 for p in diagnostic(page));passed('Time linking only by deliberate checkbox')
  delayed=[];page.route('**/api/history?dataset=desk-spy',lambda r:delayed.append(r));page.locator('.comparison').nth(1).locator('.source').select_option('desk-spy');page.wait_for_timeout(100);assert delayed
  page.locator('#dataset').select_option('synthetic-nq');page.wait_for_function('()=>document.querySelector("#contract").textContent==="SYNTHETIC"');assert all(p['numeric']['cursor']==0 and p['numeric']['bar'] is None and p['numeric']['options']['result'] is None for p in diagnostic(page));delayed[0].continue_();page.wait_for_function('()=>window.tradeDesk.diagnostics().desk[1].numeric.dataset==="desk-spy"');assert numeric(page,1)['cursor']==0;page.unroute('**/api/history?dataset=desk-spy');page.locator('.link').uncheck();assert all(p['numeric']['cursor']>0 for p in diagnostic(page));page.locator('.link').check();assert all(p['numeric']['cursor']==0 for p in diagnostic(page));page.locator('.link').uncheck();passed('Linked before-history cutoff hides bars/options across toggle and async source load')
  page.route('**/api/history?dataset=desk-spy',lambda r:r.fulfill(status=500,body='{}'));first=page.locator('.comparison').nth(0);first.locator('.source').select_option('desk-spy');expect(first.locator('.context')).to_contain_text('Selected source failed');assert first.locator('.source').input_value()=='desk-es' and numeric(page)['dataset']=='desk-es';page.unroute('**/api/history?dataset=desk-spy');passed('Failed source request restores selector and retains honest chart identity')
  for _ in range(4):
   page.locator('.comparison').last.locator('.remove').click();assert page.evaluate('window.tradeDesk.diagnostics().activeCharts')==2;page.locator('.add-chart').click();page.wait_for_function('()=>window.tradeDesk.diagnostics().desk.length===2 && window.tradeDesk.diagnostics().desk.every(p=>p.numeric)');assert page.evaluate('window.tradeDesk.diagnostics().activeCharts')==3
  passed('Repeated add/remove owns exactly three charts without subscription growth')
  page.screenshot(path=str(OUT/'desktop.png'),full_page=True);page.set_viewport_size({'width':390,'height':844});page.wait_for_timeout(200);assert page.evaluate('document.documentElement.scrollWidth<=innerWidth');assert len(numeric(page)['drawings'])==2;page.screenshot(path=str(OUT/'mobile.png'),full_page=True);passed('Desktop/mobile resize preserves drawings without horizontal overflow')
  page.evaluate('window.tradeDesk.dispose()');d=page.evaluate('window.tradeDesk.diagnostics()');assert d['activeCharts']==0 and d['replay']['stateSubscribers']==0 and d['desk']==[];assert not errors and not outbound;passed('Complete dispose and no page errors/outbound requests');browser.close()
finally:
 if proc and proc.poll() is None:proc.terminate();proc.wait(timeout=10)
 if prior is not None:layout.write_bytes(prior)
 elif layout.exists():layout.unlink()
 (OUT/'acceptance.json').write_text(json.dumps({'checks':checks,'errors':errors,'outbound':outbound,'ownHubStopped':proc is None or proc.poll() is not None},indent=2))

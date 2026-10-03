"""Read-only diagnostics browser acceptance. Local Edge; outbound requests blocked.
Starts/stops only own loopback hub; preserves prior diagnostics report bytes.
"""
import json,os,socket,subprocess,time,urllib.request
from pathlib import Path
from playwright.sync_api import sync_playwright
ROOT=Path(__file__).resolve().parents[1];OUT=ROOT/'output/phase4';OUT.mkdir(parents=True,exist_ok=True)
PORT=8743;BASE=f'http://127.0.0.1:{PORT}';checks=[];errors=[];outbound=[]
report=ROOT/'runtime/phase4/diagnostics.json';prior=report.read_bytes() if report.exists() else None;proc=None

def passed(name):checks.append({'check':name,'passed':True});print('PASS '+name,flush=True)
try:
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
  page.wait_for_function("()=>document.querySelector('#offline-diagnostics')?.textContent.includes('liveEnabled')")
  page.locator('.offline-diagnostics summary').click();d=json.loads(page.locator('#offline-diagnostics').inner_text());assert d['liveEnabled'] is False and d['mode']=='offline';passed('Live gate remains disabled with explicit provider capabilities')
  assert not d['capabilities']['rithmic']['depth'] and d['capabilities']['schwab']['candles'] and d['capabilities']['schwab']['restCandles']=='equity minute only' and len(d['capabilities']['schwab']['equitySchemaProfiles'])==2;assert 'unknown' in d['ownership'];passed('Source-specific candles, named offline schema profiles and unknown legacy ownership remain honest')
  assert d['optionsAudit']['status']=='passed';assert len(d['optionsAudit']['missing'])==2;assert len(d['optionsAudit']['aggregateOnlySnapshots'])==2;passed('Actual full-map aggregate-only limitation visible beside saved research evidence')
  if report.exists():report.unlink()
  page.locator('#diagnostics-refresh').click();page.wait_for_function("()=>JSON.parse(document.querySelector('#offline-diagnostics').textContent).recorder.status==='not-run'");passed('Absent independent recorder report is explicit')
  report.write_text(json.dumps({'generatedAt':time.time()-3600,'failure':'synthetic disk failure','pending':1,'source':'synthetic','liveEnabled':False}),encoding='utf-8')
  page.locator('#diagnostics-refresh').click();page.wait_for_function("()=>JSON.parse(document.querySelector('#offline-diagnostics').textContent).recorder.status==='blocked'");d=json.loads(page.locator('#offline-diagnostics').inner_text());assert d['recorder']['reportAgeSeconds']>=3600;assert d['recorder']['pending']==1;passed('Capture failure and report age visible on explicit refresh')
  report.write_text('{malformed',encoding='utf-8');page.locator('#diagnostics-refresh').click();page.wait_for_function("()=>JSON.parse(document.querySelector('#offline-diagnostics').textContent).recorder.status==='unavailable'");passed('Malformed report contained without breaking charts')
  assert page.evaluate('window.tradeDesk.diagnostics().activeCharts')==3
  status=page.evaluate("async()=> (await fetch('/api/diagnostics',{method:'POST'})).status");assert status==405;passed('Diagnostics route is read-only; existing three charts intact')
  if prior is not None:report.write_bytes(prior)
  else:report.unlink(missing_ok=True)
  page.locator('#diagnostics-refresh').click();page.wait_for_timeout(100);page.screenshot(path=str(OUT/'desktop.png'),full_page=True);page.set_viewport_size({'width':390,'height':900});page.screenshot(path=str(OUT/'mobile.png'),full_page=True)
  assert page.evaluate('document.documentElement.scrollWidth<=innerWidth');assert not errors and not outbound;passed('Responsive diagnostics; zero page errors or outbound page requests')
  browser.close()
finally:
 if prior is not None:report.write_bytes(prior)
 else:report.unlink(missing_ok=True)
 if proc is not None:
  proc.terminate()
  try:proc.wait(timeout=10)
  except subprocess.TimeoutExpired:proc.kill();proc.wait(timeout=10)
 (OUT/'acceptance.json').write_text(json.dumps({'checks':checks,'pageErrors':errors,'outbound':outbound,'hubStopped':proc is None or proc.poll() is not None},indent=2),encoding='utf-8')

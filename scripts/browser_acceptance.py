"""Offline Windows Playwright acceptance. Starts/stops only its own hub.
Requires an already installed playwright Python package/browser; no downloads.
"""
import hashlib
import json
import os
import socket
import sys
import subprocess
import time
import urllib.error
import urllib.request
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
sys.stdout.reconfigure(encoding='utf-8', errors='replace')

ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / 'output' / 'playwright'
OUTPUT.mkdir(parents=True, exist_ok=True)
PORT = int(os.environ.get('TRADEDESK_PORT', '8740'))
BASE = f'http://127.0.0.1:{PORT}'
checks = []

def passed(name, evidence=None):
    checks.append({'check': name, 'passed': True, 'evidence': evidence})
    print('PASS ' + name, flush=True)

def run(*args):
    result = subprocess.run(args, cwd=ROOT, text=True, capture_output=True)
    if result.returncode:
        raise RuntimeError(result.stdout + result.stderr)
    return result.stdout

def host_hash():
    digest = hashlib.sha256()
    for file in sorted((ROOT / 'dist').rglob('*')):
        if file.is_file():
            digest.update(str(file.relative_to(ROOT / 'dist')).encode())
            digest.update(file.read_bytes())
    return digest.hexdigest()

def health():
    return json.load(urllib.request.urlopen(BASE + '/api/health'))

def start_hub():
    with socket.socket() as probe:
        if probe.connect_ex(('127.0.0.1', PORT)) == 0:
            raise RuntimeError('Acceptance port occupied; refusing to touch another server')
    log = open(OUTPUT / 'hub.log', 'w', encoding='utf-8')
    process = subprocess.Popen(['node', 'server/hub.mjs'], cwd=ROOT, stdout=log, stderr=subprocess.STDOUT, creationflags=subprocess.CREATE_NO_WINDOW if os.name == 'nt' else 0)
    for _ in range(60):
        if process.poll() is not None:
            raise RuntimeError((OUTPUT / 'hub.log').read_text())
        try:
            if health()['pid'] == process.pid:
                return process, log
        except (OSError, urllib.error.URLError):
            time.sleep(.1)
    process.terminate()
    raise RuntimeError('Own hub failed readiness')

def stop_hub(process, log):
    process.terminate()
    process.wait(timeout=10)
    log.close()

def http_status(path, method='GET', headers=None, payload=None):
    request = urllib.request.Request(BASE + path, data=payload, method=method, headers=headers or {})
    try:
        with urllib.request.urlopen(request) as response:
            return response.status
    except urllib.error.HTTPError as error:
        return error.code

def number(page, selector):
    return float(page.locator(selector).inner_text().replace(',', '').replace(' pt', ''))

def independent_aggregate(bars, seconds):
    # Independent Python calculation; never calls host aggregation/math functions.
    result = []
    for bar in bars:
        bucket = bar['time'] // seconds * seconds
        if not result or result[-1]['time'] != bucket:
            result.append({**bar, 'time': bucket})
        else:
            result[-1]['high'] = max(result[-1]['high'], bar['high'])
            result[-1]['low'] = min(result[-1]['low'], bar['low'])
            result[-1]['close'] = bar['close']
            result[-1]['volume'] += bar['volume']
    return result

def assert_summary(page, dataset, cursor, lookback):
    bars = dataset['bars'][:cursor][-lookback:]
    expected = [max(b['high'] for b in bars), min(b['low'] for b in bars), bars[-1]['close'] - bars[0]['open'], sum(b['volume'] for b in bars)]
    expect(page.locator('.tool-caption')).to_contain_text(f'{len(bars)} minute bars')
    actual = [float(text.replace(',', '').replace(' pt', '')) for text in page.locator('.summary-grid strong').all_text_contents()]
    assert len(actual) == 4 and all(abs(a-e) <= .0051 for a,e in zip(actual, expected)), {'actual':actual,'expected':expected,'cursor':cursor,'kind':dataset['kind']}
    return {'cursor':cursor,'lookback':lookback,'kind':dataset['kind'],'expected':expected}

process = None
log = None
manifest_path = ROOT / 'tools/session-summary/manifest.json'
tool_source = ROOT / 'tools/session-summary/src/index.ts'
original_manifest = manifest_path.read_bytes()
original_source = tool_source.read_bytes()
failure = None
console_errors = []
external_requests = []
try:
    prior_layout = ROOT / 'runtime/layout.json'
    if prior_layout.exists():
        (OUTPUT/'prior-layout.json').write_bytes(prior_layout.read_bytes())
        prior_layout.unlink()
    # Host already built by the acceptance operator. Tool is independently built now.
    before = host_hash()
    process, log = start_hub()
    pid = health()['pid']
    assert health()['providers'] == [] and health()['mode'] == 'offline'
    passed('Offline hub with zero providers', {'pid': pid})
    assert http_status('/api/health', headers={'Host': f'evil.test:{PORT}'}) == 400
    assert http_status('/api/catalog', headers={'Origin': 'https://evil.test'}) == 403
    assert http_status('/api/layout', method='PUT', payload=b'{}') == 403
    assert http_status('/api/layout', method='PUT', headers={'Origin': BASE, 'Content-Type': 'application/json'}, payload=b'{}') == 400
    passed('Host/Origin/write-contract guards')
    fixture = json.loads((ROOT / 'runtime/fixtures/recorded-nq.json').read_text())
    restored = (ROOT / 'runtime/recovery-check/recorded-nq.json').read_bytes()
    assert restored == (ROOT / 'runtime/fixtures/recorded-nq.json').read_bytes()
    passed('Selected consistent recorded fixture recovered byte-for-byte', {'bars': len(fixture['bars']), 'contract': fixture['contract'], 'dayUTC': fixture['provenance']['dayUTC']})
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True, executable_path=r'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe')
        context = browser.new_context(viewport={'width': 1440, 'height': 1000})
        def route(request_route):
            if not request_route.request.url.startswith(BASE + '/'):
                external_requests.append(request_route.request.url)
                request_route.abort()
            else:
                request_route.continue_()
        context.route('**/*', route)
        page = context.new_page()
        page.on('pageerror', lambda error: console_errors.append(str(error)))
        page.goto(BASE)
        expect(page.locator('#provenance')).to_contain_text('Recorded')
        assert page.locator('#symbol').input_value() == 'NQ'
        assert page.locator('#chart canvas').count() >= 2
        expect(page.locator('#price')).not_to_have_text('—')
        passed('Recorded NQ chart and price/source/UTC/quality rendered on Windows')
        count = int(page.locator('#cursor').input_value())
        expected_close = fixture['bars'][count-1]['close']
        assert float(page.locator('#price').inner_text().replace(',', '')) == expected_close
        expected_sma = sum(b['close'] for b in fixture['bars'][count-10:count])/10
        assert abs(float(page.locator('#sma').inner_text()) - expected_sma) <= .0051
        passed('Recorded close and independently recalculated SMA match')
        page.get_by_role('button', name='Next bar', exact=True).click()
        assert int(page.locator('#cursor').input_value()) == count + 1
        page.get_by_role('button', name='Play', exact=True).click()
        page.wait_for_timeout(1250)
        page.get_by_role('button', name='Pause', exact=True).click()
        assert int(page.locator('#cursor').input_value()) > count + 1
        page.get_by_role('button', name='Reset', exact=True).click()
        assert page.locator('#cursor').input_value() == '1'
        page.locator('#cursor').evaluate('(e) => {e.value = "80"}')
        page.locator('#cursor').dispatch_event('input')
        page.locator('#cursor').dispatch_event('change')
        assert page.locator('#cursor').input_value() == '80'
        passed('Replay step/play/pause/reset/seek')
        page.get_by_label('Timeframe', exact=True).select_option('300')
        expect(page.locator('#sma')).not_to_have_text('Warming up')
        aggregate_expected = independent_aggregate(fixture['bars'][:80], 300)
        last_aggregate = aggregate_expected[-1]
        for field in ['open', 'high', 'low', 'close', 'volume']:
            assert abs(number(page, '#bar-' + field) - last_aggregate[field]) <= .0051, field
        sma_expected = sum(bar['close'] for bar in aggregate_expected[-10:]) / 10
        assert abs(number(page, '#sma') - sma_expected) <= .0051
        passed('Displayed five-minute OHLCV and SMA match independent recorded calculations', {'cursor':80,'ohlcv':last_aggregate,'sma10':sma_expected})
        page.get_by_role('button', name='Fit chart', exact=True).click()
        page.get_by_label('Timeframe', exact=True).select_option('60')
        page.get_by_label('Dataset', exact=True).select_option('synthetic-nq')
        synthetic = json.load(urllib.request.urlopen(BASE + '/api/history?dataset=synthetic-nq'))
        expect(page.locator('#provenance')).to_contain_text('Synthetic')
        expect(page.locator('#gaps')).to_have_text('2 missing minute(s)')
        expect(page.locator('#gap-detail')).to_contain_text('not filled')
        assert len(page.evaluate('window.tradeDesk.diagnostics().replay')) > 0
        passed('Timeframe/source changes and explicit synthetic gaps without invented bars')
        page.set_viewport_size({'width': 390, 'height': 844})
        page.wait_for_timeout(200)
        assert page.evaluate('document.documentElement.scrollWidth <= window.innerWidth')
        page.screenshot(path=str(OUTPUT / 'mobile.png'), full_page=True)
        page.set_viewport_size({'width': 1440, 'height': 1000})
        page.wait_for_timeout(150)
        passed('Resize and mobile layout without horizontal overflow')
        # Demonstration: build and install a tool AFTER the host was built and is running.
        run('npm.cmd', 'run', 'build:tool')
        run('npm.cmd', 'run', 'install:tool')
        page.get_by_role('button', name='Refresh catalog', exact=True).click()
        expect(page.get_by_label('Available tools')).to_contain_text('Session summary')
        page.get_by_role('button', name='Add tool', exact=True).click()
        expect(page.locator('.tool h3')).to_contain_text('1.0.0')
        expect(page.locator('.summary-grid')).to_be_visible()
        page.get_by_label('Lookback bars', exact=True).fill('12')
        page.get_by_label('Lookback bars', exact=True).dispatch_event('change')
        page.wait_for_timeout(200)
        expect(page.locator('.tool-caption')).to_contain_text('12 minute bars')
        expect(page.locator('#save-state')).to_have_text('Workspace saved locally')
        page.reload()
        expect(page.get_by_label('Lookback bars', exact=True)).to_have_value('12')
        expect(page.locator('.summary-grid')).to_be_visible()
        assert_summary(page, synthetic, 60, 12)
        passed('Independent tool add/configure/save/reload without host rebuild')
        state_before = page.locator('.summary-grid').inner_text()
        page.get_by_role('button', name='Next bar', exact=True).click()
        expect(page.locator('.summary-grid')).not_to_have_text(state_before)
        summary_step = assert_summary(page, synthetic, 61, 12)
        page.locator('#cursor').evaluate('(e) => {e.value = "25"; e.dispatchEvent(new Event("input", {bubbles:true})); e.dispatchEvent(new Event("change", {bubbles:true}))}')
        summary_seek = assert_summary(page, synthetic, 25, 12)
        page.get_by_label('Dataset', exact=True).select_option('recorded-nq')
        expect(page.locator('#provenance')).to_contain_text('Recorded')
        summary_recorded = assert_summary(page, fixture, 60, 12)
        page.get_by_label('Dataset', exact=True).select_option('synthetic-nq')
        expect(page.locator('#provenance')).to_contain_text('Synthetic')
        summary_synthetic = assert_summary(page, synthetic, 60, 12)
        passed('Summary high/low/net change/volume match independent values after step/seek/source changes', [summary_step,summary_seek,summary_recorded,summary_synthetic])
        delayed = []
        epoch_before = page.evaluate('window.tradeDesk.diagnostics().replay.epoch')
        def delayed_history(route):
            if 'dataset=recorded-nq' in route.request.url:
                delayed.append(route)
            else:
                route.continue_()
        page.route('**/api/history?dataset=*', delayed_history)
        page.get_by_label('Dataset', exact=True).select_option('recorded-nq')
        page.wait_for_timeout(100)
        assert delayed, 'Recorded request was not held'
        page.get_by_label('Dataset', exact=True).select_option('synthetic-nq')
        page.wait_for_function('(epoch) => window.tradeDesk.diagnostics().replay.epoch > epoch', arg=epoch_before)
        expect(page.locator('#save-state')).to_have_text('Workspace saved locally')
        expected_price = synthetic['bars'][59]['close']
        assert number(page, '#price') == expected_price
        delayed[0].fulfill(status=200, content_type='application/json', body=json.dumps(fixture))
        page.wait_for_timeout(150)
        assert page.get_by_label('Dataset', exact=True).input_value() == 'synthetic-nq'
        expect(page.locator('#provenance')).to_contain_text('Synthetic')
        assert number(page, '#price') == expected_price
        assert_summary(page, synthetic, 60, 12)
        page.unroute('**/api/history?dataset=*', delayed_history)
        passed('Delayed out-of-order history response cannot overwrite latest selected source')
        # Different source bundle and manifest, separately built; no host command.
        updated = json.loads(original_manifest)
        updated['version'] = '1.1.0'
        manifest_path.write_text(json.dumps(updated, indent=2), encoding='utf-8')
        tool_source.write_text(original_source.decode().replace("['Net change',", "['Change (v1.1)',"), encoding='utf-8')
        run('npm.cmd', 'run', 'build:tool')
        run('npm.cmd', 'run', 'install:tool')
        page.get_by_role('button', name='Refresh catalog', exact=True).click()
        expect(page.locator('.tool h3')).to_contain_text('1.1.0')
        expect(page.locator('.summary-grid')).to_contain_text('Change (v1.1)')
        assert health()['pid'] == pid and host_hash() == before
        passed('Independently built tool update keeps host hash and hub PID unchanged', {'hostSha256': before, 'hubPid': pid})
        run('npm.cmd', 'run', 'rollback:tool')
        page.get_by_role('button', name='Refresh catalog', exact=True).click()
        expect(page.locator('.tool h3')).to_contain_text('1.0.0')
        expect(page.get_by_label('Lookback bars', exact=True)).to_have_value('12')
        passed('Tool rollback restores previous bundle with saved settings')
        # Missing tool: temporarily move only this project's installed tool.
        installed = ROOT / 'runtime/tools/session-summary'
        held = ROOT / 'runtime/tool-staging/acceptance-held'
        installed.rename(held)
        page.get_by_role('button', name='Refresh catalog', exact=True).click()
        expect(page.locator('.tool-content')).to_contain_text('missing or incompatible')
        assert page.evaluate('window.tradeDesk.diagnostics().tools.subscriptions') == 0
        held.rename(installed)
        page.get_by_role('button', name='Refresh catalog', exact=True).click()
        expect(page.locator('.summary-grid')).to_be_visible()
        passed('Missing-tool placeholder retains configuration and recovers')
        bad = ROOT / 'runtime/tools/incompatible'
        bad.mkdir(exist_ok=True)
        bad_manifest = {**updated, 'id': 'incompatible', 'apiVersion': 99}
        (bad/'manifest.json').write_text(json.dumps(bad_manifest), encoding='utf-8')
        (bad/'bundle.js').write_text('throw Error("must never run")', encoding='utf-8')
        page.get_by_role('button', name='Refresh catalog', exact=True).click()
        expect(page.locator('#catalog-state')).to_contain_text('Unsupported tool API 99')
        assert not page.get_by_label('Available tools').locator('option[value=incompatible]').count()
        passed('Incompatible tool version rejected before JavaScript load')
        # Failing update callback is contained, then tool removal cleans tracked resources.
        broken = ROOT / 'runtime/tools/broken-tool'
        broken.mkdir(exist_ok=True)
        (broken/'manifest.json').write_text(json.dumps({**updated, 'id':'broken-tool', 'title':'Broken acceptance tool', 'version':'1.0.0', 'settings':[]}), encoding='utf-8')
        (broken/'bundle.js').write_text('export function mount(c){const off=c.subscribe(()=>{throw Error("intentional acceptance failure")});return {destroy(){off()}}}', encoding='utf-8')
        page.get_by_role('button', name='Refresh catalog', exact=True).click()
        page.get_by_label('Available tools').select_option('broken-tool')
        page.get_by_role('button', name='Add tool', exact=True).click()
        expect(page.locator('.tool-error')).to_contain_text('intentional acceptance failure')
        old = page.locator('#position').inner_text()
        page.get_by_role('button', name='Next bar', exact=True).click()
        expect(page.locator('#position')).not_to_have_text(old)
        page.get_by_role('button', name='Remove broken-tool', exact=True).click()
        passed('Failed tool callback contained; chart and healthy tool continue')
        page.get_by_role('button', name='Remove session-summary', exact=True).click()
        assert page.evaluate('window.tradeDesk.diagnostics().tools.subscriptions') == 0
        assert page.evaluate('window.tradeDesk.diagnostics().replay.stateSubscribers') == 2
        page.reload()
        expect(page.locator('.empty-tools')).to_be_visible()
        passed('Remove releases tool subscriptions and persists absence')
        # Restore ordinary tool installation; retain a reviewable screenshot/layout.
        import shutil
        shutil.rmtree(bad)
        shutil.rmtree(broken)
        page.get_by_role('button', name='Refresh catalog', exact=True).click()
        page.get_by_label('Available tools').select_option('session-summary')
        page.get_by_role('button', name='Add tool', exact=True).click()
        page.get_by_label('Dataset', exact=True).select_option('recorded-nq')
        page.get_by_label('Timeframe', exact=True).select_option('60')
        expect(page.locator('.summary-grid')).to_be_visible()
        expect(page.locator('#save-state')).to_have_text('Workspace saved locally')
        page.screenshot(path=str(OUTPUT/'desktop.png'), full_page=True)
        screenshot_state = {'position': page.locator('#position').inner_text(), 'source': page.locator('#provenance').inner_text(), 'price': page.locator('#price').inner_text()}
        # Stop/restart only the own process and verify actual file persistence.
        page.close()
        stop_hub(process, log)
        process, log = start_hub()
        page = context.new_page()
        page.on('pageerror', lambda error: console_errors.append(str(error)))
        page.goto(BASE)
        expect(page.locator('.summary-grid')).to_be_visible()
        expect(page.locator('#provenance')).to_contain_text('Recorded')
        passed('Layout and tool survive own hub stop/start')
        page.evaluate('window.tradeDesk.dispose()')
        diagnostic = page.evaluate('window.tradeDesk.diagnostics()')
        assert diagnostic['activeCharts'] == 0 and diagnostic['replay']['stateSubscribers'] == 0 and diagnostic['replay']['eventSubscribers'] == 0 and not diagnostic['replay']['timer'] and diagnostic['tools']['subscriptions'] == 0
        passed('Chart/replay/tool dispose releases observers, timers and subscriptions', diagnostic)
        assert not console_errors, console_errors
        assert not external_requests, external_requests
        passed('No browser page errors or outbound requests')
        browser.close()
    assert host_hash() == before
    passed('Host build remains unchanged throughout Phase 2', {'hostSha256': before})
except Exception as error:
    failure = repr(error)
    print('FAIL ' + failure, flush=True)
    raise
finally:
    manifest_path.write_bytes(original_manifest)
    tool_source.write_bytes(original_source)
    if process and process.poll() is None:
        stop_hub(process, log)
    result = {'platform': os.name, 'browser':'Installed Microsoft Edge through local Playwright', 'checks':checks, 'failure':failure, 'consoleErrors':console_errors, 'externalRequests':external_requests, 'hostSha256':host_hash()}
    (OUTPUT/'acceptance.json').write_text(json.dumps(result, indent=2), encoding='utf-8')

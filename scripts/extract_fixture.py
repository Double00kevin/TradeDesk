"""Read a bounded historical slice using SQLite URI mode=ro and one transaction.
Never opens V2 application modules, initializes a database, checkpoints, or copies a main DB.
"""
import argparse
import hashlib
import json
import sqlite3
from datetime import datetime, timezone
from pathlib import Path

parser = argparse.ArgumentParser()
parser.add_argument('--source', type=Path, required=True)
parser.add_argument('--output', type=Path, default=Path('runtime/fixtures/recorded-nq.json'))
args = parser.parse_args()
repo = Path(__file__).resolve().parents[1]
output = args.output.resolve()
if not output.is_relative_to(repo / 'runtime'):
    raise SystemExit('Output must stay in this new project runtime directory')
uri = args.source.resolve().as_uri() + '?mode=ro'
with sqlite3.connect(uri, uri=True, timeout=5) as connection:
    connection.execute('PRAGMA query_only=ON')
    connection.execute('BEGIN')
    # Historical rows only: latest completed weekday before the current UTC date.
    today = datetime.now(timezone.utc).strftime('%Y-%m-%d')
    row = connection.execute("SELECT symbol, date(bar_start_ms/1000, 'unixepoch') AS day FROM rithmic_bars WHERE symbol LIKE 'NQ%' AND interval_seconds=60 AND date(bar_start_ms/1000, 'unixepoch') < ? AND strftime('%w',bar_start_ms/1000,'unixepoch') BETWEEN '1' AND '5' ORDER BY bar_start_ms DESC LIMIT 1", (today,)).fetchone()
    if not row:
        raise SystemExit('No suitable recorded NQ history')
    symbol, day = row
    rows = connection.execute("SELECT bar_start_ms, open, high, low, close, volume FROM rithmic_bars WHERE symbol=? AND interval_seconds=60 AND date(bar_start_ms/1000,'unixepoch')=? ORDER BY bar_start_ms LIMIT 240", (symbol, day)).fetchall()
    connection.rollback()
bars = [{'time': r[0] // 1000, 'open': r[1], 'high': r[2], 'low': r[3], 'close': r[4], 'volume': r[5]} for r in rows]
if len(bars) < 20:
    raise SystemExit('Insufficient recorded slice')
normalized = json.dumps(bars, separators=(',', ':'), allow_nan=False).encode()
value = {'id': 'recorded-nq', 'instrument': 'NQ', 'contract': symbol, 'kind': 'recorded', 'source': 'V2 normalized Rithmic minute-bar archive', 'intervalSeconds': 60, 'quality': 'Recorded bounded slice; minute bars, not complete trade replay; missing minutes shown', 'bars': bars, 'provenance': {'sourcePath': str(args.source.resolve()), 'table': 'rithmic_bars', 'sourceCommit': '54bfd8178b4249c6d47d4638c5d31fa783601bdc', 'selection': '240 earliest minute rows of latest prior UTC weekday, one read-only transaction', 'dayUTC': day, 'extractedUTC': datetime.now(timezone.utc).isoformat(), 'normalizedBarsSha256': hashlib.sha256(normalized).hexdigest(), 'sourceDatabaseCopied': False}}
output.parent.mkdir(parents=True, exist_ok=True)
output.write_text(json.dumps(value, indent=2, allow_nan=False), encoding='utf-8')
print(json.dumps({'output': str(output), 'contract': symbol, 'dayUTC': day, 'bars': len(bars), 'sha256': value['provenance']['normalizedBarsSha256']}))

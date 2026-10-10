"""Phidias data-only connection: preview/check offline; explicit connect prompts privately."""
import argparse
import asyncio
from datetime import datetime, timezone
import getpass
from pathlib import Path
import sys
import uuid

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
from engine.rithmic_protocol import PublicStatus, VERSIONS, configuration, create_client, load_sdk, verify_bundle


async def session(client, status):
    connection = asyncio.create_task(client.connect())
    failure = asyncio.create_task(client.failed.wait())
    result = 2
    try:
        done, _ = await asyncio.wait({connection, failure}, return_when=asyncio.FIRST_COMPLETED)
        if failure in done:
            return 2
        await connection
        if client.failed.is_set():
            return 2
        status("CONNECTED_TICKER_AND_HISTORY")
        print("Both Protocol logins confirmed. No subscriptions or orders. Ctrl+C stops this session.", flush=True)
        await failure
    except asyncio.CancelledError:
        status("OPERATOR_STOP")
        result = 0
    except Exception as exc:
        client.fail(client.current_plant, exc)
    finally:
        for task in (connection, failure):
            task.cancel()
        await asyncio.gather(connection, failure, return_exceptions=True)
        if not await client.disconnect():
            result = 2
    return result


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    modes = parser.add_mutually_exclusive_group()
    modes.add_argument("--check", action="store_true", help="Offline hash/import/TLS-context checks; no credential prompt or network")
    modes.add_argument("--connect", action="store_true", help="Credentialed ticker/history login; enter credentials in this terminal")
    args = parser.parse_args(argv)
    config = configuration()
    print("R|Protocol / " + config["system_name"] + " / " + config["gateway"] + "; " + config["app_name"] + " / " + config["app_version"], flush=True)
    print("Ticker/history only. Orders, PnL, accounts and repository disabled. Inherited environment is not inspected or changed.", flush=True)
    verify_bundle()
    if not args.connect:
        if args.check:
            sdk = load_sdk()
            context = sdk[1]()
            assert context.check_hostname and context.verify_mode != 0
            print("Offline bundle hashes, independent imports and TLS-context checks passed: " + ", ".join(n + "==" + v for n, v in VERSIONS.items()))
        print("PREVIEW ONLY: no credentials read or provider connection. Separate execution approval required for -Connect.")
        return 0
    if not sys.stdin.isatty() or sys.stdin is not sys.__stdin__:
        raise RuntimeError("Normal interactive terminal required; redirected input is refused")
    print("Credentialed Phidias data-only login. Zero orders; no subscriptions. Keep this terminal private.", flush=True)
    print("An existing V2/other session using the same login may be evicted. No processes are stopped by this launcher.", flush=True)
    print("Both inputs are hidden and never argv or files. Credentials remain in process/SDK memory; raw SDK logging is suppressed.", flush=True)
    sdk = load_sdk()  # Validate independent dependencies before any private input.
    user = getpass.getpass("Phidias login id (hidden): ")
    password = getpass.getpass("Phidias password (hidden): ")
    if not user or not password:
        print("Empty input; no connection attempted.")
        return 2
    run = ROOT / "runtime/rithmic-protocol/runs" / (datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ") + "-" + uuid.uuid4().hex)
    run.mkdir(parents=True, exist_ok=False)
    status = PublicStatus(run / "status.jsonl", output=lambda text: print(text, flush=True))
    print("Public stage/type-only status: " + run.as_posix() + "/status.jsonl; no packet/raw SDK log collector.", flush=True)
    client = create_client(user, password, status, sdk=sdk)
    user = password = None  # Removes these references; not a memory-erasure guarantee.
    return asyncio.run(session(client, status))


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except KeyboardInterrupt:
        print("Interrupted outside managed stop; cleanup is not confirmed.")
        raise SystemExit(130)
    except Exception as exc:
        PublicStatus()("PREPARATION_OR_STARTUP_FAILED", error=exc)
        raise SystemExit(2)

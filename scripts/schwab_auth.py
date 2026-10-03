"""Explicit operator-only new-project bootstrap/renewal; never logs secrets."""
import argparse
import getpass
import json
import secrets
import sys
import warnings
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from engine.schwab_oauth import validate_config, bootstrap, renew, windows_store
from engine.schwab_capture import manual_owner
ROOT=Path(__file__).resolve().parents[1]
DEFAULT_REDIRECT='https://127.0.0.1:8182'  # User-provided production portal screenshot, nonsecret.

def hidden_input(prompt):
    # getpass can otherwise warn and read echoed stdin. Convert that warning before fallback input.
    if not sys.stdin.isatty() or not sys.stdout.isatty():
        raise RuntimeError('interactive-hidden-console-required')
    with warnings.catch_warnings():
        warnings.simplefilter('error',getpass.GetPassWarning)
        return getpass.getpass(prompt)

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('operation',choices=['bootstrap','renew'])
    parser.add_argument('--approved',action='store_true',help='Operator has approved this action and its credential writes/provider IO')
    args=parser.parse_args()
    if not args.approved:
        print('Blocked: action-time approval required; no credential read/write or network performed.')
        return 2
    try:
        store=windows_store()
        with manual_owner(ROOT/'runtime/phase4/ownership'):
            if args.operation=='bootstrap':
                print('This creates owned Windows credentials and exchanges one code. No account/order API is called.')
                print('Existing app products may include Accounts and Trading. This tool calls only market-data and OAuth endpoints; it does not reduce app permissions.')
                print('Review consent/terms before proceeding; no app-product or scope expansion is requested by this tool.')
                if input('Type MARKET-DATA-CALLS-ONLY to confirm this tool operation: ') != 'MARKET-DATA-CALLS-ONLY':
                    raise RuntimeError('permission-review-required')
                config={'client_id':hidden_input('Registered app client ID (hidden): '),
                    'client_secret':hidden_input('Registered app client secret (hidden): '),
                    'redirect_uri':input('Registered callback [https://127.0.0.1:8182] (Enter keeps verified value): ').strip() or DEFAULT_REDIRECT,
                    'scopes':''}
                plan=validate_config(config);state=secrets.token_urlsafe(32)
                print('No callback listener is started. Open this authorization URL in your browser:')
                print(plan.authorization_url(state))
                print('After consent, the loopback page may fail to load. Paste its full address below locally; never into chat.')
                returned=hidden_input('Full returned callback URL (hidden): ')
                report=bootstrap(config,returned,state,store)
            else:
                report=renew(store)
        # No returned scope or provider fields printed: even malformed/unexpected strings stay private.
        print(json.dumps({'status':report['status'],'expiresAt':report['expiresAt'],'service':'com.tradedesk.local.schwab'}))
        return 0
    except (Exception,KeyboardInterrupt):
        print('Blocked: auth action failed or cancelled. No retry. The single owned credential bundle is replaced only after validation; storage failure is not reported as success. No secret details retained.')
        return 2
if __name__=='__main__':sys.exit(main())

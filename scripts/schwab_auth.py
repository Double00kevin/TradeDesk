"""Explicit operator-only new-project bootstrap/renewal; never logs secrets."""
import argparse
import getpass
import json
import secrets
import sys
import warnings
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from engine.schwab_oauth import validate_config, bootstrap, renew, windows_store, AuthFailure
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

SAFE_ERRORS={
    'invalid-client-id':'Client ID is empty or contains whitespace/colon. Re-enter the portal app key locally; never paste it into chat.',
    'invalid-client-secret':'Client secret is empty or contains a control character. Re-enter the portal app secret locally; never paste it into chat.',
    'invalid-client-config':'Local client configuration has an unsupported shape.',
    'invalid-redirect':'Callback format is invalid. Press Enter to use the verified callback.',
    'registered-https-loopback-redirect-required':'Callback must be the registered HTTPS 127.0.0.1 address.',
    'Windows-credential-size-refused':'Configuration/token exceeds the supported Windows credential size.',
    'invalid-callback':'Returned URL is malformed; do not post it to chat.',
    'callback-mismatch':'Returned URL host/port/path differs from the registered callback.',
    'callback-refused':'Returned URL lacks a single code/state or contains a refusal/unsupported shape.',
    'state-mismatch':'Returned state does not match this authorization attempt. Do not bypass validation.',
    'token-http-refused':'Provider refused the token request. No automatic retry.',
    'token-redirect-refused':'Token endpoint redirected; request refused.',
    'token-response-refused':'Token response status was unsupported.',
    'token-response-cap':'Token response exceeded the byte limit.',
    'token-network-or-parser-failure':'Token request or JSON parsing failed. No automatic retry.',
    'invalid-token-response':'Token response did not satisfy the supported contract.',
    'scope-verification-failed':'Returned scope did not match an explicitly configured scope.',
    'owned-client-token-binding-mismatch':'Owned client/token binding is inconsistent; no provider request made.',
    'owned-credential-invalid-or-unavailable':'Owned credential is absent or invalid; no provider request made.',
    'owned-refresh-unavailable':'Owned refresh token unavailable; user authorization required.',
    'credential-write-failed':'Windows credential write failed; remote code/grant may already be consumed/rotated.',
    'credential-read-failed':'Windows credential read failed.',
    'credential-size-refused':'Windows credential size limit exceeded.',
    'interactive-hidden-console-required':'Use an interactive Windows console with input/output unredirected.',
    'permission-review-required':'Tool call-boundary confirmation was not accepted.',
}

def safe_failure(error,stage):
    if isinstance(error,(KeyboardInterrupt,EOFError)):
        return {'status':'blocked','stage':stage,'category':'cancelled-or-input-unavailable','action':'No automatic retry; use an interactive Windows console.'}
    if isinstance(error,getpass.GetPassWarning):
        return {'status':'blocked','stage':stage,'category':'hidden-input-unavailable','action':'Hidden input unavailable; echoed-input fallback was refused.'}
    # Never print exception text/type/traceback; only exact allowlisted codes from our own errors.
    from engine.windows_credentials import CredentialFailure
    code=str(error) if isinstance(error,(AuthFailure,CredentialFailure,RuntimeError)) else None
    if code not in SAFE_ERRORS:code='unexpected-local-failure'
    return {'status':'blocked','stage':stage,'category':code,'action':SAFE_ERRORS.get(code,'Stop and report only this stage/category; never share secret or returned URL values.')}

def collect_config(set_stage):
    set_stage('confirmation')
    print('Existing app products may include Accounts and Trading; this tool does not reduce app permissions.')
    print('Review consent/terms. This tool calls only market-data/OAuth endpoints and changes no app products.')
    if input('Type MARKET-DATA-CALLS-ONLY to confirm this tool operation: ') != 'MARKET-DATA-CALLS-ONLY':
        raise RuntimeError('permission-review-required')
    set_stage('client-id-input');client_id=hidden_input('Registered app client ID (hidden): ')
    set_stage('client-secret-input');client_secret=hidden_input('Registered app client secret (hidden): ')
    set_stage('callback-input')
    redirect=input('Registered callback [https://127.0.0.1:8182] (Enter keeps verified value): ').strip() or DEFAULT_REDIRECT
    set_stage('config-validation')
    config={'client_id':client_id,'client_secret':client_secret,'redirect_uri':redirect,'scopes':''}
    return config,validate_config(config)

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('operation',choices=['preflight','bootstrap','renew'])
    parser.add_argument('--approved',action='store_true',help='Operator approved credential writes/provider IO for this action')
    args=parser.parse_args()
    if args.operation!='preflight' and not args.approved:
        print('Blocked: action-time approval required; no credential read/write or network performed.')
        return 2
    stage='startup'
    def set_stage(value):
        nonlocal stage
        stage=value
    try:
        if args.operation=='preflight':
            print('Preflight only: hidden local inputs and validation; no credential store, network, browser, or persistence.')
            config,plan=collect_config(set_stage)
            set_stage('authorization-plan')
            plan.authorization_url(secrets.token_urlsafe(32))
            print(json.dumps({'status':'preflight-passed','credentialIO':False,'providerIO':False,'persisted':False}))
            return 0
        set_stage('credential-backend');store=windows_store()
        set_stage('ownership-lock')
        with manual_owner(ROOT/'runtime/phase4/ownership'):
            if args.operation=='bootstrap':
                print('This exchanges one code and replaces one owned Windows credential bundle.')
                config,plan=collect_config(set_stage)
                set_stage('authorization-plan');state=secrets.token_urlsafe(32)
                url=plan.authorization_url(state)
                print('No callback listener or automatic browser launch. Open this authorization URL manually:')
                print(url)
                print('After consent, loopback may fail to load. Paste its full address below locally; never into chat.')
                set_stage('returned-callback-input');returned=hidden_input('Full returned callback URL (hidden): ')
                set_stage('callback-exchange-storage');report=bootstrap(config,returned,state,store)
            else:
                set_stage('owned-renewal');report=renew(store)
        print(json.dumps({'status':report['status'],'expiresAt':report['expiresAt'],'service':'com.tradedesk.local.schwab'}))
        return 0
    except (Exception,KeyboardInterrupt) as error:
        print(json.dumps(safe_failure(error,stage)))
        return 2
if __name__=='__main__':sys.exit(main())

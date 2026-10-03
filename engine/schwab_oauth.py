"""Explicit foreground OAuth IO; no automatic refresh or legacy credential access."""
import base64
import hashlib
import json
import math
import secrets
import urllib.error
import urllib.request
from datetime import datetime, timedelta, timezone
from urllib.parse import parse_qs, urlencode, urlsplit
from .schwab_auth import AuthPlan, NEW_SERVICE, TOKEN_ENTRY

TOKEN_URL = 'https://api.schwabapi.com/v1/oauth/token'
MAX_TOKEN_BYTES = 65536

class AuthFailure(Exception):
    """Allowlisted message only; never include provider bodies or secret input."""

def validate_config(config):
    if not isinstance(config, dict) or set(config) != {'client_id','client_secret','redirect_uri','scopes'}:
        raise AuthFailure('invalid-client-config')
    if any(not isinstance(v,str) for v in config.values()):
        raise AuthFailure('invalid-client-config')
    if not config['client_id'] or any(c.isspace() for c in config['client_id']) or ':' in config['client_id']:
        raise AuthFailure('invalid-client-id')
    # V2 treats the secret as opaque/nonempty; a colon is valid in the Basic password part.
    if not config['client_secret'].strip() or any(ord(c)<32 or ord(c)==127 for c in config['client_secret']):
        raise AuthFailure('invalid-client-secret')
    try:
        u=urlsplit(config['redirect_uri']); port=u.port
    except ValueError:
        raise AuthFailure('invalid-redirect') from None
    if u.scheme != 'https' or u.hostname != '127.0.0.1' or u.username or u.password or u.query or u.fragment or port == 0:
        raise AuthFailure('registered-https-loopback-redirect-required')
    if any(c.isspace() for c in config['redirect_uri']):
        raise AuthFailure('invalid-redirect')
    if len(json.dumps(config).encode('utf-8'))>2560: raise AuthFailure('Windows-credential-size-refused')
    return AuthPlan(config['client_id'],config['redirect_uri'],config['scopes'])

def callback_code(returned, redirect_uri, state):
    try:
        actual=urlsplit(returned); expected=urlsplit(redirect_uri)
        q=parse_qs(actual.query,keep_blank_values=True,strict_parsing=True)
    except ValueError:
        raise AuthFailure('invalid-callback') from None
    if (actual.scheme,actual.netloc,actual.path or '/') != (expected.scheme,expected.netloc,expected.path or '/') or actual.fragment:
        raise AuthFailure('callback-mismatch')
    if 'error' in q or set(q)-{'code','state','session'} or len(q.get('code',[]))!=1 or not q['code'][0] or len(q.get('state',[]))!=1:
        raise AuthFailure('callback-refused')
    if not secrets.compare_digest(q['state'][0],state):
        raise AuthFailure('state-mismatch')
    return q['code'][0]

class RejectRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self,*args,**kwargs):
        raise AuthFailure('token-redirect-refused')

def token_post(config, form):
    validate_config(config)
    basic=base64.b64encode((config['client_id']+':'+config['client_secret']).encode()).decode()
    request=urllib.request.Request(TOKEN_URL,data=urlencode(form).encode(),method='POST',headers={
        'Authorization':'Basic '+basic,'Content-Type':'application/x-www-form-urlencoded','Accept':'application/json'})
    opener=urllib.request.build_opener(urllib.request.ProxyHandler({}),RejectRedirect())
    try:
        with opener.open(request,timeout=20) as response:
            raw=response.read(MAX_TOKEN_BYTES+1)
            if response.status != 200: raise AuthFailure('token-response-refused')
        if len(raw)>MAX_TOKEN_BYTES: raise AuthFailure('token-response-cap')
        return json.loads(raw)
    except AuthFailure:
        raise
    except urllib.error.HTTPError:
        raise AuthFailure('token-http-refused') from None
    except Exception:
        raise AuthFailure('token-network-or-parser-failure') from None

def normalized_token(response, now, previous=None):
    if not isinstance(response,dict) or now.tzinfo is None:
        raise AuthFailure('invalid-token-response')
    access=response.get('access_token'); refresh=response.get('refresh_token')
    if refresh is None and previous: refresh=previous.get('refresh_token')
    duration=response.get('expires_in')
    if not all(isinstance(v,str) and v and not any(c.isspace() for c in v) for v in (access,refresh)):
        raise AuthFailure('invalid-token-response')
    if not isinstance(response.get('token_type'),str) or response['token_type'].lower()!='bearer' or isinstance(duration,bool) or not isinstance(duration,(int,float)) or not math.isfinite(duration) or not 60<duration<=86400:
        raise AuthFailure('invalid-token-response')
    scope=response.get('scope')
    if scope is not None and not isinstance(scope,str): raise AuthFailure('invalid-token-response')
    return {'access_token':access,'refresh_token':refresh,'expires_at':(now+timedelta(seconds=duration)).isoformat(),
        'received_at':now.isoformat(),'scope':scope,'refresh_expiry':'unknown; provider refusal requires user reauthorization'}

def bootstrap(config, returned, state, store, post=token_post, now=None):
    plan=validate_config(config)
    code=callback_code(returned,config['redirect_uri'],state)
    token=normalized_token(post(config,plan.token_request(code=code)),now or datetime.now(timezone.utc))
    token['client_config_sha256']=config_hash(config)
    token['client_config']=config
    validate_scope(config,token)
    validate_storage_size(config,token)
    store.set_password(NEW_SERVICE,TOKEN_ENTRY,json.dumps(token))
    return {'status':'stored','expiresAt':token['expires_at'],'scope':token['scope']}

def renew(store, post=token_post, now=None):
    previous=read_owned_token(store)
    config=previous['client_config']
    plan=validate_config(config)
    refresh=previous.get('refresh_token')
    if not isinstance(refresh,str) or not refresh: raise AuthFailure('owned-refresh-unavailable')
    token=normalized_token(post(config,plan.token_request(refresh_token=refresh)),now or datetime.now(timezone.utc),previous)
    token['client_config_sha256']=config_hash(config)
    token['client_config']=config
    validate_scope(config,token)
    validate_storage_size(config,token)
    store.set_password(NEW_SERVICE,TOKEN_ENTRY,json.dumps(token))
    return {'status':'renewed','expiresAt':token['expires_at'],'scope':token['scope']}


def validate_scope(config,token):
    requested=set(config['scopes'].split())
    returned=token.get('scope')
    if requested and (returned is None or set(returned.split())!=requested):
        raise AuthFailure('scope-verification-failed')

def windows_store():
    from .windows_credentials import WindowsCredentials
    return WindowsCredentials()


def validate_storage_size(config,token):
    if any(len(json.dumps(value).encode('utf-8'))>2560 for value in (config,token)):
        raise AuthFailure('Windows-credential-size-refused')


def config_hash(config):
    return hashlib.sha256(json.dumps(config,sort_keys=True,separators=(',',':')).encode('utf-8')).hexdigest()


def read_owned_token(store):
    try:
        token=json.loads(store.get_password(NEW_SERVICE,TOKEN_ENTRY) or '{}')
        if not isinstance(token,dict):raise ValueError()
        config=token['client_config']
        validate_config(config)
        if token.get('client_config_sha256')!=config_hash(config):
            raise AuthFailure('owned-client-token-binding-mismatch')
        validate_scope(config,token)
        if not isinstance(token.get('access_token'),str) or not token['access_token']:
            raise ValueError()
        expiry=datetime.fromisoformat(token['expires_at'])
        if expiry.tzinfo is None:raise ValueError()
        return token
    except AuthFailure:raise
    except Exception:raise AuthFailure('owned-credential-invalid-or-unavailable') from None

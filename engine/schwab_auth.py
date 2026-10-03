"""Project-owned Schwab auth preparation. No credential IO/network/storage defaults."""
from dataclasses import dataclass
from urllib.parse import urlencode

NEW_SERVICE='com.tradedesk.local.schwab'
TOKEN_ENTRY='oauth_token'
@dataclass(frozen=True)
class AuthPlan:
 client_id:str
 redirect_uri:str
 scopes:str=''
 def authorization_url(self,state):
  if not self.client_id or not self.redirect_uri.startswith('https://') or not isinstance(state,str) or len(state)<16:raise ValueError('explicit client, HTTPS redirect and strong caller-provided state required')
  values=dict(response_type='code',client_id=self.client_id,redirect_uri=self.redirect_uri,state=state)
  if self.scopes:values['scope']=self.scopes
  return 'https://api.schwabapi.com/v1/oauth/authorize?'+urlencode(values)
 def token_request(self,*,code=None,refresh_token=None):
  if bool(code)==bool(refresh_token):raise ValueError('exactly one authorization code or refresh token required')
  return dict(grant_type='authorization_code',code=code,redirect_uri=self.redirect_uri) if code else dict(grant_type='refresh_token',refresh_token=refresh_token)
 def execute(self,*args,**kwargs):raise RuntimeError('Auth execution disabled; action-time credential/config/provider approval and reviewed IO required')

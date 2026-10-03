import unittest
from engine.schwab_auth import AuthPlan,NEW_SERVICE
class AuthPlanTests(unittest.TestCase):
 def test_independent_authorization_and_grant_forms(self):
  p=AuthPlan('synthetic-client','https://127.0.0.1/callback')
  self.assertEqual(p.authorization_url('synthetic-state-123'),'https://api.schwabapi.com/v1/oauth/authorize?response_type=code&client_id=synthetic-client&redirect_uri=https%3A%2F%2F127.0.0.1%2Fcallback&state=synthetic-state-123')
  self.assertEqual(p.token_request(code='synthetic-code'),dict(grant_type='authorization_code',code='synthetic-code',redirect_uri='https://127.0.0.1/callback'))
  self.assertEqual(p.token_request(refresh_token='synthetic-refresh'),dict(grant_type='refresh_token',refresh_token='synthetic-refresh'));self.assertNotIn('v2',NEW_SERVICE)
 def test_no_implicit_execution_or_ambiguous_grant(self):
  p=AuthPlan('synthetic','https://127.0.0.1/callback')
  with self.assertRaises(RuntimeError):p.execute()
  with self.assertRaises(ValueError):p.token_request(code='code',refresh_token='refresh')
  with self.assertRaises(ValueError):p.authorization_url('weak')

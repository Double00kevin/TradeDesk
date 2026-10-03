import ctypes
import unittest
from unittest.mock import Mock,patch
from engine.windows_credentials import WindowsCredentials,CREDENTIAL,CredentialFailure,target
from engine.schwab_auth import NEW_SERVICE

class CredentialsTests(unittest.TestCase):
    def backend(self):
        api=Mock()
        with patch('engine.windows_credentials.ctypes.WinDLL',return_value=api,create=True):
            store=WindowsCredentials()
        return store,api
    def test_exact_native_write_and_private_target_allowlist(self):
        store,api=self.backend();seen=[]
        def write(pointer,flags):
            row=ctypes.cast(pointer,ctypes.POINTER(CREDENTIAL)).contents
            seen.append((row.Type,row.TargetName,row.Persist,row.UserName,ctypes.string_at(row.CredentialBlob,row.CredentialBlobSize),flags));return True
        api.CredWriteW.side_effect=write
        store.set_password(NEW_SERVICE,'oauth_token','mock-only')
        self.assertEqual(seen,[(1,NEW_SERVICE+'/oauth_token',2,'oauth_token',b'mock-only',0)])
        with self.assertRaises(CredentialFailure):store.set_password(NEW_SERVICE,'oauth_token','x'*2561)
        self.assertEqual(api.CredWriteW.call_count,1)
        with self.assertRaises(CredentialFailure):target('other-service','oauth_token')
    def test_exact_native_read_and_free(self):
        store,api=self.backend();blob=(ctypes.c_ubyte*9).from_buffer_copy(b'mock-only')
        item=CREDENTIAL(CredentialBlobSize=9,CredentialBlob=blob)
        def read(name,kind,flags,out):
            self.assertEqual((name,kind,flags),(NEW_SERVICE+'/oauth_token',1,0))
            ctypes.cast(out,ctypes.POINTER(ctypes.POINTER(CREDENTIAL)))[0]=ctypes.pointer(item);return True
        api.CredReadW.side_effect=read
        self.assertEqual(store.get_password(NEW_SERVICE,'oauth_token'),'mock-only')
        api.CredFree.assert_called_once()
    def test_missing_or_failed_read_does_not_change_storage(self):
        store,api=self.backend();api.CredReadW.return_value=False
        with patch('engine.windows_credentials.ctypes.get_last_error',return_value=1168,create=True):
            self.assertIsNone(store.get_password(NEW_SERVICE,'oauth_token'))
        with patch('engine.windows_credentials.ctypes.get_last_error',return_value=5,create=True),self.assertRaises(CredentialFailure):store.get_password(NEW_SERVICE,'oauth_token')
        api.CredWriteW.assert_not_called();api.CredFree.assert_not_called()

    def test_failed_native_replacement_does_not_create_second_target(self):
        store,api=self.backend()
        def rejected(pointer,flags):
            row=ctypes.cast(pointer,ctypes.POINTER(CREDENTIAL)).contents
            self.assertEqual(row.TargetName,NEW_SERVICE+'/oauth_token')
            return False
        api.CredWriteW.side_effect=rejected
        with self.assertRaises(CredentialFailure):store.set_password(NEW_SERVICE,'oauth_token','mock-new')
        self.assertEqual(api.CredWriteW.call_count,1)

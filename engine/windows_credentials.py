"""Windows generic credentials, owned targets only; no third-party backend selection."""
import ctypes
from ctypes import wintypes
import sys
from .schwab_auth import NEW_SERVICE, TOKEN_ENTRY

class CredentialFailure(Exception):
    pass

class CREDENTIAL(ctypes.Structure):
    _fields_=[('Flags',wintypes.DWORD),('Type',wintypes.DWORD),('TargetName',wintypes.LPWSTR),
        ('Comment',wintypes.LPWSTR),('LastWritten',wintypes.FILETIME),('CredentialBlobSize',wintypes.DWORD),
        ('CredentialBlob',ctypes.POINTER(ctypes.c_ubyte)),('Persist',wintypes.DWORD),
        ('AttributeCount',wintypes.DWORD),('Attributes',ctypes.c_void_p),('TargetAlias',wintypes.LPWSTR),('UserName',wintypes.LPWSTR)]

def target(service,entry):
    if service != NEW_SERVICE or entry not in ('client_config',TOKEN_ENTRY):
        raise CredentialFailure('owned-credential-target-required')
    return service+'/'+entry

class WindowsCredentials:
    def __init__(self):
        if sys.platform!='win32': raise CredentialFailure('Windows-required')
        self.api=ctypes.WinDLL('Advapi32.dll',use_last_error=True)
        self.api.CredReadW.argtypes=[wintypes.LPCWSTR,wintypes.DWORD,wintypes.DWORD,ctypes.POINTER(ctypes.POINTER(CREDENTIAL))]
        self.api.CredReadW.restype=wintypes.BOOL
        self.api.CredWriteW.argtypes=[ctypes.POINTER(CREDENTIAL),wintypes.DWORD]
        self.api.CredWriteW.restype=wintypes.BOOL
        self.api.CredFree.argtypes=[ctypes.c_void_p]
        self.api.CredFree.restype=None
    def get_password(self,service,entry):
        name=target(service,entry);pointer=ctypes.POINTER(CREDENTIAL)()
        if not self.api.CredReadW(name,1,0,ctypes.byref(pointer)):
            if ctypes.get_last_error()==1168:return None
            raise CredentialFailure('credential-read-failed')
        try:
            item=pointer.contents
            if item.CredentialBlobSize>2560:raise CredentialFailure('credential-size-refused')
            return ctypes.string_at(item.CredentialBlob,item.CredentialBlobSize).decode('utf-8')
        finally:self.api.CredFree(pointer)
    def set_password(self,service,entry,value):
        name=target(service,entry);raw=value.encode('utf-8')
        if not 0<len(raw)<=2560:raise CredentialFailure('credential-size-refused')
        blob=(ctypes.c_ubyte*len(raw)).from_buffer_copy(raw)
        item=CREDENTIAL(Type=1,TargetName=name,CredentialBlobSize=len(raw),CredentialBlob=blob,Persist=2,UserName=entry)
        if not self.api.CredWriteW(ctypes.byref(item),0):raise CredentialFailure('credential-write-failed')

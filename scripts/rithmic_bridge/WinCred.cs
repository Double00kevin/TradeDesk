using System;
using System.Runtime.InteropServices;
using System.Text;

namespace TradeDesk.RithmicBridge {
    // Windows Credential Manager (DPAPI-protected, per Windows user). The Rithmic
    // login lives only here and inside this bridge process: it never passes
    // through the desk server, the browser, a pipe, a file or an environment
    // variable.
    public static class WinCred {
        public const string Target = "TradeDesk/Rithmic";
        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
        struct CREDENTIAL {
            public int Flags; public int Type; public string TargetName; public string Comment;
            public System.Runtime.InteropServices.ComTypes.FILETIME LastWritten;
            public int CredentialBlobSize; public IntPtr CredentialBlob; public int Persist;
            public int AttributeCount; public IntPtr Attributes; public string TargetAlias; public string UserName;
        }
        [DllImport("advapi32.dll", EntryPoint = "CredReadW", CharSet = CharSet.Unicode, SetLastError = true)]
        static extern bool CredRead(string target, int type, int flags, out IntPtr credential);
        [DllImport("advapi32.dll", EntryPoint = "CredWriteW", CharSet = CharSet.Unicode, SetLastError = true)]
        static extern bool CredWrite(ref CREDENTIAL credential, int flags);
        [DllImport("advapi32.dll", EntryPoint = "CredDeleteW", CharSet = CharSet.Unicode, SetLastError = true)]
        static extern bool CredDelete(string target, int type, int flags);
        [DllImport("advapi32.dll")]
        static extern void CredFree(IntPtr buffer);
        const int Generic = 1, PersistLocalMachine = 2;
        public static bool Supported { get { return Environment.OSVersion.Platform == PlatformID.Win32NT; } }
        public static bool Read(out string user, out string password) {
            user = null; password = null;
            if (!Supported) return false;
            IntPtr pointer;
            if (!CredRead(Target, Generic, 0, out pointer)) return false;
            try {
                var item = (CREDENTIAL)Marshal.PtrToStructure(pointer, typeof(CREDENTIAL));
                if (item.CredentialBlobSize <= 0 || item.CredentialBlobSize > 2048 || string.IsNullOrEmpty(item.UserName)) return false;
                var bytes = new byte[item.CredentialBlobSize];
                Marshal.Copy(item.CredentialBlob, bytes, 0, bytes.Length);
                user = item.UserName; password = Encoding.UTF8.GetString(bytes);
                Array.Clear(bytes, 0, bytes.Length);
                return user.Length > 0 && password.Length > 0;
            } finally { CredFree(pointer); }
        }
        public static void Write(string user, string password) {
            if (!Supported) throw new PlatformNotSupportedException("windows-credential-manager");
            byte[] bytes = Encoding.UTF8.GetBytes(password);
            IntPtr blob = Marshal.AllocHGlobal(bytes.Length);
            try {
                Marshal.Copy(bytes, 0, blob, bytes.Length);
                var item = new CREDENTIAL { Type = Generic, TargetName = Target, CredentialBlobSize = bytes.Length, CredentialBlob = blob,
                    Persist = PersistLocalMachine, UserName = user, Comment = "TradeDesk market-data login (R|Trader Pro plug-in)" };
                if (!CredWrite(ref item, 0)) throw new InvalidOperationException("credential-write-failed");
            } finally {
                for (int i = 0; i < bytes.Length; i++) Marshal.WriteByte(blob, i, 0);
                Marshal.FreeHGlobal(blob); Array.Clear(bytes, 0, bytes.Length);
            }
        }
        public static bool Delete() { return Supported && CredDelete(Target, Generic, 0); }
    }
}

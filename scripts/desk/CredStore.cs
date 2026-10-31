using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;

namespace TradeDesk.Desk {
    // TradeDesk's access to its own saved logins in Windows Credential Manager (DPAPI-protected,
    // per Windows user). Only allowlisted TradeDesk targets can be read or written.
    //
    //   TradeDesk.CredStore.exe read  <target>   → the saved value on stdout (exit 1 when absent)
    //   TradeDesk.CredStore.exe write <target>   ← the new value on stdin
    //
    // Value bytes are UTF-8 and the user name is the part after '/', the same layout the
    // project's Python engine (engine/windows_credentials.py) uses for the Schwab token.
    public static class CredStore {
        // Every target the desk may read or write: the Schwab token (server/desk/schwab.mjs) and the Alpaca API keys
        // (server/desk/alpaca.mjs ALPACA_TARGET, saved by scripts/desk/alpaca-keys.mjs). Anything else is refused (exit 2).
        // tests/desk-alpaca.test.mjs checks this list against the targets the desk code uses.
        static readonly string[] Allowed = { "com.tradedesk.local.schwab/oauth_token", "com.tradedesk.local.alpaca/api_keys" };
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
        [DllImport("advapi32.dll")]
        static extern void CredFree(IntPtr buffer);
        const int Generic = 1, PersistLocalMachine = 2, MaxBlob = 2560;

        public static int Main(string[] args) {
            try {
                if (args.Length != 2 || Array.IndexOf(Allowed, args[1]) < 0) { Console.Error.WriteLine("usage: read|write <allowlisted target>"); return 2; }
                if (args[0] == "read") return Read(args[1]);
                if (args[0] == "write") return Write(args[1]);
                return 2;
            } catch (Exception) { Console.Error.WriteLine("credential-operation-failed"); return 3; }
        }
        static int Read(string target) {
            IntPtr pointer;
            if (!CredRead(target, Generic, 0, out pointer)) return Marshal.GetLastWin32Error() == 1168 ? 1 : 3; // 1168 = not found
            try {
                var item = (CREDENTIAL)Marshal.PtrToStructure(pointer, typeof(CREDENTIAL));
                if (item.CredentialBlobSize <= 0 || item.CredentialBlobSize > MaxBlob) return 3;
                var bytes = new byte[item.CredentialBlobSize];
                Marshal.Copy(item.CredentialBlob, bytes, 0, bytes.Length);
                using (var stdout = Console.OpenStandardOutput()) stdout.Write(bytes, 0, bytes.Length);
                Array.Clear(bytes, 0, bytes.Length);
                return 0;
            } finally { CredFree(pointer); }
        }
        static int Write(string target) {
            byte[] bytes;
            using (var stdin = Console.OpenStandardInput()) using (var buffer = new MemoryStream()) {
                var chunk = new byte[4096]; int n;
                while ((n = stdin.Read(chunk, 0, chunk.Length)) > 0) { buffer.Write(chunk, 0, n); if (buffer.Length > MaxBlob) return 4; }
                bytes = buffer.ToArray();
            }
            if (bytes.Length == 0) return 4;
            IntPtr blob = Marshal.AllocHGlobal(bytes.Length);
            try {
                Marshal.Copy(bytes, 0, blob, bytes.Length);
                var item = new CREDENTIAL { Type = Generic, TargetName = target, CredentialBlobSize = bytes.Length, CredentialBlob = blob,
                    Persist = PersistLocalMachine, UserName = target.Substring(target.IndexOf('/') + 1) };
                return CredWrite(ref item, 0) ? 0 : 3;
            } finally {
                for (int i = 0; i < bytes.Length; i++) Marshal.WriteByte(blob, i, 0);
                Marshal.FreeHGlobal(blob); Array.Clear(bytes, 0, bytes.Length);
            }
        }
    }
}

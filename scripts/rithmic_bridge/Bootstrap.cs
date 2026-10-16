using System;
using System.Collections.Generic;
using System.IO;
using System.Reflection;
using System.Runtime.CompilerServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Web.Script.Serialization;

namespace TradeDesk.RithmicBridge {
    // SDK-free entry point. The SDK assembly is loaded only by Worker.dll after the
    // request and the Windows credential have been validated.
    //
    //   --stdio               run the market-data bridge (desk server owns stdin/stdout)
    //   --store-credentials   prompt for the R|Trader Pro login and save it in Windows Credential Manager
    //   --has-credentials     exit 0 when a saved login exists, 1 otherwise
    //   --forget-credentials  delete the saved login
    //   --version             print identity
    public static class Bootstrap {
        public const string AppName = "kehi:TradeDesk.RithmicBridge", AppVersion = "0.1.0";
        static readonly Regex Loopback = new Regex("^127\\.0\\.0\\.1:([0-9]{1,5})$");
        public static string ReadLineBounded(TextReader input, int max) {
            var b = new StringBuilder(); int c;
            while ((c = input.Read()) != -1 && c != '\n') { if (b.Length >= max) throw new ArgumentException("ipc-limit"); if (c != '\r') b.Append((char)c); }
            if (c == -1 && b.Length == 0) return null; return b.ToString();
        }
        public static int Main(string[] args) {
            try {
                if (args.Length == 1 && args[0] == "--version") { Console.WriteLine(AppName + " " + AppVersion); return 0; }
                if (args.Length == 1 && args[0] == "--has-credentials") { string u, p; bool ok = WinCred.Read(out u, out p); u = null; p = null; return ok ? 0 : 1; }
                if (args.Length == 1 && args[0] == "--forget-credentials") { WinCred.Delete(); Console.WriteLine("Saved TradeDesk market-data login removed."); return 0; }
                if (args.Length == 1 && args[0] == "--store-credentials") return StoreCredentials();
                if (args.Length != 1 || args[0] != "--stdio" || !Console.IsInputRedirected || !Console.IsOutputRedirected) return 2;
                Console.InputEncoding = new UTF8Encoding(false);
                var json = new JavaScriptSerializer { MaxJsonLength = 65536, RecursionLimit = 8 };
                var request = json.Deserialize<Dictionary<string, object>>(ReadLineBounded(Console.In, 65536));
                if (Convert.ToInt32(request["v"]) != 2) return Refuse("request-version");
                BridgeConfig config = BridgeConfig.Parse((string)request["config"]);
                long epoch = Convert.ToInt64(request["epoch"]);
                string md = (string)request["md"], ih = (string)request["ih"];
                if (epoch < 1 || !Loopback.IsMatch(md) || !Loopback.IsMatch(ih)) return Refuse("request-contract");
                string user, password;
                if (!WinCred.Read(out user, out password)) return Refuse("credentials-missing");
                return Invoke(config, user, password, epoch, md, ih);
            } catch (Exception) { return Refuse("bootstrap-refused"); }
        }
        static int Refuse(string reason) {
            try { Console.Out.WriteLine(new Line("S").Str("stopped").Str(reason).Null().ToString()); Console.Out.Flush(); } catch { }
            return reason == "credentials-missing" ? 3 : 2;
        }
        [MethodImpl(MethodImplOptions.NoInlining)]
        static int Invoke(BridgeConfig config, string user, string password, long epoch, string md, string ih) {
            var path = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "TradeDesk.RithmicBridge.Worker.dll");
            var type = Assembly.LoadFrom(path).GetType("TradeDesk.RithmicBridge.Worker", true);
            return (int)type.GetMethod("Run").Invoke(null, new object[] { config, user, password, epoch, md, ih });
        }
        static int StoreCredentials() {
            if (!WinCred.Supported) { Console.WriteLine("Windows Credential Manager is required."); return 2; }
            Console.WriteLine("TradeDesk market data uses your running R|Trader Pro (Allow Plug-ins).");
            Console.WriteLine("Enter the same login you use in R|Trader Pro. It is saved only in Windows Credential Manager");
            Console.WriteLine("(target '" + WinCred.Target + "') for this Windows user and read only by this bridge.");
            Console.Write("R|Trader Pro username: ");
            string user = Console.ReadLine();
            if (user == null || (user = user.Trim()).Length < 1 || user.Length > 256) { Console.WriteLine("Cancelled."); return 2; }
            string password = ReadSecret("R|Trader Pro password: ");
            if (password.Length < 1 || password.Length > 256) { Console.WriteLine("Cancelled."); return 2; }
            WinCred.Write(user, password); password = null;
            Console.WriteLine("Saved. Use 'TradeDesk.cmd forget-login' to remove it.");
            return 0;
        }
        static string ReadSecret(string prompt) {
            Console.Write(prompt);
            var b = new StringBuilder();
            while (true) {
                ConsoleKeyInfo key = Console.ReadKey(true);
                if (key.Key == ConsoleKey.Enter) break;
                if (key.Key == ConsoleKey.Backspace) { if (b.Length > 0) { b.Length--; Console.Write("\b \b"); } continue; }
                if (key.Key == ConsoleKey.Escape) { b.Length = 0; break; }
                if (!char.IsControl(key.KeyChar) && b.Length < 256) { b.Append(key.KeyChar); Console.Write('*'); }
            }
            Console.WriteLine();
            return b.ToString();
        }
    }
}

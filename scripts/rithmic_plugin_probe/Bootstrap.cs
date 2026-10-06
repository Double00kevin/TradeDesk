using System;
using System.IO;
using System.Reflection;
using System.Runtime.CompilerServices;
using System.Text;
using System.Threading;

namespace TradeDesk.PluginProbe
{
    // Compiled without any SDK or worker reference. CLR cannot resolve SDK types
    // while validating configuration, disclosing destinations or confirming.
    class Bootstrap
    {
        static string HiddenInput(string label)
        {
            if (Console.IsInputRedirected) throw new InvalidOperationException();
            Console.Write(label);
            var buffer = new StringBuilder();
            try
            {
                while (true)
                {
                    ConsoleKeyInfo key = Console.ReadKey(true);
                    if (key.Key == ConsoleKey.Enter) break;
                    if (key.Key == ConsoleKey.Escape) throw new OperationCanceledException();
                    if (key.Key == ConsoleKey.Backspace) { if (buffer.Length > 0) buffer.Length--; }
                    else if (!char.IsControl(key.KeyChar))
                    { if (buffer.Length >= 256) throw new InvalidOperationException(); buffer.Append(key.KeyChar); }
                }
                Console.WriteLine();
                if (buffer.Length == 0) throw new InvalidOperationException();
                return buffer.ToString();
            }
            finally { for (int i = 0; i < buffer.Length; i++) buffer[i] = '\0'; buffer.Clear(); }
        }
        [MethodImpl(MethodImplOptions.NoInlining)]
        static int InvokeWorker(string path, ProbeConfig config, string user, string password)
        {
            Assembly worker = Assembly.LoadFrom(path);
            MethodInfo method = worker.GetType("TradeDesk.PluginProbe.SdkProbe", true).GetMethod("Run");
            return (int)method.Invoke(null, new object[] { config, user, password });
        }
        static int Main(string[] args)
        {
            if (args.Length != 2 || (args[0] != "--execute" && args[0] != "--plan"))
            { Console.WriteLine("Use --plan public-config or separately authorized --execute public-config."); return 2; }
            ProbeConfig config;
            try { config = ProbeConfig.Read(args[1]); }
            catch { Console.WriteLine("Configuration invalid or unresolved; no worker/SDK loaded, no credentials requested."); return 2; }
            Console.WriteLine(config.Disclosure());
            if (args[0] == "--plan") return 0;
            string workerPath = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "TradeDesk.PluginProbe.Worker.dll");
            if (!File.Exists(workerPath) || !File.Exists(Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "rapiplus.dll")))
            { Console.WriteLine("Reviewed worker/SDK files missing; no assembly loaded or credentials requested."); return 2; }
            Console.WriteLine("Finite prints/BBO only. SDK may reconnect and use administrative endpoints.");
            Console.WriteLine("Confirm only after separately authorizing this run and destinations. Type RUN, or cancel:");
            if (Console.IsInputRedirected || Console.ReadLine() != "RUN") return 2;
            string user = null, password = null;
            try
            {
                user = HiddenInput("Host MD username (hidden): ");
                password = HiddenInput("Host MD password (hidden; Esc cancels): ");
                // Bound worker/SDK loading as well as constructor/login/cleanup.
                using (var deadline = new Timer(delegate { Console.WriteLine("Hard process deadline reached; cleanup unverified."); Environment.Exit(3); }, null, 80000, Timeout.Infinite))
                    return InvokeWorker(workerPath, config, user, password);
            }
            catch { Console.WriteLine("Handoff cancelled or worker failed; SDK cleanup may be unverified."); return 2; }
            finally { user = null; password = null; }
        }
    }
}

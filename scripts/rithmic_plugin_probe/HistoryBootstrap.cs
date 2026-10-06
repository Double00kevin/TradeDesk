using System;
using System.IO;
using System.Reflection;
using System.Runtime.CompilerServices;
using System.Text;
using System.Threading;

namespace TradeDesk.PluginProbe
{
    // Separate SDK-free executable. Existing prints/BBO bootstrap and binaries are preserved.
    class HistoryBootstrap
    {
        static string HiddenInput(string label)
        {
            if (Console.IsInputRedirected) throw new InvalidOperationException();
            Console.Write(label); var buffer = new StringBuilder();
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
                Console.WriteLine(); if (buffer.Length == 0) throw new InvalidOperationException(); return buffer.ToString();
            }
            finally { for (int i = 0; i < buffer.Length; i++) buffer[i] = '\0'; buffer.Clear(); }
        }
        [MethodImpl(MethodImplOptions.NoInlining)]
        static int InvokeWorker(string path, ProbeConfig config, HistoryWindow window, string user, string password)
        {
            Assembly worker = Assembly.LoadFrom(path);
            MethodInfo method = worker.GetType("TradeDesk.PluginProbe.HistoryWorker", true).GetMethod("Run");
            return (int)method.Invoke(null, new object[] { config, window, user, password });
        }
        static int Main(string[] args)
        {
            if (args.Length != 2 || (args[0] != "--history-plan" && args[0] != "--history-execute"))
            { Console.WriteLine("Use --history-plan public-config or separately authorized --history-execute public-config."); return 2; }
            ProbeConfig config; HistoryWindow window;
            try
            {
                config = ProbeConfig.Read(args[1]);
                if (config.Values["Exchange"] != "CME" || config.Values["Symbol"] != "NQZ6") throw new ArgumentException();
                window = new HistoryWindow(DateTimeOffset.UtcNow);
            }
            catch { Console.WriteLine("History configuration invalid/unresolved; no worker/SDK loaded or credentials requested."); return 2; }
            Console.WriteLine(window.Disclosure(config));
            if (args[0] == "--history-plan") return 0;
            string workerPath = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "TradeDesk.PluginHistory.Worker.dll");
            if (!File.Exists(workerPath) || !File.Exists(Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "rapiplus.dll")))
            { Console.WriteLine("Reviewed history worker/SDK missing; no assembly loaded or credentials requested."); return 2; }
            Console.WriteLine("One request only; 15s login, 30s replay, 128 callbacks/8KiB normalized cap, 60s process deadline after password.");
            Console.WriteLine("Authorize this displayed fixed range/destinations and local host credential transmission. Type RUN, or cancel:");
            if (Console.IsInputRedirected || Console.ReadLine() != "RUN") return 2;
            string user = null, password = null;
            try
            {
                user = HiddenInput("Host MD username for local history (hidden): ");
                password = HiddenInput("Host MD password for local history (hidden; Esc cancels): ");
                window.ValidateAt(DateTimeOffset.UtcNow); // No recomputation after disclosure or stale/future fallback.
                using (var deadline = new Timer(delegate { Console.WriteLine("History hard process deadline reached; cleanup unverified."); Environment.Exit(3); }, null, 60000, Timeout.Infinite))
                    return InvokeWorker(workerPath, config, window, user, password);
            }
            catch { Console.WriteLine("History handoff/window/worker failed; cleanup may be unverified; no automatic retry."); return 2; }
            finally { user = null; password = null; }
        }
    }
}

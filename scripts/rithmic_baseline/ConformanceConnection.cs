using System;
using System.Reflection;
using System.Text;
using System.Threading;
using com.omnesys.rapi;

[assembly: AssemblyVersion("0.1.0.0")]
[assembly: AssemblyFileVersion("0.1.0.0")]

namespace TradeDesk.ConformanceConnection {
    // Reports only public enum/code fields, never AlertInfo.Message/Dump or accounts.
    internal sealed class Observation {
        internal bool Confirmed { get; private set; }
        internal void Alert(bool admin, string type, string connection, int code) {
            lock (this) {
                Console.WriteLine("{0:O} {1} AlertType={2} ConnectionId={3} RpCode={4}",
                    DateTime.UtcNow, admin ? "ADMIN" : "SESSION", type, connection, code);
                if (!admin && connection == "TradingSystem" && type == "LoginComplete" && code == 0) {
                    Confirmed = true;
                    Console.WriteLine("TS LOGIN COMPLETE: connected for RAPI observation; conformance approval remains pending. Notify RAPI yourself while this session stays connected. Ctrl+C stops it.");
                } else if (((admin || connection == "TradingSystem") &&
                    (type == "ConnectionBroken" || type == "ConnectionClosed" || type == "LoginFailed")) ||
                    (connection == "TradingSystem" &&
                    (type == "ConnectionOpened" || type == "QuietHeartbeat" || type == "LoginComplete")) ||
                    type == "ForcedLogout") {
                    Confirmed = false;
                    Console.WriteLine("TS CONNECTION NOT CONFIRMED: broken/closed/failed/recovering or uncertain; do not describe this as a connected observation session. SDK may recover internally; a fresh TS LoginComplete is required. No application retry.");
                }
            }
        }
    }
    internal sealed class SessionCallbacks : RCallbacks {
        readonly Observation observation;
        internal SessionCallbacks(Observation value) { observation = value; }
        public override void Alert(AlertInfo info) {
            observation.Alert(false, info.AlertType.ToString(), info.ConnectionId.ToString(), info.RpCode);
        }
        // No subscriptions, account selection, order requests or callback dumps.
    }
    internal sealed class AdministrativeCallbacks : AdmCallbacks {
        readonly Observation observation;
        internal AdministrativeCallbacks(Observation value) { observation = value; }
        public override void Alert(AlertInfo info) {
            observation.Alert(true, info.AlertType.ToString(), info.ConnectionId.ToString(), info.RpCode);
        }
    }
    internal static class Program {
        static string ReadPrivate(string label) {
            Console.Write(label);
            var value = new StringBuilder();
            while (true) {
                ConsoleKeyInfo key = Console.ReadKey(true);
                if (key.Key == ConsoleKey.Enter) { Console.WriteLine(); break; }
                if (key.Key == ConsoleKey.Backspace) { if (value.Length > 0) value.Length--; }
                else if (!char.IsControl(key.KeyChar)) value.Append(key.KeyChar);
            }
            string result = value.ToString();
            value.Clear();
            if (result.Length == 0) throw new InvalidOperationException();
            return result;
        }
        internal static REngineParams Parameters(Observation observation) {
            // Exact supplied .NET Rithmic Test / Orangeburg parameters; no env mutation.
            return new REngineParams {
                AppName = "kehi:TradeDesk.RithmicBridge", AppVersion = "0.1.0",
                AdmCallbacks = new AdministrativeCallbacks(observation),
                DomainName = "rithmic_uat_dmz_domain",
                DmnSrvrAddr = "rituz00100.00.rithmic.com:65000~rituz00100.00.rithmic.net:65000~rituz00100.00.theomne.net:65000~rituz00100.00.theomne.com:65000",
                LicSrvrAddr = "rituz00100.00.rithmic.com:56000~rituz00100.00.rithmic.net:56000~rituz00100.00.theomne.net:56000~rituz00100.00.theomne.com:56000",
                LocBrokAddr = "rituz00100.00.rithmic.com:64100",
                LoggerAddr = "rituz00100.00.rithmic.com:45454~rituz00100.00.rithmic.net:45454~rituz00100.00.theomne.net:45454~rituz00100.00.theomne.com:45454",
                LogFilePath = "conformance.log"
            };
        }
        internal static void Login(REngine engine, SessionCallbacks callbacks, string user, string password) {
            // SDK login docs: omit optional MD/PnL/IH; TS uses default environment.
            engine.login(callbacks, "", "", "", "", "", user, password, "login_agent_opc", "", "", "", "", "");
        }
        public static int Main(string[] args) {
            if (args.Length != 1 || args[0] != "--connect") {
                Console.WriteLine("Connection-only Rithmic Test / Orangeburg: kehi:TradeDesk.RithmicBridge / 0.1.0.");
                Console.WriteLine("No SDK construction in this help path. --connect requires separate approval; no market-data subscriptions or order calls.");
                return 0;
            }
            if (Console.IsInputRedirected) { Console.WriteLine("Interactive console required; no credentials read and no SDK construction."); return 2; }
            Console.WriteLine("Sensitive SDK logs may include inherited environment secrets and session/account details. Credentials are entered without echo and never passed in process arguments; managed memory and SDK logging are not secrecy guarantees.");
            string user = null, password = null;
            REngine engine = null;
            var observation = new Observation();
            var callbacks = new SessionCallbacks(observation);
            var stop = new ManualResetEvent(false);
            ConsoleCancelEventHandler stopHandler = delegate(object sender, ConsoleCancelEventArgs e) { e.Cancel = true; stop.Set(); };
            bool handlerInstalled = false;
            int result = 0;
            try {
                user = ReadPrivate("Test trader login id (hidden): ");
                password = ReadPrivate("Test password (hidden): ");
                Console.CancelKeyPress += stopHandler; handlerInstalled = true;
                Console.WriteLine("CONNECTING: TradingSystem only, login_agent_opc. Wait for SESSION TradingSystem LoginComplete; no MD login is requested. Ctrl+C stops; no deadline.");
                engine = new REngine(Parameters(observation));
                if (!stop.WaitOne(0)) Login(engine, callbacks, user, password);
                user = null; password = null;
                stop.WaitOne(); // Stay available for vendor observation until operator stops.
                Console.WriteLine("OPERATOR STOP: requesting logout then shutdown.");
            } catch {
                result = 2;
                Console.WriteLine("CONNECTION ATTEMPT FAILED: exception detail withheld to protect secrets; not confirmed connected. Retain raw logs locally for separately approved review.");
            } finally {
                user = null; password = null;
                if (engine != null) {
                    try { engine.logout(); Console.WriteLine("logout() returned."); } catch { result = 2; Console.WriteLine("logout() failed; provider logout unconfirmed."); }
                    try { engine.shutdown(); Console.WriteLine("shutdown() returned; this is local return evidence, not provider-side logout confirmation."); } catch { result = 2; Console.WriteLine("shutdown() failed; cleanup incomplete."); }
                }
                if (handlerInstalled) Console.CancelKeyPress -= stopHandler;
                // Leave stop handle alive until process exit: a concurrent console handler may hold it.
            }
            return result;
        }
    }
}

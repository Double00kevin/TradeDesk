using System;
using System.Diagnostics;
using System.Threading;
using com.omnesys.rapi;

namespace TradeDesk.PluginProbe
{
    sealed class HistoryCallbacks : RCallbacks
    {
        internal readonly HistoryAudit Audit;
        internal readonly object Context = new object();
        internal DateTimeOffset? FirstBarReceipt, TerminalReceipt;
        private readonly Stopwatch loginClock, requestClock;
        internal HistoryCallbacks(HistoryWindow window, ProbeConfig config, Stopwatch clock, Stopwatch replayClock)
        { Audit = new HistoryAudit(window, config.Values["Exchange"], config.Values["Symbol"]); loginClock = clock; requestClock = replayClock; }
        public override void Alert(AlertInfo info)
        {
            double arrived = loginClock.Elapsed.TotalSeconds;
            lock (Audit.Gate)
            {
                if (info.AlertType == AlertType.LoginComplete && info.ConnectionId == ConnectionId.History) Audit.CompleteLogin(arrived);
                else if (info.AlertType == AlertType.LoginFailed) Audit.Stop("history-login-rejected");
                else if (info.AlertType == AlertType.ForcedLogout) Audit.Stop("history-forced-logout");
                else if (info.AlertType == AlertType.ConnectionBroken) Audit.Stop("history-connection-broken");
                else if (info.AlertType == AlertType.ConnectionClosed) Audit.Stop("history-connection-closed");
                else if (info.AlertType == AlertType.ServiceError || info.AlertType == AlertType.ShutdownSignal) Audit.Stop("history-service-error");
            }
        }
        public override void Bar(BarInfo info)
        {
            DateTimeOffset receipt = DateTimeOffset.UtcNow;
            double requestElapsed = requestClock.Elapsed.TotalSeconds;
            try
            {
                Audit.Window.ValidateAt(receipt);
                // Copy only bounded scalar market fields. Never traverse profile collections or dump SDK objects.
                var row = new HistoryRow { Exchange = info.Exchange, Symbol = info.Symbol, IsMinute = info.Type == BarType.Minute,
                    Minutes = info.SpecifiedMinutes, CustomSession = info.CustomSession,
                    StartSeconds = info.StartSsboe, StartUsecs = info.StartUsecs, EndSeconds = info.EndSsboe, EndUsecs = info.EndUsecs,
                    Open = info.OpenPrice, High = info.HighPrice, Low = info.LowPrice, Close = info.ClosePrice, Volume = info.Volume, Trades = info.NumTrades };
                lock (Audit.Gate)
                {
                    if (Audit.Accept(row, object.ReferenceEquals(info.Context, Context), requestElapsed) && !FirstBarReceipt.HasValue) FirstBarReceipt = receipt;
                }
            }
            catch { Audit.Stop("history-callback-error"); }
        }
        public override void BarReplay(BarReplayInfo info)
        {
            DateTimeOffset receipt = DateTimeOffset.UtcNow;
            double requestElapsed = requestClock.Elapsed.TotalSeconds;
            try
            {
                Audit.Window.ValidateAt(receipt);
                var terminal = new HistoryTerminal { Exchange = info.Exchange, Symbol = info.Symbol, IsMinute = info.Type == BarType.Minute,
                    Minutes = info.SpecifiedMinutes, CustomSession = info.CustomSession, Profile = info.VolumeProfile,
                    StartSeconds = info.StartSsboe, EndSeconds = info.EndSsboe, StartUsecs = info.StartUsecs, EndUsecs = info.EndUsecs, RpCode = info.RpCode };
                lock (Audit.Gate)
                {
                    Audit.Complete(terminal, object.ReferenceEquals(info.Context, Context), requestElapsed);
                    if (!TerminalReceipt.HasValue && Audit.RpCode.HasValue) TerminalReceipt = receipt;
                }
            }
            catch { Audit.Stop("history-callback-error"); }
        }
    }
    sealed class HistoryAdministration : AdmCallbacks
    {
        private readonly HistoryAudit audit;
        internal HistoryAdministration(HistoryAudit value) { audit = value; }
        public override void Alert(AlertInfo info)
        {
            if (info.AlertType == AlertType.ServiceError || info.AlertType == AlertType.LoginFailed ||
                info.AlertType == AlertType.ForcedLogout || info.AlertType == AlertType.ShutdownSignal) audit.Stop("history-administrative-error");
        }
    }
    public static class HistoryWorker
    {
        public static int Run(ProbeConfig config, HistoryWindow window, string user, string password)
        {
            DateTimeOffset loginStartUtc = DateTimeOffset.UtcNow;
            window.ValidateAt(loginStartUtc);
            var loginClock = Stopwatch.StartNew(); var requestClock = new Stopwatch();
            var callbacks = new HistoryCallbacks(window, config, loginClock, requestClock);
            REngine engine = null; bool cleanupFailed = false; DateTimeOffset? requestIssuedUtc = null;
            ConsoleCancelEventHandler cancel = delegate(object sender, ConsoleCancelEventArgs e) { e.Cancel = true; callbacks.Audit.Stop("history-operator-cancel"); };
            Console.CancelKeyPress += cancel;
            try
            {
                Environment.SetEnvironmentVariable("RAPI_MD_ENCODING", "4"); Environment.SetEnvironmentVariable("RAPI_IH_ENCODING", "4");
                var parameters = new REngineParams { AppName = ProbeConfig.AppName, AppVersion = ProbeConfig.AppVersion,
                    AdmCallbacks = new HistoryAdministration(callbacks.Audit), DmnSrvrAddr = config.Values["DmnSrvrAddr"],
                    DomainName = config.Values["DomainName"], LicSrvrAddr = config.Values["LicSrvrAddr"],
                    LocBrokAddr = config.Values["LocBrokAddr"], LoggerAddr = config.Values["LoggerAddr"], LogFilePath = null, UseTraceSource = false };
                lock (callbacks.Audit.Gate) if (callbacks.Audit.StopReason != null) throw new OperationCanceledException();
                Console.WriteLine("History stage: constructing SDK; fixed range already disclosed.");
                engine = new REngine(parameters);
                lock (callbacks.Audit.Gate)
                {
                    if (!callbacks.Audit.Tick(loginClock.Elapsed.TotalSeconds, 0)) throw new OperationCanceledException();
                    // IH only. MD(4), TS(4), PnL(1) fields omitted; IH env/user/password/point follows.
                    Console.WriteLine("History stage: local IH login requested.");
                    engine.login(callbacks, string.Empty, string.Empty, string.Empty, string.Empty,
                        string.Empty, string.Empty, string.Empty, string.Empty, string.Empty,
                        string.Empty, user, password, "127.0.0.1:3012");
                }
                user = null; password = null;
                while (true)
                {
                    lock (callbacks.Audit.Gate) if (!callbacks.Audit.Tick(loginClock.Elapsed.TotalSeconds, requestClock.Elapsed.TotalSeconds)) break;
                    callbacks.Audit.AdmitRequest(delegate {
                        // This runs once, only after an on-time History LoginComplete, serialized with terminal stops.
                        var request = new ReplayBarParams { Exchange = config.Values["Exchange"], Symbol = config.Values["Symbol"],
                            Type = BarType.Minute, SpecifiedMinutes = 1, Profile = false, CustomSession = false,
                            StartSsboe = window.StartSeconds, EndSsboe = window.RequestEndSeconds, StartUsecs = 0, EndUsecs = 0, Context = callbacks.Context };
                        requestIssuedUtc = DateTimeOffset.UtcNow; window.ValidateAt(requestIssuedUtc.Value); requestClock.Start();
                        Console.WriteLine("History stage: one replayBars request admitted; awaiting BarReplay.");
                        engine.replayBars(request);
                    });
                    Thread.Sleep(20);
                }
            }
            catch { callbacks.Audit.Stop("history-sdk-error"); }
            finally
            {
                user = null; password = null;
                Console.WriteLine("History stage: cleanup.");
                if (engine != null)
                {
                    try { engine.logout(); } catch { cleanupFailed = true; }
                    try { engine.shutdown(); } catch { cleanupFailed = true; }
                }
                Console.CancelKeyPress -= cancel;
            }
            lock (callbacks.Audit.Gate)
            {
                Console.WriteLine("Login start UTC: " + loginStartUtc.ToString("o") + "; request issued UTC: " +
                    (requestIssuedUtc.HasValue ? requestIssuedUtc.Value.ToString("o") : "unavailable"));
                Console.WriteLine("First accepted bar receipt UTC: " + (callbacks.FirstBarReceipt.HasValue ? callbacks.FirstBarReceipt.Value.ToString("o") : "unavailable") +
                    "; terminal receipt UTC: " + (callbacks.TerminalReceipt.HasValue ? callbacks.TerminalReceipt.Value.ToString("o") : "unavailable"));
                Console.WriteLine(callbacks.Audit.Summary() + "; cleanup calls: " + (cleanupFailed ? "incomplete" : "returned"));
                Console.WriteLine(callbacks.Audit.Observed ? "Pre-existing minute-bar history observed; missing slots may be sparse trading/session breaks. Bar finality/full-session coverage unverified." :
                    "History inconclusive or rejected; no automatic retry/range expansion. Bar finality/full-session coverage unverified.");
                return callbacks.Audit.Observed && !cleanupFailed ? 0 : 2;
            }
        }
    }
}

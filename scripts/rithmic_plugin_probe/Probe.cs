using System;
using System.Diagnostics;
using System.Text;
using System.Threading;
using com.omnesys.rapi;

namespace TradeDesk.PluginProbe
{
    // Prepared from documented signatures, not compiled or run against the SDK.
    sealed class Observation : RCallbacks
    {
        internal object Gate { get { return Policy.Gate; } }
        internal readonly FinitePolicy Policy = new FinitePolicy();
        internal bool LoggedIn { get { return Policy.LoginCompletedAt.HasValue; } }
        internal long Prints, Bids, Asks;
        private readonly string exchange, symbol;
        private readonly Stopwatch loginClock;
        internal Observation(string selectedExchange, string selectedSymbol, Stopwatch clock)
        { exchange = selectedExchange; symbol = selectedSymbol; loginClock = clock; }
        private bool Matches(string observedExchange, string observedSymbol)
        { return observedExchange == exchange && observedSymbol == symbol; }
        public override void Alert(AlertInfo info)
        {
            double arrivedAt = loginClock.Elapsed.TotalSeconds;
            lock (Gate)
            {
                if (info.AlertType == AlertType.ForcedLogout) Policy.Stop("forced-logout");
                else if (info.AlertType == AlertType.LoginFailed) Policy.Stop("login-rejected");
                else if (info.AlertType == AlertType.ConnectionBroken) Policy.Stop("connection-broken");
                else if (info.AlertType == AlertType.ServiceError) Policy.Stop("service-error");
                else if (info.AlertType == AlertType.ShutdownSignal) Policy.Stop("shutdown-signal");
                else if (info.AlertType == AlertType.ConnectionClosed) Policy.Stop("connection-closed");
                else if (info.AlertType == AlertType.LoginComplete && info.ConnectionId == ConnectionId.MarketData)
                    Policy.CompleteLogin(arrivedAt);
            }
        }
        public override void TradePrint(TradeInfo info)
        { lock (Gate) { if (Matches(info.Exchange, info.Symbol) && info.CallbackType == CallbackType.Update && Policy.AcceptEvent()) Prints++; } }
        public override void BestBidQuote(BidInfo info)
        { lock (Gate) { if (Matches(info.Exchange, info.Symbol) && Policy.AcceptEvent()) Bids++; } }
        public override void BestAskQuote(AskInfo info)
        { lock (Gate) { if (Matches(info.Exchange, info.Symbol) && Policy.AcceptEvent()) Asks++; } }
        public override void BestBidAskQuote(BidInfo bid, AskInfo ask)
        { lock (Gate) { if (Matches(bid.Exchange, bid.Symbol) && Matches(ask.Exchange, ask.Symbol) && Policy.AcceptEvent()) { Bids++; Asks++; } } }
    }
    sealed class Administration : AdmCallbacks
    {
        private readonly Observation observation;
        internal Administration(Observation value) { observation = value; }
        public override void Alert(AlertInfo info)
        {
            // Never print SDK messages, usernames or Dump() contents.
            if (info.AlertType == AlertType.ServiceError || info.AlertType == AlertType.LoginFailed ||
                info.AlertType == AlertType.ForcedLogout || info.AlertType == AlertType.ShutdownSignal)
                lock (observation.Gate) observation.Policy.Stop("administrative-error");
        }
    }
    public static class SdkProbe
    {
        public static int Run(ProbeConfig config, string user, string password)
        {
            var loginClock = Stopwatch.StartNew();
            var observation = new Observation(config.Values["Exchange"], config.Values["Symbol"], loginClock);
            REngine engine = null;
            bool subscribed = false, cleanupFailed = false;
            // Includes construction/login/observation/cleanup. No daemon remains after deadline.
            using (var deadline = new Timer(delegate { Console.WriteLine("Hard process deadline reached; cleanup unverified."); Environment.Exit(3); }, null, 80000, Timeout.Infinite))
            {
                Console.CancelKeyPress += delegate(object sender, ConsoleCancelEventArgs e)
                { e.Cancel = true; lock (observation.Gate) observation.Policy.Stop("operator-cancel"); };
                try
                {
                    Environment.SetEnvironmentVariable("RAPI_MD_ENCODING", "4");
                    Environment.SetEnvironmentVariable("RAPI_IH_ENCODING", "4");
                    var parameters = new REngineParams {
                        AppName = ProbeConfig.AppName, AppVersion = ProbeConfig.AppVersion,
                        AdmCallbacks = new Administration(observation),
                        DmnSrvrAddr = config.Values["DmnSrvrAddr"], DomainName = config.Values["DomainName"],
                        LicSrvrAddr = config.Values["LicSrvrAddr"], LocBrokAddr = config.Values["LocBrokAddr"],
                        LoggerAddr = config.Values["LoggerAddr"], LogFilePath = null, UseTraceSource = false
                    };
                    lock (observation.Gate)
                        if (observation.Policy.StopReason != null) throw new OperationCanceledException();
                    engine = new REngine(parameters);
                    lock (observation.Gate)
                        if (!observation.Policy.Tick(loginClock.Elapsed.TotalSeconds, 0)) throw new OperationCanceledException();
                    // SDK docs order: MD env/user/password/point; TS env/user/password/point;
                    // PnL point; history env/user/password/point. No repository login.
                    engine.login(observation, string.Empty, user, password, ProbeConfig.MdEndpoint,
                        string.Empty, string.Empty, string.Empty, string.Empty, string.Empty,
                        string.Empty, string.Empty, string.Empty, string.Empty);
                    user = null; password = null; // SDK may retain managed strings until shutdown; no zeroization claim.
                    var observationClock = new Stopwatch();
                    while (true)
                    {
                        bool ready;
                        lock (observation.Gate)
                        {
                            ready = observation.LoggedIn;
                            if (!observation.Policy.Tick(loginClock.Elapsed.TotalSeconds, observationClock.Elapsed.TotalSeconds)) break;
                        }
                        if (ready && !subscribed)
                        {
                            observation.Policy.AdmitSubscription(delegate {
                                subscribed = true; // Cleanup even if the admitted SDK call throws.
                                engine.subscribe(config.Values["Exchange"], config.Values["Symbol"],
                                    SubscriptionFlags.Prints | SubscriptionFlags.Best, null);
                                observationClock.Start();
                            });
                        }
                        Thread.Sleep(20);
                    }
                }
                catch { lock (observation.Gate) observation.Policy.Stop("sdk-or-callback-error"); }
                finally
                {
                    user = null; password = null;
                    if (engine != null)
                    {
                        if (subscribed) try { engine.unsubscribe(config.Values["Exchange"], config.Values["Symbol"]); } catch { cleanupFailed = true; }
                        try { engine.logout(); } catch { cleanupFailed = true; }
                        try { engine.shutdown(); } catch { cleanupFailed = true; }
                    }
                }
                lock (observation.Gate)
                {
                    Console.WriteLine("Stop: " + observation.Policy.StopReason + "; accepted callbacks: " + observation.Policy.Events +
                        "; prints: " + observation.Prints + "; bid callbacks: " + observation.Bids + "; ask callbacks: " + observation.Asks +
                        "; cleanup calls: " + (cleanupFailed ? "incomplete" : "returned"));
                    bool observed = observation.Prints > 0 && observation.Bids > 0 && observation.Asks > 0;
                    Console.WriteLine(observed ? "Observed prints and both BBO sides; freshness/session/entitlement completeness unverified." :
                        "Inconclusive: prints and both BBO sides not all observed.");
                    return observed && !cleanupFailed && observation.Policy.StopReason == "observation-complete" ? 0 : 2;
                }
            }
        }
    }
}

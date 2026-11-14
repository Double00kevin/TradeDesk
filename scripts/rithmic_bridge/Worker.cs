using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Collections.ObjectModel;
using System.Diagnostics;
using System.Threading;
using System.Web.Script.Serialization;
using com.omnesys.rapi;

namespace TradeDesk.RithmicBridge {
    // Request context handed to the SDK and returned in callbacks.
    public sealed class Ctx {
        public readonly long Id; public readonly string Kind, Key;
        public Ctx(long id, string kind, string key) { Id = id; Kind = kind; Key = key; }
    }
    sealed class Sub { public string Exchange, Symbol; public bool Depth, Mbo, DepthLive, MboLive; public Ctx Context; }

    // When the market-data session needs its subscriptions re-established and fresh book images requested (Resubscribe).
    // Driven by the re-login itself: a LoginComplete on the market-data connection after the first one, set from the SDK's
    // callback thread, consumed by the main loop. Before November 2026 the loop re-subscribed only if it happened to see the
    // connection down (Md false) on one of its turns; six recorded re-logins (November 1, 5, 6 and 7) were never seen that
    // way, so no image was requested and the desk's books stayed empty for hours (docs/handoff/2026-11-07-fix-rithmic-relogin-books.md).
    // A disconnection the loop does see still counts, so nothing that re-subscribed before stops doing so.
    sealed class MdRecovery {
        int relogins; bool down;
        // SDK callback thread: the market-data connection logged in again.
        public void LoggedInAgain() { Interlocked.Exchange(ref relogins, 1); }
        // Main loop, once a turn, with the market-data state it read: true once per recovery, when the connection is up
        // and it logged in again or was seen down since the last Resubscribe. Several re-logins before a turn are one.
        // Best effort against a new break right after the read: that Resubscribe may fail, and the next re-login asks again.
        public bool Due(bool md) {
            if (!md) { down = true; return false; }
            bool relogin = Interlocked.Exchange(ref relogins, 0) == 1;
            if (!relogin && !down) return false;
            down = false; return true;
        }
    }

    // Market-data only. No account, order, PnL or repository API is referenced:
    // the trading-system connection point is never supplied at login.
    public sealed class Callbacks : RCallbacks {
        internal readonly OutputPump Out;
        internal readonly object Gate = new object();
        internal readonly Dictionary<string, Sub> Subs = new Dictionary<string, Sub>(StringComparer.Ordinal);
        internal volatile bool Md, Ih, MdEverLoggedIn, IhEverLoggedIn; internal int? AggregatorCode; internal volatile string StopReason;
        internal long LastMdLoss;
        internal readonly MdRecovery Recovery = new MdRecovery();
        public Callbacks(OutputPump output) { Out = output; }
        static string Key(string exchange, string symbol) { return exchange + ":" + symbol; }
        bool Active(string exchange, string symbol) { lock (Gate) return Subs.ContainsKey(Key(exchange, symbol)); }
        internal void Stop(string reason) { Stop(reason, null, null); }
        // Why a stop happened, in Rithmic's own words (docs/LIVE_PROTOCOL.md "S"): the text and code of the SDK exception
        // or alert that caused it ride on "S stopped". A stop that has none of its own (a login or feed-check timeout,
        // market data not recovered) carries the last alert the SDK sent before it. November 13, 2026: fifteen minutes of
        // "sdk-error" after a desk restart left nothing to read.
        internal string StopText; internal long? StopCode; string lastAlert; long lastAlertCode;
        internal void Stop(string reason, string text, long? code) { lock (Gate) { if (StopReason == null) { StopReason = reason; StopText = text; StopCode = code; } } }
        internal static string Describe(AlertInfo x) { return x.AlertType + " " + x.ConnectionId + (string.IsNullOrEmpty(x.Message) ? "" : ": " + x.Message); }
        internal void Stopped(string detail) {
            string reason, text; long? code;
            lock (Gate) {
                reason = StopReason ?? "operator-stop"; text = StopText; code = StopCode;
                if (text == null && code == null && lastAlert != null && reason != "operator-stop" && reason != "server-heartbeat-lost") { text = "last alert " + lastAlert; code = lastAlertCode; }
            }
            if (text == null && code == null) { Status("stopped", reason, detail); return; }
            var line = new Line("S").Str("stopped").Str(reason).Str(detail).Str(AlertText.Clean(text, Redact));
            Out.Control((code.HasValue ? line.Int(code.Value) : line.Null()).ToString());
        }
        internal void Status(string state, string reason, string detail) { Out.Control(new Line("S").Str(state).Str(reason).Str(detail).ToString()); }
        // An SDK alert's own text and code ride with the status (docs/LIVE_PROTOCOL.md "S"): the text is cleaned and
        // bounded (AlertText.Clean) and the login name, if the SDK repeats it, is replaced; the code is AlertInfo.RpCode.
        internal string Redact;
        internal void Status(string state, string reason, string detail, AlertInfo x) {
            Out.Control(new Line("S").Str(state).Str(reason).Str(detail).Str(AlertText.Clean(x.Message, Redact)).Int(x.RpCode).ToString());
        }
        // A service error about one instrument: ["SE", key, detail, message, code] (docs/LIVE_PROTOCOL.md "SE"); the text is
        // cleaned and bounded like a status alert's.
        internal void InstrumentAlert(string detail, AlertInfo x) {
            Out.Control(new Line("SE").Str(Key(x.Exchange, x.Symbol)).Str(detail).Str(AlertText.Clean(x.Message, Redact)).Int(x.RpCode).ToString());
        }
        static string Cb(CallbackType t) { return t == CallbackType.Image ? "I" : t == CallbackType.History ? "H" : "U"; }
        static long ReqId(object context) { var c = context as Ctx; return c == null ? 0 : c.Id; }
        static string Upd(UpdateType t) {
            switch (t) { case UpdateType.Solo: return "S"; case UpdateType.Begin: return "B"; case UpdateType.Middle: return "M";
                case UpdateType.End: return "E"; case UpdateType.Clear: return "C"; case UpdateType.Aggregated: return "A"; default: return "U"; }
        }
        // ---- connection -------------------------------------------------------------------------
        public override void Alert(AlertInfo x) {
            bool md = x.ConnectionId == ConnectionId.MarketData, ih = x.ConnectionId == ConnectionId.History;
            lock (Gate) { lastAlert = Describe(x); lastAlertCode = x.RpCode; }
            switch (x.AlertType) {
                case AlertType.LoginComplete:
                    // "relogin" is written before the loop can see the re-login, so "resubscribed" always follows it.
                    if (md) { bool again = MdEverLoggedIn; if (again) { Status("connected", "relogin", "market-data"); Recovery.LoggedInAgain(); } Md = true; MdEverLoggedIn = true; }
                    // The history connection carries no book or live data: its own recovery needs no Resubscribe. It is
                    // reported so the source does not stay "reconnecting" after a history-only outage (the desk keeps the
                    // books through one: server/desk/service.mjs sourceState); while market data is down that recovery reports.
                    if (ih) { bool again = IhEverLoggedIn; Ih = true; IhEverLoggedIn = true; if (again && Md) Status("connected", "history-relogin", "history"); }
                    break;
                case AlertType.ConnectionBroken: case AlertType.ConnectionClosed: {
                    // A stop the desk asked for (Disconnect / desk stop, or the hub gone): the bridge's own logout closes
                    // the connections, not an outage, so not reported as one ("stopped" follows). A forced logout or any
                    // other stop is a real loss and is still reported at once (the hub empties the books).
                    string why = StopReason; bool stopping = why == "operator-stop" || why == "server-heartbeat-lost";
                    if (md) { Md = false; Interlocked.Exchange(ref LastMdLoss, Stopwatch.GetTimestamp()); if (!stopping) Status("reconnecting", "disconnect", "market-data"); }
                    if (ih) { Ih = false; if (!stopping) Status("reconnecting", "disconnect", "history"); }
                    break; }
                case AlertType.QuietHeartbeat: Status("degraded", "quiet-heartbeat", md ? "market-data" : ih ? "history" : "other", x); break;
                case AlertType.ForcedLogout: Stop("forced-logout", Describe(x), x.RpCode); break;
                case AlertType.LoginFailed: Stop("login-rejected", Describe(x), x.RpCode); break;
                case AlertType.ShutdownSignal: Stop("shutdown-signal", Describe(x), x.RpCode); break;
                case AlertType.ServiceError:
                    // An alert naming an instrument (the SDK fills Exchange and Symbol: an aborted or refused subscription, a
                    // failed book request) is that instrument's fact, not the connection's: reported as "SE" for the desk to
                    // keep on that market (docs/LIVE_PROTOCOL.md "SE"); the source state is unchanged. October 25, 2026: one
                    // refused COMEX subscription had left the whole source "degraded" until a desk restart. An alert naming
                    // no instrument degrades the source as before.
                    if (!string.IsNullOrEmpty(x.Exchange) && !string.IsNullOrEmpty(x.Symbol)) InstrumentAlert(md ? "market-data" : ih ? "history" : "other", x);
                    else Status("degraded", "service-error", md ? "market-data" : ih ? "history" : "other", x);
                    break;
            }
        }
        public override void Aggregator(AggregatorInfo x) { lock (Gate) AggregatorCode = x.RpCode; Out.Control(new Line("AGG").Int(x.RpCode).ToString()); }
        // ---- trades -----------------------------------------------------------------------------
        void Trade(string type, TradeInfo x) {
            bool history = x.CallbackType == CallbackType.History;
            if (!history && !Active(x.Exchange, x.Symbol)) return;
            string key = Key(x.Exchange, x.Symbol);
            long src = x.SourceSsboe > 0 ? Clock.UsNs(x.SourceSsboe, x.SourceNsecs > 0 ? x.SourceNsecs : x.SourceUsecs * 1000) : 0;
            var line = new Line(type).Str(key).Str(Cb(x.CallbackType)).Int(src).Num(x.Price).Int(x.Size).Str(x.AggressorSide ?? "")
                .Str(x.AggressorExchOrdId ?? "").Str(x.ExchOrdId ?? "").Str(x.Condition ?? "").Int(Clock.Us(x.Ssboe, x.Usecs))
                .Int(x.VolumeBought).Int(x.VolumeSold).Int(ReqId(x.Context)).ToString();
            if (history) Out.Control(line); else Out.Market(key, line);
        }
        public override void TradePrint(TradeInfo x) { Trade("T", x); }
        public override void TradeCondition(TradeInfo x) { Trade("TC", x); }
        public override void TradeReplay(TradeReplayInfo x) { Out.Control(new Line("HTE").Int(ReqId(x.Context)).Str(Key(x.Exchange, x.Symbol)).Int(x.RpCode).ToString()); }
        public override void TradeVolume(TradeVolumeInfo x) {
            if (!Active(x.Exchange, x.Symbol)) return;
            Out.Market(Key(x.Exchange, x.Symbol), new Line("TV").Str(Key(x.Exchange, x.Symbol)).Int(x.TotalVolumeFlag ? x.TotalVolume : -1).Int(Clock.Us(x.Ssboe, x.Usecs)).Str(Cb(x.CallbackType)).ToString());
        }
        // ---- quotes / market-by-price -----------------------------------------------------------
        void Best(string side, string exchange, string symbol, double price, long size, int orders, long implied, int ssboe, int usecs, CallbackType cb) {
            if (!Active(exchange, symbol)) return;
            string key = Key(exchange, symbol);
            Out.Market(key, new Line("BB").Str(key).Str(side).Num(price).Int(size).Int(orders).Int(implied).Int(Clock.Us(ssboe, usecs)).Str(Cb(cb)).ToString());
        }
        public override void BestBidQuote(BidInfo x) { Best("B", x.Exchange, x.Symbol, x.Price, x.Size, x.NumOrders, x.ImpliedSize, x.Ssboe, x.Usecs, x.CallbackType); }
        public override void BestAskQuote(AskInfo x) { Best("A", x.Exchange, x.Symbol, x.Price, x.Size, x.NumOrders, x.ImpliedSize, x.Ssboe, x.Usecs, x.CallbackType); }
        public override void BestBidAskQuote(BidInfo b, AskInfo a) { BestBidQuote(b); BestAskQuote(a); }
        void Level(string side, string exchange, string symbol, double price, long size, int orders, long implied, UpdateType upd, CallbackType cb, int ssboe, int usecs) {
            if (!Active(exchange, symbol)) return;
            string key = Key(exchange, symbol);
            Out.Market(key, new Line("Q").Str(key).Str(side).Num(price).Int(size).Int(orders).Int(implied).Str(Upd(upd)).Str(Cb(cb)).Int(Clock.Us(ssboe, usecs)).ToString());
        }
        public override void BidQuote(BidInfo x) { Level("B", x.Exchange, x.Symbol, x.Price, x.Size, x.NumOrders, x.ImpliedSize, x.UpdateType, x.CallbackType, x.Ssboe, x.Usecs); }
        public override void AskQuote(AskInfo x) { Level("A", x.Exchange, x.Symbol, x.Price, x.Size, x.NumOrders, x.ImpliedSize, x.UpdateType, x.CallbackType, x.Ssboe, x.Usecs); }
        public override void EndQuote(EndQuoteInfo x) {
            if (!Active(x.Exchange, x.Symbol)) return;
            Out.Market(Key(x.Exchange, x.Symbol), new Line("QE").Str(Key(x.Exchange, x.Symbol)).Str(Upd(x.UpdateType)).Int(Clock.Us(x.Ssboe, x.Usecs)).ToString());
        }
        public override void LimitOrderBook(OrderBookInfo x) {
            string key = Key(x.Exchange, x.Symbol);
            var line = new Line("QI").Str(key).Int(x.RpCode).Int(Clock.Us(x.Ssboe, x.Usecs)).Open();
            if (x.Bids != null) foreach (BidInfo b in x.Bids) line.Open().Num(b.Price).Int(b.Size).Int(b.NumOrders).Int(b.ImpliedSize).Close();
            line.Close().Open();
            if (x.Asks != null) foreach (AskInfo a in x.Asks) line.Open().Num(a.Price).Int(a.Size).Int(a.NumOrders).Int(a.ImpliedSize).Close();
            line.Close();
            Out.Control(line.ToString());
        }
        // ---- market-by-order ------------------------------------------------------------------
        public override void Dbo(DboInfo x) {
            if (!Active(x.Exchange, x.Symbol)) return;
            string key = Key(x.Exchange, x.Symbol);
            string op = x.DboUpdateType == DboUpdateType.Image ? "I" : x.DboUpdateType == DboUpdateType.New ? "N" : x.DboUpdateType == DboUpdateType.Change ? "C" : x.DboUpdateType == DboUpdateType.Delete ? "X" : "U";
            string side = x.Side == Constants.BUY_SELL_TYPE_BUY ? "B" : x.Side == Constants.BUY_SELL_TYPE_SELL ? "A" : "";
            long src = x.SourceSsboe > 0 ? Clock.UsNs(x.SourceSsboe, x.SourceNsecs > 0 ? x.SourceNsecs : x.SourceUsecs * 1000) : Clock.Us(x.Ssboe, x.Usecs);
            var line = new Line("D").Str(key).Str(op).Str(side).Num(x.Price).Int(x.SizeFlag ? x.Size : -1).Str(x.ExchOrdId ?? "").Str(x.Priority ?? "")
                .Num(x.PreviousPrice).Int(src).Str(Cb(x.CallbackType)).ToString();
            if (x.CallbackType == CallbackType.Image) Out.Control(line); else Out.Market(key, line);
        }
        public override void DboBookRebuild(DboBookRebuildInfo x) { Out.Control(new Line("DE").Str(Key(x.Exchange, x.Symbol)).Int(x.RpCode).ToString()); }
        // ---- session statistics -----------------------------------------------------------------
        void Stat(string type, string exchange, string symbol, double price, int ssboe, int usecs, CallbackType cb) {
            if (!Active(exchange, symbol)) return;
            Out.Control(new Line(type).Str(Key(exchange, symbol)).Num(price).Int(Clock.Us(ssboe, usecs)).Str(Cb(cb)).ToString());
        }
        public override void HighPrice(HighPriceInfo x) { Stat("HI", x.Exchange, x.Symbol, x.Price, x.Ssboe, x.Usecs, x.CallbackType); }
        public override void LowPrice(LowPriceInfo x) { Stat("LO", x.Exchange, x.Symbol, x.Price, x.Ssboe, x.Usecs, x.CallbackType); }
        public override void OpenPrice(OpenPriceInfo x) { Stat("OP", x.Exchange, x.Symbol, x.Price, x.Ssboe, x.Usecs, x.CallbackType); }
        public override void ClosePrice(ClosePriceInfo x) { Stat("CL", x.Exchange, x.Symbol, x.Price, x.Ssboe, x.Usecs, x.CallbackType); }
        public override void SettlementPrice(SettlementPriceInfo x) {
            if (!Active(x.Exchange, x.Symbol)) return;
            Out.Control(new Line("SP").Str(Key(x.Exchange, x.Symbol)).Num(x.Price).Str(x.PriceType ?? "").Str(x.Date ?? "").Int(Clock.Us(x.Ssboe, x.Usecs)).Str(Cb(x.CallbackType)).ToString());
        }
        public override void OpenInterest(OpenInterestInfo x) {
            if (!Active(x.Exchange, x.Symbol)) return;
            Out.Control(new Line("OI").Str(Key(x.Exchange, x.Symbol)).Int(x.QuantityFlag ? x.Quantity : -1).Int(Clock.Us(x.Ssboe, x.Usecs)).Str(Cb(x.CallbackType)).ToString());
        }
        public override void MarketMode(MarketModeInfo x) {
            if (!Active(x.Exchange, x.Symbol)) return;
            long src = x.SourceSsboe > 0 ? Clock.UsNs(x.SourceSsboe, x.SourceNsecs) : Clock.Us(x.Ssboe, x.Usecs);
            Out.Control(new Line("MM").Str(Key(x.Exchange, x.Symbol)).Str(x.MarketMode ?? "").Str(x.Reason ?? "").Str(x.Event ?? "").Int(src).Str(Cb(x.CallbackType)).ToString());
        }
        // ---- history ----------------------------------------------------------------------------
        static string BarKind(BarType t) {
            switch (t) { case BarType.Second: return "second"; case BarType.Minute: return "minute"; case BarType.Daily: return "daily"; case BarType.Weekly: return "weekly";
                case BarType.Tick: return "tick"; case BarType.Volume: return "volume"; case BarType.Range: return "range"; default: return "unknown"; }
        }
        public override void Bar(BarInfo x) {
            var line = new Line("BAR").Int(ReqId(x.Context)).Str(Key(x.Exchange, x.Symbol)).Str(BarKind(x.Type))
                .Int(Clock.Us(x.StartSsboe, x.StartUsecs)).Int(Clock.Us(x.EndSsboe, x.EndUsecs))
                .Num(x.OpenPrice).Num(x.HighPrice).Num(x.LowPrice).Num(x.ClosePrice).Int(x.Volume).Int(x.NumTrades)
                .Int(x.BuyerAsAggressorVolumeFlag ? x.BuyerAsAggressorVolume : -1).Int(x.SellerAsAggressorVolumeFlag ? x.SellerAsAggressorVolume : -1)
                .Num(x.VwapLong).Num(x.SettlementPrice).Str(x.SpecifiedDate ?? "");
            Collection<double> prices = x.ProfilePrices;
            if (prices != null && prices.Count > 0) {
                line.Open();
                for (int i = 0; i < prices.Count; i++) {
                    line.Open().Num(prices[i]).Int(At(x.ProfileNoAggressorVolumes, i)).Int(At(x.ProfileBuyerAsAggressorVolumes, i)).Int(At(x.ProfileSellerAsAggressorVolumes, i))
                        .Int(AtI(x.ProfileNoAggressorNumTrades, i)).Int(AtI(x.ProfileBuyerAsAggressorNumTrades, i)).Int(AtI(x.ProfileSellerAsAggressorNumTrades, i)).Close();
                }
                line.Close();
            } else line.Null();
            Out.Control(line.ToString());
        }
        static long At(Collection<long> c, int i) { return c != null && i < c.Count ? c[i] : 0; }
        static long AtI(Collection<int> c, int i) { return c != null && i < c.Count ? c[i] : 0; }
        public override void BarReplay(BarReplayInfo x) { Out.Control(new Line("BARE").Int(ReqId(x.Context)).Str(Key(x.Exchange, x.Symbol)).Int(x.RpCode).ToString()); }
        public override void VolumeAtPrice(VolumeAtPriceInfo x) {
            var line = new Line("VAP").Int(ReqId(x.Context)).Str(Key(x.Exchange, x.Symbol)).Int(x.RpCode).Open();
            if (x.Prices != null) foreach (double p in x.Prices) line.Num(p);
            line.Close().Open();
            if (x.Volumes != null) foreach (long v in x.Volumes) line.Int(v);
            line.Close();
            Out.Control(line.ToString());
        }
        // ---- reference data ---------------------------------------------------------------------
        internal static Line Ref(Line line, RefDataInfo r) {
            return line.Open().Str(r.Exchange).Str(r.Symbol).Str(r.Description).Str(r.ProductCode).Str(r.InstrumentType).Str(r.Expiration).Str(r.ExpirationTime)
                .Str(r.Currency).Num(r.SinglePointValue).Str(r.Underlying).Str(r.PutCallIndicator).Num(r.StrikePrice).Str(r.IsTradable)
                .Str(r.TradingExchange).Str(r.TradingSymbol).Int(r.MinSizeIncrementFlag ? r.MinSizeIncrement : -1).Num(r.SizeMultiplier)
                .Str(r.OpenTime).Str(r.PeriodCode).Num(r.MaxPriceVariation).Num(r.CapPrice).Num(r.FloorPrice).Close();
        }
        public override void RefData(RefDataInfo x) { Out.Control(Ref(new Line("REF").Int(ReqId(x.Context)).Int(x.RpCode), x).ToString()); }
        public override void PriceIncrUpdate(PriceIncrInfo x) {
            var line = new Line("INC").Int(ReqId(x.Context)).Str(Key(x.Exchange, x.Symbol)).Int(x.RpCode).Open();
            if (x.Rows != null) foreach (PriceIncrRow row in x.Rows) line.Open().Num(row.FirstPrice).Str(row.FirstOperator.ToString()).Num(row.LastPrice).Str(row.LastOperator.ToString()).Num(row.PriceIncr).Int(row.Precision).Close();
            line.Close();
            Out.Control(line.ToString());
        }
        internal volatile bool SearchBusy;
        public override void InstrumentSearch(InstrumentSearchInfo x) {
            var line = new Line("SR").Int(ReqId(x.Context)).Str(x.Exchange).Int(x.RpCode).Open();
            if (x.Instruments != null) foreach (RefDataInfo r in x.Instruments) Ref(line, r);
            line.Close(); SearchBusy = false;
            Out.Control(line.ToString());
        }
        public override void ExchangeList(ExchangeListInfo x) {
            var line = new Line("EX").Int(ReqId(x.Context)).Int(x.RpCode).Open();
            if (x.Exchanges != null) foreach (string e in x.Exchanges) line.Str(e);
            Out.Control(line.Close().ToString());
        }
        static Line Strings(Line line, IEnumerable<string> values) { line.Open(); if (values != null) foreach (string v in values) line.Str(v); return line.Close(); }
        public override void OptionList(OptionListInfo x) {
            var line = new Line("OL").Int(ReqId(x.Context)).Int(x.RpCode);
            Strings(line, x.Exchanges); Strings(line, x.Products); Strings(line, x.Expirations); line.Open();
            if (x.Instruments != null) foreach (RefDataInfo r in x.Instruments) Ref(line, r);
            Out.Control(line.Close().ToString());
        }
        public override void InstrumentByUnderlying(InstrumentByUnderlyingInfo x) {
            var line = new Line("IU").Int(ReqId(x.Context)).Int(x.RpCode);
            Strings(line, x.Exchanges); Strings(line, x.Underlyings); Strings(line, x.Expirations); line.Open();
            if (x.Instruments != null) foreach (RefDataInfo r in x.Instruments) Ref(line, r);
            Out.Control(line.Close().ToString());
        }
    }

    sealed class Admin : AdmCallbacks {
        readonly Callbacks c; internal Admin(Callbacks value) { c = value; }
        public override void Alert(AlertInfo x) {
            if (x.AlertType == AlertType.LoginFailed || x.AlertType == AlertType.ForcedLogout || x.AlertType == AlertType.ShutdownSignal) c.Stop("administrative-error", "admin " + Callbacks.Describe(x), x.RpCode);
        }
    }

    public static class Worker {
        // Seconds without a desk-server heartbeat before the bridge shuts itself down
        // (an orphaned bridge must never keep a market-data session open).
        public const int HeartbeatSeconds = 20, LoginSeconds = 30, ReloginGraceSeconds = 180;
        public static int Run(BridgeConfig config, string user, string password, long epoch, string md, string ih) {
            var output = new OutputPump(Console.OpenStandardOutput());
            var c = new Callbacks(output) { Redact = user };
            var commands = new BlockingCollection<Command>(new ConcurrentQueue<Command>(), 10000);
            long lastHeartbeat = Stopwatch.GetTimestamp();
            var reader = new Thread(delegate() {
                var json = new JavaScriptSerializer { MaxJsonLength = 65536, RecursionLimit = 8 };
                try {
                    string line;
                    while ((line = Bootstrap.ReadLineBounded(Console.In, 65536)) != null) {
                        Command command;
                        try { command = Command.Parse(json.Deserialize<Dictionary<string, object>>(line)); }
                        catch (Exception e) { output.Control(new Line("ACK").Int(0).Str("?").Bool(false).Str("command-refused:" + e.Message).ToString()); continue; }
                        if (command.Op == "hb") { Interlocked.Exchange(ref lastHeartbeat, Stopwatch.GetTimestamp()); continue; }
                        if (command.Op == "stop") { c.Stop("operator-stop"); break; }
                        if (!commands.TryAdd(command, 1000)) output.Control(new Line("ACK").Int(command.Id).Str(command.Op).Bool(false).Str("command-queue-full").ToString());
                    }
                    c.Stop("operator-stop");
                } catch { c.Stop("control-pipe-failure"); }
            }) { IsBackground = true, Name = "bridge-control" };
            reader.Start();
            REngine engine = null; bool cleanup = true;
            try {
                c.Status("connecting", "manual-start", Bootstrap.AppName + " " + Bootstrap.AppVersion);
                Environment.SetEnvironmentVariable("RAPI_MD_ENCODING", "4"); Environment.SetEnvironmentVariable("RAPI_IH_ENCODING", "4");
                engine = new REngine(new REngineParams { AppName = Bootstrap.AppName, AppVersion = Bootstrap.AppVersion, AdmCallbacks = new Admin(c),
                    DomainName = config.Values["DomainName"], DmnSrvrAddr = config.Values["DmnSrvrAddr"], LicSrvrAddr = config.Values["LicSrvrAddr"],
                    LocBrokAddr = config.Values["LocBrokAddr"], LoggerAddr = config.Values["LoggerAddr"], LogFilePath = null, UseTraceSource = false });
                // Market data + history plants only (R|Trader Pro plug-in loopback). The trading,
                // PnL and repository connect points are deliberately left empty.
                engine.login(c, "", user, password, md, "", "", "", "", "", "", user, password, ih);
                user = null; password = null;
                if (!Wait(c, delegate { return c.Md && c.Ih; }, LoginSeconds)) throw new OperationCanceledException("login-timeout");
                engine.isThereAnAggregator();
                if (!Wait(c, delegate { lock (c.Gate) return c.AggregatorCode.HasValue; }, 10)) throw new OperationCanceledException("aggregator-timeout");
                bool aggregated;
                lock (c.Gate) aggregated = c.AggregatorCode == 0;
                c.Status("connected", "login-complete", aggregated ? "aggregated-feed:mbo-unavailable" : "direct-feed");
                while (c.StopReason == null) {
                    if ((Stopwatch.GetTimestamp() - Interlocked.Read(ref lastHeartbeat)) / (double)Stopwatch.Frequency > HeartbeatSeconds) { c.Stop("server-heartbeat-lost"); break; }
                    if (output.Failure != null) { c.Stop(output.Failure); break; }
                    bool mdUp = c.Md;
                    if (!mdUp) {
                        long lost = Interlocked.Read(ref c.LastMdLoss);
                        if (lost != 0 && (Stopwatch.GetTimestamp() - lost) / (double)Stopwatch.Frequency > ReloginGraceSeconds) { c.Stop("market-data-unrecovered"); break; }
                    }
                    if (c.Recovery.Due(mdUp)) {
                        // SDK recovered the session: re-establish every subscription and request
                        // fresh book images. The desk server back-fills the trade gap.
                        Resubscribe(engine, c, aggregated);
                        c.Status("connected", "resubscribed", "books-rebuilding");
                    }
                    Command command;
                    if (commands.TryTake(out command, 50)) Execute(engine, c, command, aggregated);
                }
            } catch (Exception e) {
                // The bridge's own timeouts are named; anything else is the SDK's: its exception text and R|API error code
                // go with the stop. The password is never written, even if the SDK were to repeat it.
                bool named = e is OperationCanceledException && e.Message.Length > 0 && e.Message.Length < 40;
                var om = e as com.omnesys.omne.om.OMException;
                string text = named ? null : e.GetType().Name + ": " + e.Message;
                if (text != null && !string.IsNullOrEmpty(password) && password.Length >= 2) text = text.Replace(password, "<hidden>");
                c.Stop(named ? e.Message : "sdk-error", text, om != null ? (long?)om.OMgetLastError() : null);
            } finally {
                user = null; password = null;
                if (engine != null) {
                    List<Sub> subs; lock (c.Gate) subs = new List<Sub>(c.Subs.Values);
                    foreach (Sub s in subs) {
                        if (s.MboLive) try { engine.unsubscribeDbo(s.Exchange, s.Symbol, double.NaN, s.Context); } catch { cleanup = false; }
                        try { engine.unsubscribe(s.Exchange, s.Symbol); } catch { cleanup = false; }
                    }
                    try { engine.logout(); } catch { cleanup = false; }
                    try { engine.shutdown(); } catch { cleanup = false; }
                }
                c.Stopped(cleanup ? "cleanup-returned" : "cleanup-incomplete");
                output.Drain(5000);
            }
            string reason = c.StopReason ?? "operator-stop";
            if (reason == "operator-stop" || reason == "server-heartbeat-lost") return 0;
            if (reason == "login-rejected" || reason == "forced-logout" || reason == "administrative-error") return 5;
            return 10;
        }
        static bool Wait(Callbacks c, Func<bool> condition, int seconds) {
            var clock = Stopwatch.StartNew();
            while (clock.Elapsed.TotalSeconds < seconds) { if (c.StopReason != null) return false; if (condition()) return true; Thread.Sleep(10); }
            return false;
        }
        static void Ack(Callbacks c, Command command, bool ok, string error) { c.Out.Control(new Line("ACK").Int(command.Id).Str(command.Op).Bool(ok).Str(error).ToString()); }
        // Futures plus option chains for gamma (the desk caps a chain at 240 contracts).
        internal const int MaxSubscriptions = 512;
        const SubscriptionFlags LiveFlags = SubscriptionFlags.Prints | SubscriptionFlags.PrintsCond | SubscriptionFlags.Best | SubscriptionFlags.MarketMode |
            SubscriptionFlags.OpenInterest | SubscriptionFlags.Settlement | SubscriptionFlags.HighLow | SubscriptionFlags.Open | SubscriptionFlags.Close | SubscriptionFlags.TradeVolume;
        static void Subscribe(REngine engine, Callbacks c, Sub s, bool aggregated) {
            // With Quotes the SDK first delivers a LimitOrderBook image, then level updates
            // (R|API+ FAQ "How do I maintain an order book?"); no extra rebuild is needed.
            engine.subscribe(s.Exchange, s.Symbol, s.Depth ? LiveFlags | SubscriptionFlags.Quotes : LiveFlags, s.Context);
            s.DepthLive = s.Depth;
            if (s.Mbo && !aggregated) { engine.subscribeDbo(s.Exchange, s.Symbol, double.NaN, s.Context); engine.rebuildDboBook(s.Exchange, s.Symbol, double.NaN, s.Context); s.MboLive = true; }
        }
        static void Resubscribe(REngine engine, Callbacks c, bool aggregated) {
            List<Sub> subs; lock (c.Gate) subs = new List<Sub>(c.Subs.Values);
            foreach (Sub s in subs) {
                try {
                    try { engine.unsubscribe(s.Exchange, s.Symbol); } catch { }
                    if (s.MboLive) try { engine.unsubscribeDbo(s.Exchange, s.Symbol, double.NaN, s.Context); } catch { }
                    Subscribe(engine, c, s, aggregated);
                } catch (Exception) { c.Status("degraded", "resubscribe-failed", s.Exchange + ":" + s.Symbol); }
            }
        }
        static void Execute(REngine engine, Callbacks c, Command m, bool aggregated) {
            string key = m.Exchange + ":" + m.Symbol;
            try {
                switch (m.Op) {
                    case "sub": {
                        var s = new Sub { Exchange = m.Exchange, Symbol = m.Symbol, Depth = m.Depth, Mbo = m.Mbo, Context = new Ctx(m.Id, "sub", key) };
                        Sub prior; lock (c.Gate) { if (c.Subs.TryGetValue(key, out prior)) { Ack(c, m, true, "already-subscribed"); return; } if (c.Subs.Count >= MaxSubscriptions) { Ack(c, m, false, "subscription-limit"); return; } c.Subs[key] = s; }
                        try { Subscribe(engine, c, s, aggregated); }
                        catch { lock (c.Gate) c.Subs.Remove(key); throw; }
                        engine.getRefData(m.Exchange, m.Symbol, s.Context);
                        engine.getPriceIncrInfo(m.Exchange, m.Symbol, s.Context);
                        Ack(c, m, true, m.Mbo && aggregated ? "mbo-unavailable-aggregated" : "");
                        break; }
                    case "unsub": {
                        Sub s; lock (c.Gate) { if (!c.Subs.TryGetValue(key, out s)) { Ack(c, m, true, "not-subscribed"); return; } c.Subs.Remove(key); }
                        if (s.MboLive) engine.unsubscribeDbo(s.Exchange, s.Symbol, double.NaN, s.Context);
                        engine.unsubscribe(s.Exchange, s.Symbol);
                        Ack(c, m, true, ""); break; }
                    case "rebuild": {
                        Sub s; lock (c.Gate) c.Subs.TryGetValue(key, out s);
                        if (s == null) { Ack(c, m, false, "not-subscribed"); return; }
                        if (s.DepthLive) engine.rebuildBook(s.Exchange, s.Symbol, s.Context);
                        if (s.MboLive) engine.rebuildDboBook(s.Exchange, s.Symbol, double.NaN, s.Context);
                        Ack(c, m, true, ""); break; }
                    case "trades": engine.replayTrades(m.Exchange, m.Symbol, m.Start, m.End, new Ctx(m.Id, "trades", key)); Ack(c, m, true, ""); break;
                    case "bars": {
                        var p = new ReplayBarParams { Exchange = m.Exchange, Symbol = m.Symbol, Context = new Ctx(m.Id, "bars", key), Profile = m.Profile, CustomSession = false };
                        switch (m.BarType) {
                            case "second": p.Type = BarType.Second; p.SpecifiedSeconds = m.Period; break;
                            case "minute": p.Type = BarType.Minute; p.SpecifiedMinutes = m.Period; break;
                            case "daily": p.Type = BarType.Daily; break;
                            case "weekly": p.Type = BarType.Weekly; break;
                            case "tick": p.Type = BarType.Tick; p.SpecifiedTicks = m.Period; break;
                            case "volume": p.Type = BarType.Volume; p.SpecifiedVolume = m.Period; break;
                            case "range": p.Type = BarType.Range; p.SpecifiedRange = m.Range; break;
                        }
                        if (m.BarType == "daily" || m.BarType == "weekly") { p.StartCcyymmdd = m.StartDate; p.EndCcyymmdd = m.EndDate; }
                        else { p.StartSsboe = m.Start; p.EndSsboe = m.End; p.StartUsecs = 0; p.EndUsecs = 0; }
                        engine.replayBars(p); Ack(c, m, true, ""); break; }
                    case "search": {
                        if (c.SearchBusy) { Ack(c, m, false, "search-in-flight"); return; }
                        var terms = new List<SearchTerm>();
                        foreach (string[] t in m.Terms)
                            terms.Add(new SearchTerm((SearchField)Enum.Parse(typeof(SearchField), t[0]), (SearchOperator)Enum.Parse(typeof(SearchOperator), t[1]), t[2], false));
                        c.SearchBusy = true;
                        try { engine.searchInstrument(m.Exchange, new ReadOnlyCollection<SearchTerm>(terms), new Ctx(m.Id, "search", m.Exchange)); }
                        catch { c.SearchBusy = false; throw; }
                        Ack(c, m, true, ""); break; }
                    case "ref": engine.getRefData(m.Exchange, m.Symbol, new Ctx(m.Id, "ref", key)); engine.getPriceIncrInfo(m.Exchange, m.Symbol, new Ctx(m.Id, "ref", key)); Ack(c, m, true, ""); break;
                    case "exchanges": engine.listExchanges(new Ctx(m.Id, "exchanges", "")); Ack(c, m, true, ""); break;
                    case "options": engine.getOptionList(m.Exchange, m.Product, m.Expiry ?? "", new Ctx(m.Id, "options", m.Product)); Ack(c, m, true, ""); break;
                    case "chain": engine.getInstrumentByUnderlying(m.Underlying, m.Exchange, m.Expiry ?? "", new Ctx(m.Id, "chain", m.Underlying)); Ack(c, m, true, ""); break;
                    case "vap": engine.getVolumeAtPrice(m.Exchange, m.Symbol, new Ctx(m.Id, "vap", key)); Ack(c, m, true, ""); break;
                }
            } catch (Exception e) {
                var om = e as com.omnesys.omne.om.OMException;
                Ack(c, m, false, om != null ? "sdk-error-" + om.OMgetLastError() : "sdk-error");
            }
        }
    }
}

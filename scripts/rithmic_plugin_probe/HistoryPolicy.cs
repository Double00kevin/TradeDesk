using System;
using System.Collections.Generic;
using System.Globalization;
using System.Text;

namespace TradeDesk.PluginProbe
{
    // SDK-free plan and audit. All provider-shaped values in tests are synthetic.
    public sealed class HistoryWindow
    {
        public readonly DateTimeOffset CapturedAt;
        public readonly int StartSeconds, EndExclusiveSeconds;
        public int RequestEndSeconds { get { return EndExclusiveSeconds - 1; } }
        public const int Minutes = 10;
        public HistoryWindow(DateTimeOffset capturedAt)
        {
            CapturedAt = capturedAt.ToUniversalTime();
            long seconds = CapturedAt.ToUnixTimeSeconds();
            long end = seconds - seconds % 60 - 120; // Two minutes behind plan time, never a forming-bar request.
            if (end < 600 || end > int.MaxValue) throw new ArgumentException("history-epoch-range");
            EndExclusiveSeconds = checked((int)end); StartSeconds = EndExclusiveSeconds - Minutes * 60;
        }
        public void ValidateAt(DateTimeOffset now)
        {
            if (now < CapturedAt || now - CapturedAt > TimeSpan.FromMinutes(15) ||
                EndExclusiveSeconds >= now.ToUnixTimeSeconds()) throw new ArgumentException("history-window-stale-or-future");
        }
        public static string Utc(int seconds) { return DateTimeOffset.FromUnixTimeSeconds(seconds).ToString("yyyy-MM-ddTHH:mm:ss'Z'"); }
        public string Disclosure(ProbeConfig config)
        {
            // Do not reuse MD disclosure: this mode makes only the IH connection.
            var lines = new List<string> { "Identity: " + ProbeConfig.AppName + " " + ProbeConfig.AppVersion,
                "Mode: history; IH: 127.0.0.1:3012; MD/TS/PnL/repository: omitted; encodings=4",
                "Instrument: " + config.Values["Exchange"] + " " + config.Values["Symbol"] + "; minute bars=1; profile=false",
                "Plan captured UTC: " + CapturedAt.ToString("o"),
                "Fixed audit window UTC: [" + Utc(StartSeconds) + ", " + Utc(EndExclusiveSeconds) + ")",
                "SDK request seconds: StartSsboe=" + StartSeconds + "; EndSsboe=" + RequestEndSeconds + "; Usecs=0",
                "SDK endpoint inclusion is undocumented; no range expansion/fallback. Ten possible minute slots, not ten guaranteed bars.",
                "Configuration source: " + config.Values["ConfigurationSource"], "Domain: " + config.Values["DomainName"] };
            foreach (string key in new[] { "DmnSrvrAddr", "LicSrvrAddr", "LocBrokAddr", "LoggerAddr" }) lines.Add(key + ": " + config.Values[key]);
            lines.Add("Constructor administrative/license/logger traffic may occur. Replay completion is not bar finality/full-session coverage.");
            return string.Join(Environment.NewLine, lines);
        }
    }
    public sealed class HistoryRow
    {
        public string Exchange, Symbol;
        public int StartSeconds, StartUsecs, EndSeconds, EndUsecs, Minutes, Trades;
        public bool IsMinute, CustomSession;
        public double Open, High, Low, Close;
        public long Volume;
        public string Canonical()
        {
            // Instrument identity is checked before this string is created. No raw SDK strings/messages.
            return string.Join("|", new[] { StartSeconds.ToString(CultureInfo.InvariantCulture), StartUsecs.ToString(CultureInfo.InvariantCulture),
                EndSeconds.ToString(CultureInfo.InvariantCulture), EndUsecs.ToString(CultureInfo.InvariantCulture),
                Open.ToString("R", CultureInfo.InvariantCulture), High.ToString("R", CultureInfo.InvariantCulture),
                Low.ToString("R", CultureInfo.InvariantCulture), Close.ToString("R", CultureInfo.InvariantCulture),
                Volume.ToString(CultureInfo.InvariantCulture), Trades.ToString(CultureInfo.InvariantCulture) });
        }
    }
    public sealed class HistoryAudit
    {
        public const int LoginDeadline = 15, RequestDeadline = 30, MaxCallbacks = 128, MaxNormalizedBytes = 8192;
        public readonly object Gate = new object();
        public readonly HistoryWindow Window;
        private readonly string exchange, symbol;
        private readonly SortedDictionary<int, string> rows = new SortedDictionary<int, string>();
        private int? previousSlot;
        public string StopReason { get; private set; }
        public double? LoginCompletedAt { get; private set; }
        public bool Requested { get; private set; }
        public int RequestCount { get; private set; }
        public int Callbacks { get; private set; }
        public int NormalizedBytes { get; private set; }
        public int Duplicates { get; private set; }
        public int OutOfOrder { get; private set; }
        public int MissingEndTimestamp { get; private set; }
        public int? RpCode { get; private set; }
        public bool TerminalMatched { get; private set; }
        public long TotalVolume { get; private set; }
        public int Rows { get { lock (Gate) return rows.Count; } }
        public int MissingSlots { get { return HistoryWindow.Minutes - Rows; } }
        public HistoryAudit(HistoryWindow window, string selectedExchange, string selectedSymbol)
        { Window = window; exchange = selectedExchange; symbol = selectedSymbol; }
        public bool Stop(string reason) { lock (Gate) { if (StopReason == null) StopReason = reason; return false; } }
        public bool CompleteLogin(double elapsed)
        {
            lock (Gate)
            {
                if (StopReason != null) return false;
                if (double.IsNaN(elapsed) || elapsed < 0 || elapsed >= LoginDeadline) return Stop("history-login-timeout");
                if (!LoginCompletedAt.HasValue) LoginCompletedAt = elapsed;
                return true;
            }
        }
        public bool AdmitRequest(Action request)
        {
            lock (Gate)
            {
                if (StopReason != null || !LoginCompletedAt.HasValue || Requested) return false;
                Requested = true; RequestCount++; request(); return true;
            }
        }
        public bool Tick(double loginElapsed, double requestElapsed)
        {
            lock (Gate)
            {
                if (StopReason != null) return false;
                if (!LoginCompletedAt.HasValue && loginElapsed >= LoginDeadline) return Stop("history-login-timeout");
                if (Requested && requestElapsed >= RequestDeadline) return Stop("history-request-timeout");
                return true;
            }
        }
        private bool Consume(int byteCount)
        {
            if (StopReason != null) return false;
            if (!Requested) return Stop("history-unrequested-callback");
            if (Callbacks >= MaxCallbacks) return Stop("history-callback-cap");
            Callbacks++;
            if (byteCount < 0 || byteCount > MaxNormalizedBytes - NormalizedBytes) return Stop("history-byte-cap");
            NormalizedBytes += byteCount; return true;
        }
        private static bool Price(double value) { return !double.IsNaN(value) && !double.IsInfinity(value) && value > 0; }
        public bool Accept(HistoryRow row, bool contextMatches, double requestElapsed)
        {
            lock (Gate)
            {
                if (double.IsNaN(requestElapsed) || requestElapsed < 0 || requestElapsed >= RequestDeadline) return Stop("history-request-timeout");
                if (!Consume(0)) return false;
                if (!contextMatches || row == null || row.Exchange != exchange || row.Symbol != symbol ||
                    !row.IsMinute || row.Minutes != 1 || row.CustomSession) return Stop("history-row-identity");
                if (row.StartUsecs < 0 || row.StartUsecs >= 1000000 || row.EndUsecs < 0 || row.EndUsecs >= 1000000 ||
                    row.StartSeconds < Window.StartSeconds || row.StartSeconds >= Window.EndExclusiveSeconds)
                    return Stop("history-row-time");
                int slot = row.StartSeconds - row.StartSeconds % 60;
                // End metadata is not finality. The guide labels both Start/End as a start-event time.
                // Zero End is unavailable; supplied End must still be nonnegative, ordered and inside this minute.
                if (row.EndSeconds < 0 || (row.EndSeconds == 0 && row.EndUsecs != 0) ||
                    (row.EndSeconds > 0 && ((long)row.EndSeconds * 1000000 + row.EndUsecs < (long)row.StartSeconds * 1000000 + row.StartUsecs ||
                    (long)row.EndSeconds * 1000000 + row.EndUsecs > (long)(slot + 60) * 1000000))) return Stop("history-row-time");
                if (!Price(row.Open) || !Price(row.High) || !Price(row.Low) || !Price(row.Close) || row.High < row.Low ||
                    row.High < Math.Max(row.Open, row.Close) || row.Low > Math.Min(row.Open, row.Close) || row.Volume < 0 || row.Trades < 0)
                    return Stop("history-row-values");
                string canonical = row.Canonical(); int bytes = Encoding.UTF8.GetByteCount(canonical);
                if (bytes > MaxNormalizedBytes - NormalizedBytes) return Stop("history-byte-cap");
                NormalizedBytes += bytes;
                if (previousSlot.HasValue && slot < previousSlot.Value) OutOfOrder++;
                previousSlot = slot;
                string existing;
                if (rows.TryGetValue(slot, out existing))
                {
                    if (existing != canonical) return Stop("history-overlap-conflict");
                    Duplicates++; return true;
                }
                if (rows.Count >= HistoryWindow.Minutes) return Stop("history-row-cap");
                try { TotalVolume = checked(TotalVolume + row.Volume); } catch (OverflowException) { return Stop("history-volume-overflow"); }
                rows.Add(slot, canonical); if (row.EndSeconds == 0) MissingEndTimestamp++; return true;
            }
        }
        public bool Complete(HistoryTerminal terminal, bool contextMatches, double requestElapsed)
        {
            lock (Gate)
            {
                if (double.IsNaN(requestElapsed) || requestElapsed < 0 || requestElapsed >= RequestDeadline) return Stop("history-request-timeout");
                if (!Consume(64)) return false;
                if (terminal == null) return Stop("history-terminal-mismatch");
                int rpCode = terminal.RpCode;
                bool descriptorMatches = contextMatches && terminal.Exchange == exchange && terminal.Symbol == symbol &&
                    terminal.IsMinute && terminal.Minutes == 1 && !terminal.CustomSession && !terminal.Profile &&
                    terminal.StartSeconds == Window.StartSeconds && terminal.EndSeconds == Window.RequestEndSeconds &&
                    terminal.StartUsecs == 0 && terminal.EndUsecs == 0;
                RpCode = rpCode; TerminalMatched = descriptorMatches;
                if (!descriptorMatches) return Stop("history-terminal-mismatch");
                if (rpCode != 0) return Stop("history-replay-error");
                Stop("history-replay-complete"); return true;
            }
        }
        public bool Observed { get { lock (Gate) return StopReason == "history-replay-complete" && TerminalMatched && RpCode == 0 && rows.Count > 0; } }
        public string Summary()
        {
            lock (Gate) return "Stop: " + StopReason + "; requests: " + RequestCount + "; callbacks: " + Callbacks +
                "; validated unique minute slots: " + rows.Count + "/10; missing slots: " + MissingSlots +
                "; duplicate callbacks: " + Duplicates + "; out-of-order arrivals: " + OutOfOrder +
                "; normalized bytes: " + NormalizedBytes + "; volume sum: " + TotalVolume +
                "; unavailable end timestamps: " + MissingEndTimestamp + "; terminal matched: " + TerminalMatched +
                "; RpCode: " + (RpCode.HasValue ? RpCode.Value.ToString(CultureInfo.InvariantCulture) : "unavailable");
        }
    }
    public sealed class HistoryTerminal
    {
        public string Exchange, Symbol;
        public bool IsMinute, CustomSession, Profile;
        public int Minutes, StartSeconds, EndSeconds, StartUsecs, EndUsecs, RpCode;
    }
}

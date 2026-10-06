using System;
using System.Threading;
using TradeDesk.PluginProbe;
class HistoryChecks
{
    static int checks;
    static readonly DateTimeOffset Clock = new DateTimeOffset(2026, 10, 5, 23, 0, 29, TimeSpan.Zero);
    static void Check(bool ok) { checks++; if (!ok) throw new Exception("history-check-" + checks); }
    static HistoryWindow Window() { return new HistoryWindow(Clock); }
    static HistoryAudit Ready()
    { var audit = new HistoryAudit(Window(), "CME", "NQZ6"); Check(audit.CompleteLogin(1)); Check(audit.AdmitRequest(delegate {})); return audit; }
    static HistoryRow Row(int minute)
    {
        return new HistoryRow { Exchange = "CME", Symbol = "NQZ6", IsMinute = true, Minutes = 1,
            StartSeconds = Window().StartSeconds + minute * 60, EndSeconds = Window().StartSeconds + minute * 60 + 59,
            Open = 100, High = 103, Low = 99, Close = 102, Volume = 7, Trades = 2 };
    }
    static HistoryTerminal Terminal()
    { return new HistoryTerminal { Exchange = "CME", Symbol = "NQZ6", IsMinute = true, Minutes = 1,
        StartSeconds = Window().StartSeconds, EndSeconds = Window().RequestEndSeconds, RpCode = 0 }; }
    static void RejectRow(Action<HistoryRow> mutate, string reason)
    { var audit = Ready(); var row = Row(0); mutate(row); Check(!audit.Accept(row, true, 0)); Check(audit.StopReason == reason); Check(!audit.Observed); }
    static void RejectTerminal(Action<HistoryTerminal> mutate)
    { var audit = Ready(); Check(audit.Accept(Row(0), true, 0)); var terminal = Terminal(); mutate(terminal); Check(!audit.Complete(terminal, true, 0)); Check(audit.StopReason == "history-terminal-mismatch"); Check(!audit.Observed); }
    static int Main()
    {
        var window = Window();
        Check(HistoryWindow.Utc(window.StartSeconds) == "2026-10-05T22:48:00Z");
        Check(HistoryWindow.Utc(window.EndExclusiveSeconds) == "2026-10-05T22:58:00Z");
        Check(HistoryWindow.Utc(window.RequestEndSeconds) == "2026-10-05T22:57:59Z");
        Check(window.EndExclusiveSeconds - window.StartSeconds == 600);
        window.ValidateAt(Clock); window.ValidateAt(Clock.AddMinutes(15));
        bool refused = false; try { window.ValidateAt(Clock.AddSeconds(-1)); } catch (ArgumentException) { refused = true; } Check(refused);
        refused = false; try { window.ValidateAt(Clock.AddMinutes(15).AddTicks(1)); } catch (ArgumentException) { refused = true; } Check(refused);
        var audit = Ready(); for (int i = 0; i < 10; i++) Check(audit.Accept(Row(i), true, 0));
        Check(audit.Rows == 10 && audit.MissingSlots == 0 && audit.TotalVolume == 70);
        Check(audit.Complete(Terminal(), true, 0)); Check(audit.Observed); Check(audit.RequestCount == 1); Check(audit.Callbacks == 11);
        Check(!audit.AdmitRequest(delegate { throw new Exception("second-request"); }));
        // Sparse bars are valid historical observations, not coverage proof; terminal-empty is inconclusive.
        audit = Ready(); Check(audit.Accept(Row(2), true, 0)); Check(audit.Accept(Row(8), true, 0)); Check(audit.Complete(Terminal(), true, 0));
        Check(audit.Observed && audit.Rows == 2 && audit.MissingSlots == 8 && audit.TotalVolume == 14);
        audit = Ready(); Check(audit.Complete(Terminal(), true, 0)); Check(!audit.Observed && audit.Rows == 0 && audit.MissingSlots == 10);
        audit = Ready(); Check(audit.Accept(Row(3), true, 0)); Check(audit.Accept(Row(1), true, 0)); Check(audit.Accept(Row(1), true, 0));
        Check(audit.OutOfOrder == 1 && audit.Duplicates == 1 && audit.Rows == 2 && audit.TotalVolume == 14);
        var overlap = Row(1); overlap.Close = 101; Check(!audit.Accept(overlap, true, 0)); Check(audit.StopReason == "history-overlap-conflict");
        Check(!audit.Complete(Terminal(), true, 0)); Check(!audit.Observed);
        RejectRow(delegate(HistoryRow r) { r.Exchange = "OTHER"; }, "history-row-identity");
        RejectRow(delegate(HistoryRow r) { r.Symbol = "ESZ6"; }, "history-row-identity");
        RejectRow(delegate(HistoryRow r) { r.IsMinute = false; }, "history-row-identity");
        RejectRow(delegate(HistoryRow r) { r.Minutes = 5; }, "history-row-identity");
        RejectRow(delegate(HistoryRow r) { r.CustomSession = true; }, "history-row-identity");
        RejectRow(delegate(HistoryRow r) { r.StartSeconds--; }, "history-row-time");
        RejectRow(delegate(HistoryRow r) { r.StartSeconds = Window().EndExclusiveSeconds; }, "history-row-time");
        RejectRow(delegate(HistoryRow r) { r.StartUsecs = 1000000; }, "history-row-time");
        RejectRow(delegate(HistoryRow r) { r.EndSeconds = r.StartSeconds - 1; }, "history-row-time");
        RejectRow(delegate(HistoryRow r) { r.EndSeconds = r.StartSeconds + 61; }, "history-row-time");
        RejectRow(delegate(HistoryRow r) { r.EndUsecs = -1; }, "history-row-time");
        RejectRow(delegate(HistoryRow r) { r.EndSeconds = 0; r.EndUsecs = 1; }, "history-row-time");
        RejectRow(delegate(HistoryRow r) { r.High = 101; }, "history-row-values");
        RejectRow(delegate(HistoryRow r) { r.Low = 101; }, "history-row-values");
        RejectRow(delegate(HistoryRow r) { r.Open = double.NaN; }, "history-row-values");
        RejectRow(delegate(HistoryRow r) { r.Close = double.PositiveInfinity; }, "history-row-values");
        RejectRow(delegate(HistoryRow r) { r.Volume = -1; }, "history-row-values");
        RejectRow(delegate(HistoryRow r) { r.Trades = -1; }, "history-row-values");
        audit = Ready(); Check(!audit.Accept(Row(0), false, 0)); Check(audit.StopReason == "history-row-identity");
        audit = Ready(); var absentEnd = Row(0); absentEnd.EndSeconds = 0; Check(audit.Accept(absentEnd, true, 0)); Check(audit.MissingEndTimestamp == 1);
        audit = Ready(); var overflow = Row(0); overflow.Volume = long.MaxValue; Check(audit.Accept(overflow, true, 0));
        Check(!audit.Accept(Row(1), true, 0)); Check(audit.StopReason == "history-volume-overflow");
        RejectTerminal(delegate(HistoryTerminal t) { t.Symbol = "ESZ6"; });
        RejectTerminal(delegate(HistoryTerminal t) { t.StartSeconds++; });
        RejectTerminal(delegate(HistoryTerminal t) { t.EndSeconds++; });
        RejectTerminal(delegate(HistoryTerminal t) { t.Minutes = 5; });
        RejectTerminal(delegate(HistoryTerminal t) { t.Profile = true; });
        RejectTerminal(delegate(HistoryTerminal t) { t.StartUsecs = 1; });
        audit = Ready(); Check(!audit.Complete(Terminal(), false, 0)); Check(audit.StopReason == "history-terminal-mismatch");
        audit = Ready(); var error = Terminal(); error.RpCode = 7; Check(!audit.Complete(error, true, 0)); Check(audit.RpCode == 7 && !audit.Observed);
        audit = new HistoryAudit(Window(), "CME", "NQZ6"); Check(!audit.Accept(Row(0), true, 0)); Check(audit.StopReason == "history-unrequested-callback");
        audit = new HistoryAudit(Window(), "CME", "NQZ6"); Check(audit.Tick(14.999, 0)); Check(!audit.CompleteLogin(15));
        Check(!audit.AdmitRequest(delegate { throw new Exception("late-login-request"); }));
        audit = Ready(); Check(audit.Tick(16, 29.999)); Check(!audit.Tick(16, 30)); Check(audit.StopReason == "history-request-timeout");
        audit = Ready(); Check(audit.Accept(Row(0), true, 29.999)); Check(!audit.Complete(Terminal(), true, 30)); Check(!audit.Observed);
        audit = Ready(); Check(!audit.Accept(Row(0), true, 30)); Check(audit.StopReason == "history-request-timeout");
        RejectTerminal(delegate(HistoryTerminal t) { t.IsMinute = false; });
        RejectTerminal(delegate(HistoryTerminal t) { t.CustomSession = true; });
        RejectTerminal(delegate(HistoryTerminal t) { t.Exchange = "OTHER"; });
        // Identical duplicate traffic is bounded independently of unique row count.
        audit = Ready(); for (int i = 0; i < 128; i++) Check(audit.Accept(Row(0), true, 0));
        Check(!audit.Accept(Row(0), true, 0)); Check(audit.Callbacks == 128 && audit.Rows == 1 && audit.StopReason == "history-callback-cap");
        audit = Ready(); var wide = Row(0); wide.Open = double.MaxValue; wide.High = double.MaxValue; wide.Low = 1; wide.Close = 1;
        int accepted = 0; while (audit.Accept(wide, true, 0)) accepted++;
        Check(accepted > 10 && accepted < 128 && audit.StopReason == "history-byte-cap" && audit.NormalizedBytes <= 8192);
        // Deterministic cancellation between stale readiness observation and request admission.
        audit = new HistoryAudit(Window(), "CME", "NQZ6"); Check(audit.CompleteLogin(1));
        var ready = new ManualResetEvent(false); var go = new ManualResetEvent(false); bool called = false;
        var thread = new Thread(delegate() { bool stale = audit.LoginCompletedAt.HasValue; ready.Set(); go.WaitOne(); if (stale) audit.AdmitRequest(delegate { called = true; }); });
        thread.Start(); Check(ready.WaitOne(1000)); audit.Stop("history-operator-cancel"); go.Set(); Check(thread.Join(1000)); Check(!called && audit.RequestCount == 0);
        ready.Dispose(); go.Dispose();
        Console.WriteLine("Passed " + checks + " SDK-free history assertions; synthetic only."); return 0;
    }
}

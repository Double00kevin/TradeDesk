using System;
using System.Threading;
using TradeDesk.PluginProbe;
class PolicyChecks
{
    static int checks;
    static void Check(bool ok) { checks++; if (!ok) throw new Exception("check-" + checks); }
    static void Reject(string text) { bool rejected = false; try { ProbeConfig.Parse(text); } catch (ArgumentException) { rejected = true; } Check(rejected); }
    static int Main(string[] args)
    {
        if (args.Length == 2 && args[0] == "--plan")
        {
            try { Console.WriteLine(ProbeConfig.Read(args[1]).Disclosure()); return 0; }
            catch { Console.WriteLine("Configuration invalid or unresolved; no SDK loaded."); return 2; }
        }
        // Independent expected boundaries; addresses are synthetic parser fixtures only.
        string valid = "Exchange=CME\nSymbol=NQZ6\nDomainName=fixture\nDmnSrvrAddr=domain.example:1\nLicSrvrAddr=license.example:2\nLocBrokAddr=broker.example:3\nLoggerAddr=logger.example:4\nConfigurationSource=synthetic-test";
        var config = ProbeConfig.Parse(valid);
        Check(config.Values["Symbol"] == "NQZ6");
        Check(config.Disclosure().Contains("127.0.0.1:3010"));
        Check(config.Disclosure().Contains("TS/PnL/history/repository: omitted"));
        Reject(valid + "\nPassword=secret"); Reject(valid + "\nExchange=CME");
        Reject(valid.Replace("NQZ6", "NQ")); Reject(valid.Replace("license.example:2", "user:password@host:2"));
        Reject(valid.Replace("license.example:2", "host:65536")); Reject(valid.Replace("fixture", "TODO"));
        Reject(valid.Replace("DomainName=fixture\n", "")); Reject(new string('x', 16385));
        var p = new FinitePolicy(); Check(p.Tick(14.999, 0)); Check(!p.Tick(15, 0));
        Check(p.StopReason == "login-timeout"); Check(!p.AcceptEvent()); Check(p.Events == 0);
        p = new FinitePolicy(); Check(p.CompleteLogin(1)); Check(p.Tick(1, 59.999)); Check(!p.Tick(1, 60));
        Check(p.StopReason == "observation-complete");
        p = new FinitePolicy(); for (int i = 0; i < 10000; i++) Check(p.AcceptEvent());
        Check(p.Events == 10000); Check(!p.AcceptEvent()); Check(p.StopReason == "event-cap");
        p = new FinitePolicy(); p.Stop("forced-logout"); p.Stop("later-error"); Check(p.StopReason == "forced-logout");
        p = new FinitePolicy(); Check(!p.CompleteLogin(16)); Check(!p.Tick(16, 0)); Check(!p.LoginCompletedAt.HasValue);
        Check(p.StopReason == "login-timeout");
        p = new FinitePolicy(); Check(!p.CompleteLogin(15)); Check(!p.AdmitSubscription(delegate { throw new Exception("late-admission"); }));
        p = new FinitePolicy(); Check(p.CompleteLogin(14.999)); Check(p.Tick(16, 0)); Check(p.LoginCompletedAt == 14.999);
        // Reproduce stop in the gap between a stale readiness observation and admission.
        p = new FinitePolicy(); Check(p.CompleteLogin(1));
        var readySeen = new ManualResetEvent(false); var allowAdmission = new ManualResetEvent(false);
        bool invoked = false, admitted = true;
        var caller = new Thread(delegate() {
            bool staleReady = p.LoginCompletedAt.HasValue;
            readySeen.Set(); allowAdmission.WaitOne();
            if (staleReady) admitted = p.AdmitSubscription(delegate { invoked = true; });
        });
        caller.Start(); Check(readySeen.WaitOne(1000)); p.Stop("forced-logout"); allowAdmission.Set();
        Check(caller.Join(1000)); Check(!invoked && !admitted); Check(p.StopReason == "forced-logout");
        readySeen.Dispose(); allowAdmission.Dispose();
        p = new FinitePolicy(); Check(p.CompleteLogin(1)); int calls = 0;
        Check(p.AdmitSubscription(delegate { calls++; })); p.Stop("operator-cancel");
        Check(!p.AdmitSubscription(delegate { calls++; })); Check(calls == 1);
        Console.WriteLine("Passed " + checks + " SDK-free config/finite-policy assertions; synthetic only."); return 0;
    }
}

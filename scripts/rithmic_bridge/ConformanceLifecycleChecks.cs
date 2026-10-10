using System;
using TradeDesk.RithmicConformance;
public static class ConformanceLifecycleChecks {
    static void Check(bool value){if(!value)throw new Exception("SDK-free lifecycle assertion failed");}
    public static int Main(){
        foreach(string alert in new[]{"ConnectionBroken","ConnectionClosed","QuietHeartbeat"}){
            var c=new Lifecycle();c.SetPhase("login");c.Alert(false,alert,"TradingSystem",7);
            Check(!c.LoggedIn&&c.Reason=="disconnect");Check(c.Drain()[0]=="diagnostic|1|login|session|"+alert+"|TradingSystem|7");
        }
        var login=new Lifecycle();Check(login.BeginLogin());login.Alert(false,"ConnectionOpened","TradingSystem",0);Check(!login.LoggedIn&&login.Reason==null);
        login.Alert(false,"LoginComplete","MarketData",0);Check(!login.LoggedIn);
        login.Alert(false,"LoginComplete","TradingSystem",0);Check(login.LoggedIn&&login.Reason==null);
        login.SetPhase("idle");login.Alert(false,"ForcedLogout","TradingSystem",0);Check(login.Reason=="forced-logout");
        login.SetPhase("cleanup");login.Alert(false,"ConnectionClosed","TradingSystem",0);Check(login.Reason=="forced-logout");Check(login.Drain().Length==6);
        var first=new Lifecycle();first.Alert(false,"ConnectionBroken","TradingSystem",1);first.Alert(false,"LoginFailed","TradingSystem",2);
        first.Alert(false,"LoginComplete","TradingSystem",0);Check(first.Reason=="disconnect"&&!first.LoggedIn);
        var admin=new Lifecycle();admin.Alert(true,"LoginFailed","Undefined",-1);Check(admin.Reason=="administrative-error");
        var sanitize=new Lifecycle();sanitize.Alert(false,"SYNTHETIC_SECRET","SYNTHETIC_SECRET",0);Check(sanitize.Drain()[0]=="diagnostic|1|constructor|session|Other|Other|0");
        var cap=new Lifecycle();for(int i=0;i<65;i++)cap.Alert(false,"ConnectionOpened","TradingSystem",0);Check(cap.Reason=="diagnostic-cap"&&cap.Drain().Length==64);
        Check(Transport.Classify(null)=="no-detail|0");Check(Transport.Classify("SYNTHETIC_PASSWORD=10061 account=123456\nraw injected output")=="unclassified-detail|0");
        Check(Transport.Classify("SocketException: actively refused; password=SYNTHETIC_SECRET")=="socket-refused|10061");
        Check(Transport.Classify("System.Net.Sockets.SocketException ConnectionReset\naccount=SYNTHETIC_SECRET")=="socket-reset|10054");
        Check(Transport.Classify("SocketException HostNotFound")=="socket-name-resolution|11001");
        Check(Transport.Classify("SocketError.TimedOut")=="socket-timeout|10060");
        Check(Transport.Classify("SocketException NetworkUnreachable")=="socket-network-unreachable|10051");
        Check(Transport.Classify("RemoteCertificateChainErrors password=SYNTHETIC_SECRET")=="tls-certificate-validation|0");
        Check(Transport.Classify("RemoteCertificateNameMismatch")=="tls-certificate-name|0");
        Check(Transport.Classify("AuthenticationException: secret=SYNTHETIC_SECRET")=="tls-handshake|0");
        Check(Transport.Classify(new string('x',2049)+"RemoteCertificateChainErrors")=="oversized-detail|0");
        var detailCap=new Lifecycle();for(int i=0;i<17;i++)detailCap.Alert(true,"ConnectionClosed","Undefined",0,"SYNTHETIC_SECRET");
        Check(detailCap.Reason=="transport-cap");var frames=detailCap.Drain();Check(frames.Length==33);
        foreach(string frame in frames)Check(frame.IndexOf("SYNTHETIC_SECRET",StringComparison.Ordinal)<0);
        Check((int)System.Net.Sockets.SocketError.ConnectionRefused==10061&&(int)System.Net.Sockets.SocketError.TimedOut==10060&&(int)System.Net.Sockets.SocketError.ConnectionReset==10054&&(int)System.Net.Sockets.SocketError.HostNotFound==11001&&(int)System.Net.Sockets.SocketError.NetworkUnreachable==10051);
        double now=100;var recovery=new Lifecycle(()=>now);Check(recovery.BeginLogin());recovery.SetPhase("login-wait");
        now=101;recovery.Alert(false,"ConnectionBroken","TradingSystem",0);Check(recovery.Reason==null&&!recovery.LoggedIn);
        now=110;recovery.Alert(false,"ConnectionOpened","TradingSystem",0);Check(recovery.Reason==null&&!recovery.LoggedIn);
        now=114.999;recovery.Alert(false,"LoginComplete","TradingSystem",0);Check(recovery.LoggedIn&&recovery.Reason==null);
        recovery.SetPhase("idle");recovery.Alert(false,"ConnectionBroken","TradingSystem",0);Check(recovery.Reason=="disconnect");
        now=0;var repeated=new Lifecycle(()=>now);Check(repeated.BeginLogin());
        foreach(double at in new[]{1.0,7.0,14.0}){now=at;repeated.Alert(false,"ConnectionBroken","TradingSystem",0);Check(repeated.Reason==null);repeated.Alert(false,"ConnectionOpened","TradingSystem",0);}
        Check(!repeated.BeginLogin());now=15;Check(!repeated.TickLogin()&&repeated.Reason=="login-timeout");
        repeated.Alert(false,"LoginComplete","TradingSystem",0);Check(!repeated.LoggedIn);
        now=30;var late=new Lifecycle(()=>now);Check(late.BeginLogin());now=45;late.Alert(false,"LoginComplete","TradingSystem",0);Check(!late.LoggedIn&&late.Reason=="login-timeout");
        now=0;var wrong=new Lifecycle(()=>now);Check(wrong.BeginLogin());wrong.Alert(false,"LoginComplete","MarketData",0);Check(!wrong.LoggedIn&&wrong.Reason==null);now=15;Check(!wrong.TickLogin());
        foreach(string terminal in new[]{"LoginFailed","ForcedLogout","ServiceError","ShutdownSignal","ConnectionClosed","QuietHeartbeat"}){
            now=0;var c=new Lifecycle(()=>now);Check(c.BeginLogin());c.Alert(false,"ConnectionBroken","TradingSystem",0);c.Alert(false,terminal,"TradingSystem",0);Check(c.Reason!=null);
            c.Alert(false,"LoginComplete","TradingSystem",0);Check(!c.LoggedIn);
        }
        foreach(string stop in new[]{"operator-stop","owner-closed","control-failed","owner-heartbeat-timeout"}){
            now=0;var c=new Lifecycle(()=>now);Check(c.BeginLogin());c.Alert(false,"ConnectionBroken","TradingSystem",0);c.Stop(stop);c.Alert(false,"LoginComplete","TradingSystem",0);Check(c.Reason==stop&&!c.LoggedIn);
        }
        now=0;var otherBroken=new Lifecycle(()=>now);Check(otherBroken.BeginLogin());otherBroken.Alert(false,"ConnectionBroken","MarketData",0);Check(otherBroken.Reason=="disconnect");
        now=0;var adminRecovery=new Lifecycle(()=>now);Check(adminRecovery.BeginLogin());adminRecovery.Alert(false,"ConnectionBroken","TradingSystem",0);adminRecovery.Alert(true,"LoginFailed","Undefined",0);Check(adminRecovery.Reason=="administrative-error");
        Console.WriteLine("SDK-free conformance lifecycle checks passed: exact failure alerts/stages, TS-only completion, first cause, cleanup, admin, sanitization,64-event cap.");return 0;
    }
}

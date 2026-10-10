using System;
using System.Diagnostics;
using System.Threading;
using com.omnesys.rapi;
using TradeDesk.PluginProbe;

namespace TradeDesk.RithmicConformance {
    sealed class Callbacks : RCallbacks {
        internal readonly Lifecycle State=new Lifecycle();
        internal object Gate {get{return State.Gate;}}internal bool LoggedIn {get{return State.LoggedIn;}}internal string Reason {get{return State.Reason;}}
        internal void Stop(string reason){State.Stop(reason);}
        public override void Alert(AlertInfo x){State.Alert(false,x.AlertType.ToString(),x.ConnectionId.ToString(),x.RpCode,x.Message);}
        // Unsolicited callbacks, including account data, are neither requested nor serialized.
    }
    sealed class Admin : AdmCallbacks {
        readonly Callbacks c;internal Admin(Callbacks value){c=value;}
        public override void Alert(AlertInfo x){c.State.Alert(true,x.AlertType.ToString(),x.ConnectionId.ToString(),x.RpCode,x.Message);}
    }
    public static class Worker {
        static void Status(string value){Console.Out.WriteLine(value);Console.Out.Flush();}
        static void Diagnostics(Callbacks c){foreach(string line in c.State.Drain())Status(line);}
        public static int Run(ProbeConfig config,string user,string password,int seconds,Timer watchdog,string logPath){
            var c=new Callbacks();REngine engine=null;Timer loginGuard=null;bool cleanup=true;long heartbeat=Stopwatch.GetTimestamp();
            var control=new Thread(delegate(){try{string line;while((line=TradeDesk.RithmicBridge.Bootstrap.ReadLineBounded(Console.In,128))!=null){
                if(line=="STOP"){c.Stop("operator-stop");return;}if(line!="HEARTBEAT"){c.Stop("invalid-control");return;}Interlocked.Exchange(ref heartbeat,Stopwatch.GetTimestamp());
            }c.Stop("owner-closed");}catch{c.Stop("control-failed");}});control.IsBackground=true;control.Start();
            var clock=new Stopwatch();
            try {
                Status("connecting");
                engine=new REngine(new REngineParams {AppName="kehi:TradeDesk.RithmicBridge",AppVersion="0.1.0",AdmCallbacks=new Admin(c),DomainName=config.Values["DomainName"],
                    DmnSrvrAddr=config.Values["DmnSrvrAddr"],LicSrvrAddr=config.Values["LicSrvrAddr"],LocBrokAddr=config.Values["LocBrokAddr"],LoggerAddr=config.Values["LoggerAddr"],LogFilePath=logPath,UseTraceSource=false});
                Diagnostics(c);Status("test-ts-login-starting");watchdog.Change(20000,Timeout.Infinite);
                if(!c.State.BeginLogin())throw new OperationCanceledException();
                loginGuard=new Timer(delegate {c.State.TickLogin();},null,15000,Timeout.Infinite);
                engine.login(c,"","","","","",user,password,"login_agent_opc","","","","","");
                user=null;password=null;
                Diagnostics(c);c.State.SetPhase("login-wait");
                while(true){Diagnostics(c);lock(c.Gate){if(!c.State.TickLogin()||c.Reason!=null)throw new OperationCanceledException();if(c.LoggedIn)break;}
                    if((Stopwatch.GetTimestamp()-Interlocked.Read(ref heartbeat))/(double)Stopwatch.Frequency>10){c.Stop("owner-heartbeat-timeout");throw new OperationCanceledException();}Thread.Sleep(20);}
                loginGuard.Change(Timeout.Infinite,Timeout.Infinite);c.State.SetPhase("idle");Status("test-ts-login-complete");watchdog.Change((seconds+10)*1000,Timeout.Infinite);clock.Restart();
                double nextStatus=30;
                while(true){Diagnostics(c);lock(c.Gate)if(c.Reason!=null)break;
                    if(clock.Elapsed.TotalSeconds>=seconds){c.Stop("lifetime-complete");break;}
                    if((Stopwatch.GetTimestamp()-Interlocked.Read(ref heartbeat))/(double)Stopwatch.Frequency>10){c.Stop("owner-heartbeat-timeout");break;}
                    if(clock.Elapsed.TotalSeconds>=nextStatus){Status("test-ts-idle");nextStatus+=30;}Thread.Sleep(20);
                }
            }catch{c.Stop("sdk-error");}
            finally{
                user=null;password=null;if(loginGuard!=null)loginGuard.Dispose();watchdog.Change(10000,Timeout.Infinite);Diagnostics(c);c.State.SetPhase("cleanup");
                if(engine!=null){try{engine.logout();}catch{cleanup=false;}try{engine.shutdown();}catch{cleanup=false;}}
                Diagnostics(c);Status(c.Reason??"sdk-error");Status(cleanup?"cleanup-returned":"cleanup-incomplete");
            }
            return cleanup&&(c.Reason=="operator-stop"||c.Reason=="lifetime-complete")?0:2;
        }
    }
}

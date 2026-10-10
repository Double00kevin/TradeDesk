using System;
using System.Collections.Generic;
using System.Globalization;
using System.Diagnostics;

namespace TradeDesk.RithmicConformance {
    // SDK-free, fixed vocabulary: never accepts SDK message/user/account strings.
    public sealed class Lifecycle {
        public readonly object Gate=new object();
        readonly Queue<string> diagnostics=new Queue<string>();int ordinal,transportOrdinal;
        readonly Func<double> now;double? loginDeadline;
        public const double LoginSeconds=15;
        public string Phase="constructor",Reason;public bool LoggedIn {get;private set;}
        public Lifecycle(){var clock=Stopwatch.StartNew();now=()=>clock.Elapsed.TotalSeconds;}
        public Lifecycle(Func<double> clock){now=clock;}
        public void Stop(string reason){lock(Gate)if(Reason==null)Reason=reason;}
        public void SetPhase(string phase){lock(Gate)Phase=phase;}
        public bool BeginLogin(){lock(Gate){
            if(loginDeadline.HasValue||Reason!=null)return false;
            Phase="login";loginDeadline=now()+LoginSeconds;return true;
        }}
        void ExpireLogin(){if(!LoggedIn&&loginDeadline.HasValue&&now()>=loginDeadline.Value)Stop("login-timeout");}
        public bool TickLogin(){lock(Gate){ExpireLogin();return Reason==null;}}
        public void Alert(bool admin,string alert,string connection,int rp,string message=null){lock(Gate){
            if(ordinal>=64){Stop("diagnostic-cap");return;}
            if(Array.IndexOf(new[]{"ConnectionOpened","ConnectionClosed","ConnectionBroken","LoginComplete","LoginFailed","ForcedLogout","QuietHeartbeat","ServiceError","ShutdownSignal"},alert)<0)alert="Other";
            if(Array.IndexOf(new[]{"Undefined","MarketData","TradingSystem","History","PnL","Repository"},connection)<0)connection="Other";
            diagnostics.Enqueue("diagnostic|"+(++ordinal).ToString(CultureInfo.InvariantCulture)+"|"+Phase+"|"+(admin?"admin":"session")+"|"+alert+"|"+connection+"|"+rp.ToString(CultureInfo.InvariantCulture));
            if(alert=="ConnectionBroken"||alert=="ConnectionClosed"||alert=="QuietHeartbeat"||alert=="LoginFailed"||alert=="ServiceError"){
                if(transportOrdinal>=16)Stop("transport-cap");
                else diagnostics.Enqueue("transport|"+(++transportOrdinal).ToString(CultureInfo.InvariantCulture)+"|"+Phase+"|"+(admin?"admin":"session")+"|"+Transport.Classify(message));
            }
            if(Phase=="cleanup")return; // observe shutdown alerts, preserve first cause
            ExpireLogin();
            if(admin){if(alert=="ForcedLogout"||alert=="LoginFailed"||alert=="ServiceError"||alert=="ShutdownSignal")Stop("administrative-error");return;}
            if(alert=="LoginComplete"&&connection=="TradingSystem"&&Reason==null&&loginDeadline.HasValue)LoggedIn=true;
            else if(alert=="ForcedLogout")Stop("forced-logout");
            else if(alert=="LoginFailed")Stop("login-rejected");
            else if(alert=="ConnectionBroken"){
                // SDK automatically recovers and reauthenticates. Never call login
                // again or renew the initial absolute deadline on any callback.
                if(!(connection=="TradingSystem"&&!LoggedIn&&Reason==null&&loginDeadline.HasValue&&(Phase=="login"||Phase=="login-wait")))Stop("disconnect");
            }
            else if(alert=="ConnectionClosed"||alert=="QuietHeartbeat")Stop("disconnect");
            else if(alert=="ServiceError"||alert=="ShutdownSignal")Stop("sdk-error");
        }}
        public string[] Drain(){lock(Gate){var result=diagnostics.ToArray();diagnostics.Clear();return result;}}
    }
}

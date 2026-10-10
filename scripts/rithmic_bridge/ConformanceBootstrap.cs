using System;
using System.IO;
using System.Reflection;
using System.Text;
using System.Web.Script.Serialization;
using TradeDesk.PluginProbe;

namespace TradeDesk.RithmicConformance {
    // No SDK reference: validate the explicit foreground request before loading Worker.
    public static class Bootstrap {
        public static int Main(string[] args) {
            try {
                if(args.Length!=1||args[0]!="--stdio"||!Console.IsInputRedirected||!Console.IsOutputRedirected)return 2;
                Console.InputEncoding=new UTF8Encoding(false);Console.OutputEncoding=new UTF8Encoding(false);
                var request=new JavaScriptSerializer().Deserialize<System.Collections.Generic.Dictionary<string,object>>(
                    TradeDesk.RithmicBridge.Bootstrap.ReadLineBounded(Console.In,32768));
                bool logging=request.ContainsKey("sdkLogPath");
                bool auxiliary=request.ContainsKey("auxConnectionLog");
                if(auxiliary&&(!logging||!(request["auxConnectionLog"] is bool)||!(bool)request["auxConnectionLog"]))return 2;
                if(request.Count!=(auxiliary?8:logging?7:6)||Convert.ToInt32(request["v"])!=1||(string)request["authorize"]!=(auxiliary?"test-ts-idle-aux-local-log-foreground-confirmed":logging?"test-ts-idle-local-log-foreground-confirmed":"test-ts-idle-foreground-confirmed"))return 2;
                var config=ProbeConfig.Parse((string)request["config"]);
                if(config.Values["DomainName"]!="rithmic_uat_dmz_domain")return 2;
                string hosts="rituz00100.00.rithmic.com:{0}~rituz00100.00.rithmic.net:{0}~rituz00100.00.theomne.net:{0}~rituz00100.00.theomne.com:{0}";
                if(config.Values["DmnSrvrAddr"]!=string.Format(hosts,65000)||config.Values["LicSrvrAddr"]!=string.Format(hosts,56000)||
                   config.Values["LocBrokAddr"]!="rituz00100.00.rithmic.com:64100"||config.Values["LoggerAddr"]!=string.Format(hosts,45454))return 2;
                string user=(string)request["user"],password=(string)request["password"];
                int seconds=Convert.ToInt32(request["seconds"]);
                if(user.Length<1||user.Length>256||password.Length<1||password.Length>256||seconds<60||seconds>3600)return 2;
                string logPath=null;
                if(logging)logPath=LogPolicy.Validate(Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"..","..","..","runtime","rithmic-conformance-diagnostics"),(string)request["sdkLogPath"],seconds);
                request.Clear();
                // This process only, before SDK assembly load/first REngine. An
                // inherited flag can never silently enable auxiliary capture.
                Environment.SetEnvironmentVariable("RAPI_ENABLE_AUX_CONNECTION_LOG",auxiliary?"yes":null);
                using(var watchdog=new System.Threading.Timer(delegate {Environment.Exit(4);},null,25000,System.Threading.Timeout.Infinite)) {
                    var type=Assembly.LoadFrom(Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"TradeDesk.RithmicConformance.Worker.dll")).GetType("TradeDesk.RithmicConformance.Worker",true);
                    return (int)type.GetMethod("Run").Invoke(null,new object[]{config,user,password,seconds,watchdog,logPath});
                }
            } catch {Console.Error.WriteLine("Conformance refused or failed; details withheld.");return 2;}
        }
    }
}

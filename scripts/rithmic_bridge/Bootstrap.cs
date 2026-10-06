using System;
using System.IO;
using System.Reflection;
using System.Runtime.CompilerServices;
using System.Text;
using System.Web.Script.Serialization;
using TradeDesk.PluginProbe;

namespace TradeDesk.RithmicBridge {
    // SDK-free entry point. This is IPC-only: the foreground supervisor performs
    // disclosure/confirmation/hidden credential entry. No SDK reference in bootstrap.
    public static class Bootstrap {
        public static string ReadLineBounded(TextReader input, int max) {
            var b=new StringBuilder(); int c;
            while((c=input.Read())!=-1 && c!='\n') { if(b.Length>=max)throw new ArgumentException("ipc-limit"); if(c!='\r')b.Append((char)c); }
            if(c==-1 && b.Length==0)return null; return b.ToString();
        }
        public static int Main(string[] args) {
            try {
                if(args.Length!=1||args[0]!="--stdio"||!Console.IsInputRedirected||!Console.IsOutputRedirected)return 2;
                Console.InputEncoding=new UTF8Encoding(false);Console.OutputEncoding=new UTF8Encoding(false);
                var json=new JavaScriptSerializer { MaxJsonLength=32768, RecursionLimit=8 };
                var request=json.Deserialize<System.Collections.Generic.Dictionary<string,object>>(ReadLineBounded(Console.In,32768));
                if(request.Count!=7 || Convert.ToInt32(request["v"])!=1 || (string)request["authorize"]!="foreground-confirmed")return 2;
                ProbeConfig config=ProbeConfig.Parse((string)request["config"]);
                string user=(string)request["user"], password=(string)request["password"];
                if(user.Length<1||user.Length>256||password.Length<1||password.Length>256)return 2;
                long epoch=Convert.ToInt64(request["epoch"]); int end=Convert.ToInt32(request["end"]);
                if(epoch<1||end%60!=0||end<600||end>=DateTimeOffset.UtcNow.ToUnixTimeSeconds())return 2;
                request.Clear(); return Invoke(config,user,password,epoch,end);
            } catch { Console.Error.WriteLine("Bridge bootstrap refused or failed; details withheld."); return 2; }
        }
        [MethodImpl(MethodImplOptions.NoInlining)]
        static int Invoke(ProbeConfig config,string user,string password,long epoch,int end) {
            var path=Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"TradeDesk.RithmicBridge.Worker.dll");
            using(var deadline=new System.Threading.Timer(delegate { Environment.Exit(4); },null,25000,System.Threading.Timeout.Infinite)) {
                var type=Assembly.LoadFrom(path).GetType("TradeDesk.RithmicBridge.Worker",true);
                // Worker replaces constructor watchdog with per-stage/liveness bounds.
                return (int)type.GetMethod("Run").Invoke(null,new object[]{config,user,password,epoch,end,deadline});
            }
        }
    }
}

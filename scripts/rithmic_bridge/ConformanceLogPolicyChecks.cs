using System;
using System.IO;
using TradeDesk.RithmicConformance;
public static class ConformanceLogPolicyChecks {
    static void Check(bool condition){if(!condition)throw new Exception("SDK-free log path assertion failed");}
    static void Refuse(string root,string path,int seconds){bool refused=false;try{LogPolicy.Validate(root,path,seconds);}catch(ArgumentException){refused=true;}Check(refused);}
    public static int Main(){
        var root=Path.Combine(Path.GetTempPath(),"tradedesk-log-policy-"+Guid.NewGuid().ToString("N"));
        var parent=Path.Combine(root,"20261006T220510Z-"+Guid.NewGuid().ToString("N"));Directory.CreateDirectory(parent);
        var path=Path.Combine(parent,"rapi");Check(LogPolicy.Validate(root,path,60)==Path.GetFullPath(path));
        Refuse(root,path,1800);Refuse(root,Path.Combine(parent,"other"),60);Refuse(root,Path.Combine(root,"rapi"),60);
        Refuse(root,Path.Combine(root,"missing","rapi"),60);Refuse(Path.Combine(root,"other-root"),path,60);
        File.WriteAllText(Path.Combine(parent,"rapi.000"),"SYNTHETIC_EXISTING_LOG");Refuse(root,path,60);
        // Temporary SDK-free fixture only; no runtime/user capture is deleted.
        Check(Path.GetFullPath(root).StartsWith(Path.GetFullPath(Path.GetTempPath()),StringComparison.OrdinalIgnoreCase)&&Path.GetFileName(root).StartsWith("tradedesk-log-policy-",StringComparison.Ordinal));
        Directory.Delete(root,true);
        Console.WriteLine("SDK-free log policy checks passed: fresh numbered-log basename,60-second opt-in, scoped path, missing/occupied directory refusal.");return 0;
    }
}

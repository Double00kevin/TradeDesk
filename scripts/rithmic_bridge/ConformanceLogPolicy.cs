using System;
using System.IO;
using System.Text.RegularExpressions;
namespace TradeDesk.RithmicConformance {
    // SDK-free path gate. SDK must never append to an existing capture.
    public static class LogPolicy {
        public static string Validate(string root,string candidate,int seconds){
            if(seconds!=60||string.IsNullOrEmpty(candidate))throw new ArgumentException("log-opt-in");
            root=Path.GetFullPath(root).TrimEnd(Path.DirectorySeparatorChar);
            string path=Path.GetFullPath(candidate),parent=Path.GetDirectoryName(path);
            if(Path.GetFileName(path)!="rapi"||!string.Equals(Path.GetDirectoryName(parent),root,StringComparison.OrdinalIgnoreCase)||
                !Regex.IsMatch(Path.GetFileName(parent),"^[0-9]{8}T[0-9]{6}Z-[a-f0-9]{32}\\z"))throw new ArgumentException("log-path");
            if(!Directory.Exists(parent)||Directory.GetFileSystemEntries(parent).Length!=0)throw new ArgumentException("log-directory-not-fresh");
            // No redirected roots/capture folders; ancestors through runtime also checked.
            var node=new DirectoryInfo(parent);
            for(int i=0;i<4&&node!=null;i++,node=node.Parent)
                if((node.Attributes&FileAttributes.ReparsePoint)!=0)throw new ArgumentException("log-path-redirected");
            return path;
        }
    }
}

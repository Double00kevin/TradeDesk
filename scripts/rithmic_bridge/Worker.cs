using System;
using System.Collections.Generic;
using System.Collections.Concurrent;
using System.Diagnostics;
using System.Threading;
using System.Web.Script.Serialization;
using com.omnesys.rapi;
using TradeDesk.PluginProbe;

namespace TradeDesk.RithmicBridge {
    sealed class Callbacks : RCallbacks {
        internal readonly object Gate=new object();
        internal readonly BlockingCollection<string> Queue=new BlockingCollection<string>(QueuePolicy.CallbackCapacity);
        internal readonly string[] Symbols={"NQZ6","ESZ6"};
        internal readonly Dictionary<string,object> Contexts=new Dictionary<string,object>();
        internal readonly HashSet<string> HistoryDone=new HashSet<string>(), BookDone=new HashSet<string>();
        internal bool Md,Ih; internal int? AggregatorCode; internal string StopReason;
        internal long ordinal,epoch; internal int start,end;
        internal Callbacks(long e,int last) { epoch=e;end=last;start=end-600;foreach(string s in Symbols)Contexts[s]=new object(); }
        internal bool Matches(string exchange,string symbol) { return exchange=="CME"&&Array.IndexOf(Symbols,symbol)>=0; }
        internal void Stop(string reason) { lock(Gate) { if(StopReason==null)StopReason=reason; } }
        internal void Send(string kind,string symbol,double source,object data,string basis="provider") {
            lock(Gate) {
                if(StopReason!=null && kind!="status")return;
                try {
                    double receipt=DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()/1000.0;
                    var frame=new Dictionary<string,object>{{"v",1},{"n",ordinal+1},{"epoch",epoch},{"kind",kind},{"instrument",symbol},
                        {"source_time",source>0?source:receipt},{"source_basis",source>0?basis:"receipt"},{"received_at",receipt},{"data",data}};
                    string line=new JavaScriptSerializer().Serialize(frame);
                    // Bounded admission backpressure for initial two-contract images.
                    // Output drains without Gate; no unbounded SDK callback wait.
                    string refusal=QueuePolicy.Admit(Queue,line);
                    if(refusal!=null) { Stop(refusal);return; } ordinal++;
                } catch { Stop("sdk-error"); }
            }
        }
        internal void Status(string state,string reason) { Send("status","bridge",0,new {state=state,reason=reason}); }
        public override void Alert(AlertInfo x) {
            lock(Gate) {
                if(x.AlertType==AlertType.LoginComplete) { if(x.ConnectionId==ConnectionId.MarketData)Md=true;if(x.ConnectionId==ConnectionId.History)Ih=true; }
                else if(x.AlertType==AlertType.ForcedLogout)Stop("forced-logout");
                else if(x.AlertType==AlertType.QuietHeartbeat) { Status("reconnecting","quiet-heartbeat");Stop("disconnect"); }
                else if(x.AlertType==AlertType.LoginFailed)Stop("login-rejected");
                else if(x.AlertType==AlertType.ConnectionBroken||x.AlertType==AlertType.ConnectionClosed)Stop("disconnect");
                else if(x.AlertType==AlertType.ServiceError||x.AlertType==AlertType.ShutdownSignal)Stop("sdk-error");
            }
        }
        public override void TradePrint(TradeInfo x) {
            if(Matches(x.Exchange,x.Symbol)&&x.CallbackType==CallbackType.Update)
                Send("trade",x.Symbol,x.SourceSsboe>0?x.SourceSsboe+x.SourceUsecs/1000000.0:x.Ssboe+x.Usecs/1000000.0,new {price=x.Price,size=x.Size},x.SourceSsboe>0?"exchange":"provider");
        }
        public override void BestBidQuote(BidInfo x) { if(Matches(x.Exchange,x.Symbol))Send("quote",x.Symbol,x.Ssboe+x.Usecs/1000000.0,new {side="bid",price=double.IsNaN(x.Price)?0:x.Price,size=x.Size,valid=!double.IsNaN(x.Price)}); }
        public override void BestAskQuote(AskInfo x) { if(Matches(x.Exchange,x.Symbol))Send("quote",x.Symbol,x.Ssboe+x.Usecs/1000000.0,new {side="ask",price=double.IsNaN(x.Price)?0:x.Price,size=x.Size,valid=!double.IsNaN(x.Price)}); }
        public override void BestBidAskQuote(BidInfo bid,AskInfo ask) { BestBidQuote(bid);BestAskQuote(ask); }
        public override void Aggregator(AggregatorInfo x) { lock(Gate)AggregatorCode=x.RpCode; }
        public override void Bar(BarInfo x) {
            lock(Gate) {
                if(!Matches(x.Exchange,x.Symbol)||!object.ReferenceEquals(x.Context,Contexts[x.Symbol])||x.Type!=BarType.Minute||x.SpecifiedMinutes!=1||x.CustomSession||
                    x.StartUsecs<0||x.StartUsecs>999999||x.StartSsboe<start||x.StartSsboe>=end||HistoryDone.Contains(x.Symbol)) { Stop("sdk-error");return; }
                int slot=x.StartSsboe-x.StartSsboe%60;
                Send("history_bar",x.Symbol,x.StartSsboe+x.StartUsecs/1000000.0,new {start=slot,end=slot+60,sdk_start=x.StartSsboe,sdk_start_usecs=x.StartUsecs,sdk_end=x.EndSsboe,sdk_end_usecs=x.EndUsecs,open=x.OpenPrice,high=x.HighPrice,low=x.LowPrice,close=x.ClosePrice,volume=x.Volume});
            }
        }
        public override void BarReplay(BarReplayInfo x) {
            lock(Gate) {
                if(!Matches(x.Exchange,x.Symbol)||!object.ReferenceEquals(x.Context,Contexts[x.Symbol])||x.Type!=BarType.Minute||x.SpecifiedMinutes!=1||x.CustomSession||x.VolumeProfile||
                    x.StartSsboe!=start||x.EndSsboe!=end-1||x.StartUsecs!=0||x.EndUsecs!=0||!HistoryDone.Add(x.Symbol)) { Stop("sdk-error");return; }
                Send("history_end",x.Symbol,0,new {start=start,end=end,rp=x.RpCode});
            }
        }
        public override void Dbo(DboInfo x) {
            lock(Gate) {
                if(!Matches(x.Exchange,x.Symbol)||!object.ReferenceEquals(x.Context,Contexts[x.Symbol])) { Stop("sdk-error");return; }
                bool deletion=x.DboUpdateType==DboUpdateType.Delete,image=x.DboUpdateType==DboUpdateType.Image;
                if(!deletion&&!image&&x.DboUpdateType!=DboUpdateType.New&&x.DboUpdateType!=DboUpdateType.Change) { Stop("sdk-error");return; }
                string side=x.Side==Constants.BUY_SELL_TYPE_BUY?"bid":x.Side==Constants.BUY_SELL_TYPE_SELL?"ask":"";
                Send("dbo",x.Symbol,x.SourceSsboe>0?x.SourceSsboe+x.SourceUsecs/1000000.0:x.Ssboe+x.Usecs/1000000.0,
                    new {id=x.ExchOrdId,image=image,op=deletion?"delete":"upsert",side=side,price=deletion?0:x.Price,size=deletion||!x.SizeFlag?0:x.Size,size_valid=deletion||x.SizeFlag,
                        priority=x.Priority??"",previous_price=double.IsNaN(x.PreviousPrice)?(double?)null:x.PreviousPrice,
                        update_type=image?"image":deletion?"delete":x.DboUpdateType==DboUpdateType.New?"new":"change"},x.SourceSsboe>0?"exchange":"provider");
            }
        }
        public override void DboBookRebuild(DboBookRebuildInfo x) {
            lock(Gate) {
                if(!Matches(x.Exchange,x.Symbol)||!object.ReferenceEquals(x.Context,Contexts[x.Symbol])||!double.IsNaN(x.Price)||!BookDone.Add(x.Symbol)) { Stop("sdk-error");return; }
                Send("book_end",x.Symbol,0,new {rp=x.RpCode});
            }
        }
    }
    sealed class Admin : AdmCallbacks {
        readonly Callbacks c;internal Admin(Callbacks value){c=value;}
        public override void Alert(AlertInfo x) { if(x.AlertType==AlertType.LoginFailed||x.AlertType==AlertType.ForcedLogout||x.AlertType==AlertType.ServiceError||x.AlertType==AlertType.ShutdownSignal)c.Stop("administrative-error"); }
    }
    public static class Worker {
        static bool Wait(Callbacks c,Func<bool> condition,int seconds) {
            var clock=Stopwatch.StartNew();while(clock.Elapsed.TotalSeconds<seconds) { lock(c.Gate) { if(c.StopReason!=null)return false;if(condition())return true; }Thread.Sleep(10); } c.Stop("deadline");return false;
        }
        public static int Run(ProbeConfig config,string user,string password,long epoch,int end,Timer watchdog) {
            var c=new Callbacks(epoch,end);REngine engine=null;bool cleanup=true;var subscribed=new List<string>();var depth=new List<string>();
            long lastHeartbeat=Stopwatch.GetTimestamp();
            var output=new Thread(delegate(){try{foreach(string line in c.Queue.GetConsumingEnumerable()){Console.Out.WriteLine(line);Console.Out.Flush();}}catch{c.Stop("output-pipe-failure");}});output.IsBackground=true;output.Start();
            var control=new Thread(delegate(){try{string line;while((line=Bootstrap.ReadLineBounded(Console.In,128))!=null){if(line=="STOP"){c.Stop("operator-stop");break;}if(line!="HEARTBEAT"){c.Stop("sdk-error");break;}Interlocked.Exchange(ref lastHeartbeat,Stopwatch.GetTimestamp());}c.Stop("operator-stop");}catch{c.Stop("sdk-error");}});control.IsBackground=true;control.Start();
            try {
                c.Status("connecting","manual-start");
                Environment.SetEnvironmentVariable("RAPI_MD_ENCODING","4");Environment.SetEnvironmentVariable("RAPI_IH_ENCODING","4");
                engine=new REngine(new REngineParams {AppName="kehi:TradeDesk.RithmicBridge",AppVersion="0.1.0",AdmCallbacks=new Admin(c),DomainName=config.Values["DomainName"],
                    DmnSrvrAddr=config.Values["DmnSrvrAddr"],LicSrvrAddr=config.Values["LicSrvrAddr"],LocBrokAddr=config.Values["LocBrokAddr"],LoggerAddr=config.Values["LoggerAddr"],LogFilePath=null,UseTraceSource=false});
                engine.login(c,"",user,password,"127.0.0.1:3010","","","","","","",user,password,"127.0.0.1:3012");
                user=null;password=null;
                if(!Wait(c,()=>c.Md&&c.Ih,15))throw new OperationCanceledException();
                watchdog.Change(30000,Timeout.Infinite);
                foreach(string s in c.Symbols) { lock(c.Gate) { if(c.StopReason!=null)throw new OperationCanceledException();subscribed.Add(s);engine.subscribe("CME",s,SubscriptionFlags.Prints|SubscriptionFlags.Best,c.Contexts[s]); } }
                engine.isThereAnAggregator();
                if(!Wait(c,()=>c.AggregatorCode.HasValue,10))throw new OperationCanceledException();
                // SDK-specific contract: 14 means NO aggregator; 0 means aggregated.
                if(c.AggregatorCode!=14 && c.AggregatorCode!=0){c.Stop("sdk-error");throw new OperationCanceledException();}
                foreach(string s in c.Symbols) {
                    lock(c.Gate) {
                        if(c.StopReason!=null)throw new OperationCanceledException();
                        c.Send("book_begin",s,0,new {aggregated=c.AggregatorCode==0});
                        if(c.AggregatorCode==14){depth.Add(s);engine.subscribeDbo("CME",s,double.NaN,c.Contexts[s]);engine.rebuildDboBook("CME",s,double.NaN,c.Contexts[s]);}
                        engine.replayBars(new ReplayBarParams {Exchange="CME",Symbol=s,Type=BarType.Minute,SpecifiedMinutes=1,CustomSession=false,Profile=false,
                            StartSsboe=c.start,EndSsboe=end-1,StartUsecs=0,EndUsecs=0,Context=c.Contexts[s]});
                    }
                }
                if(!Wait(c,()=>c.HistoryDone.Count==2&&(c.AggregatorCode==0||c.BookDone.Count==2),30))throw new OperationCanceledException();
                c.Status("connected","login-complete");watchdog.Change(Timeout.Infinite,Timeout.Infinite);
                while(true) {
                    lock(c.Gate)if(c.StopReason!=null)break;
                    if((Stopwatch.GetTimestamp()-Interlocked.Read(ref lastHeartbeat))/(double)Stopwatch.Frequency>10){c.Stop("deadline");break;}
                    Thread.Sleep(20);
                }
            } catch { c.Stop("sdk-error"); }
            finally {
                user=null;password=null;watchdog.Change(10000,Timeout.Infinite);
                if(engine!=null) {
                    foreach(string s in depth)try{engine.unsubscribeDbo("CME",s,double.NaN,c.Contexts[s]);}catch{cleanup=false;}
                    foreach(string s in subscribed)try{engine.unsubscribe("CME",s);}catch{cleanup=false;}
                    try{engine.logout();}catch{cleanup=false;}try{engine.shutdown();}catch{cleanup=false;}
                }
                c.Status("stopped",c.StopReason??"operator-stop");c.Status("stopped",cleanup?"cleanup-returned":"cleanup-incomplete");
                c.Queue.CompleteAdding();if(!output.Join(5000))cleanup=false;
            }
            return c.StopReason=="disconnect"&&cleanup?10:c.StopReason=="operator-stop"&&cleanup?0:2;
        }
    }
}

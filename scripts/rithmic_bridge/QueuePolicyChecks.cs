using System;
using System.Collections.Concurrent;
using System.Diagnostics;
using System.Threading;
namespace TradeDesk.RithmicBridge {
    public static class QueuePolicyChecks {
        public static int Main() {
            using(var queue=new BlockingCollection<string>(QueuePolicy.CallbackCapacity)) {
                if(QueuePolicy.Admit(queue,new string('x',8193))!="ipc-frame-capacity"||queue.Count!=0)return 2;
                for(int i=0;i<4096;i++)if(QueuePolicy.Admit(queue,i.ToString())!=null)return 2;
                var timer=Stopwatch.StartNew();
                if(QueuePolicy.Admit(queue,"overflow")!="callback-queue-capacity"||queue.Count!=4096||timer.ElapsedMilliseconds>1000)return 2;
                for(int i=0;i<4096;i++)if(queue.Take()!=i.ToString())return 2;
            }
            int consumed=0;bool ordered=true;var clock=Stopwatch.StartNew();
            using(var queue=new BlockingCollection<string>(QueuePolicy.CallbackCapacity)) {
                var reader=new Thread(delegate(){foreach(string value in queue.GetConsumingEnumerable()) {
                    if(value!=consumed.ToString())ordered=false;consumed++;
                    if(consumed%128==0)Thread.Sleep(14); // measured local recorder-shaped drain
                }});reader.Start();
                for(int i=0;i<12000;i++)if(QueuePolicy.Admit(queue,i.ToString())!=null){queue.CompleteAdding();reader.Join(5000);return 2;}
                queue.CompleteAdding();if(!reader.Join(5000)||!ordered||consumed!=12000)return 2;
            }
            Console.WriteLine("SDK-free queue checks: frame cap, bounded exhausted queue, ordered12000-frame burst with4096 slots passed; elapsedMs="+clock.ElapsedMilliseconds);
            return 0;
        }
    }
}

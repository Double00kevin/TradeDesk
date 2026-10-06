using System.Collections.Concurrent;
using System.Text;
namespace TradeDesk.RithmicBridge {
    // SDK-free bounded admission policy, shared by worker and independent checks.
    public static class QueuePolicy {
        public const int CallbackCapacity=4096,FrameBytes=8192,AdmissionWaitMs=100;
        public static string Admit(BlockingCollection<string> queue,string line) {
            if(Encoding.UTF8.GetByteCount(line)>FrameBytes)return "ipc-frame-capacity";
            return queue.TryAdd(line,AdmissionWaitMs)?null:"callback-queue-capacity";
        }
    }
}

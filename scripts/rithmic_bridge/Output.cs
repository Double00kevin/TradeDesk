using System;
using System.Collections.Concurrent;
using System.IO;
using System.Text;
using System.Threading;

namespace TradeDesk.RithmicBridge {
    // Never blocks an SDK callback thread. Lines are queued and drained by one
    // writer thread into a large buffered stream that is flushed whenever the
    // queue empties (or every 64 KiB), so bursts cost one syscall per batch
    // rather than one per message.
    //
    // A hard memory guard exists only for the pathological case where the desk
    // server stops reading. Market data beyond the guard is dropped and counted;
    // the dropped symbols are reported in a ["GAP",...] line and the server
    // re-requests books and trades. Control/status lines are never dropped.
    public sealed class OutputPump : IDisposable {
        public static int MarketDataLimit = 4000000;
        readonly ConcurrentQueue<string> queue = new ConcurrentQueue<string>();
        readonly AutoResetEvent signal = new AutoResetEvent(false);
        readonly Stream stream;
        readonly Thread thread;
        readonly ConcurrentDictionary<string, long> dropped = new ConcurrentDictionary<string, long>();
        volatile bool closing, sleeping;
        int pending;
        public volatile string Failure;
        public long Written;
        public OutputPump(Stream output) {
            stream = new BufferedStream(output, 1 << 20);
            thread = new Thread(Run) { IsBackground = true, Name = "bridge-output" };
            thread.Start();
        }
        public int Pending { get { return Volatile.Read(ref pending); } }
        // Market data may be shed under a stalled consumer; everything else is kept.
        public void Market(string key, string line) {
            if (Volatile.Read(ref pending) >= MarketDataLimit) { dropped.AddOrUpdate(key, 1, delegate(string k, long v) { return v + 1; }); return; }
            Control(line);
        }
        public void Control(string line) {
            if (closing) return;
            queue.Enqueue(line); Interlocked.Increment(ref pending); if (sleeping) signal.Set();
        }
        void Run() {
            var utf8 = new UTF8Encoding(false);
            byte[] newline = { (byte)'\n' }; byte[] buffer = new byte[4096];
            try {
                while (true) {
                    string line; int since = 0;
                    while (queue.TryDequeue(out line)) {
                        Interlocked.Decrement(ref pending);
                        int max = utf8.GetMaxByteCount(line.Length) + 1;
                        if (buffer.Length < max) buffer = new byte[Math.Max(max, buffer.Length * 2)];
                        int count = utf8.GetBytes(line, 0, line.Length, buffer, 0);
                        buffer[count++] = (byte)'\n';
                        stream.Write(buffer, 0, count);
                        Written++; since += count;
                        if (since >= 65536) { stream.Flush(); since = 0; }
                    }
                    if (!dropped.IsEmpty && Volatile.Read(ref pending) < MarketDataLimit / 2) {
                        foreach (var key in dropped.Keys) {
                            long count; if (!dropped.TryRemove(key, out count)) continue;
                            byte[] gap = utf8.GetBytes(new Line("GAP").Str(key).Int(count).Str("output-backpressure").ToString());
                            stream.Write(gap, 0, gap.Length); stream.Write(newline, 0, 1);
                        }
                    }
                    stream.Flush();
                    if (closing && queue.IsEmpty) return;
                    sleeping = true;
                    if (queue.IsEmpty) signal.WaitOne(20);
                    sleeping = false;
                }
            } catch (Exception) { Failure = "output-pipe-failure"; }
        }
        public bool Drain(int milliseconds) {
            closing = true; signal.Set();
            return thread.Join(milliseconds);
        }
        public void Dispose() { Drain(2000); }
    }
}

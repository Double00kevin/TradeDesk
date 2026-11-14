using System;
using System.Collections.Generic;
using System.IO;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using com.omnesys.rapi;

namespace TradeDesk.RithmicBridge {
    // SDK-type checks for the bridge: compiled together with Worker/Protocol/Output and
    // the real rapiplus.dll, but never logs in. Callback objects are constructed
    // locally and fed straight into the callback overrides.
    sealed class Capture : Stream {
        public readonly MemoryStream Data = new MemoryStream(); public volatile bool Block;
        public override void Write(byte[] b, int o, int n) { while (Block) Thread.Sleep(5); lock (Data) Data.Write(b, o, n); }
        public override void Flush() { }
        public override bool CanRead { get { return false; } } public override bool CanSeek { get { return false; } } public override bool CanWrite { get { return true; } }
        public override long Length { get { return Data.Length; } } public override long Position { get { return 0; } set { } }
        public override int Read(byte[] b, int o, int n) { throw new NotSupportedException(); } public override long Seek(long o, SeekOrigin s) { throw new NotSupportedException(); } public override void SetLength(long v) { }
        public List<object[]> Lines() { string text; lock (Data) text = Encoding.UTF8.GetString(Data.ToArray()); var js = new JavaScriptSerializer(); var r = new List<object[]>(); foreach (var l in text.Split('\n')) if (l.Length > 0) r.Add(js.Deserialize<object[]>(l)); return r; }
    }
    sealed class Sink : Stream {
        public long Bytes;
        public override void Write(byte[] b, int o, int n) { Bytes += n; }
        public override void Flush() { }
        public override bool CanRead { get { return false; } } public override bool CanSeek { get { return false; } } public override bool CanWrite { get { return true; } }
        public override long Length { get { return Bytes; } } public override long Position { get { return 0; } set { } }
        public override int Read(byte[] b, int o, int n) { throw new NotSupportedException(); } public override long Seek(long o, SeekOrigin s) { throw new NotSupportedException(); } public override void SetLength(long v) { }
    }
    public static class BridgeChecks {
        static int failures;
        static void Check(bool ok, string name) { Console.WriteLine((ok ? "ok   " : "FAIL ") + name); if (!ok) failures++; }
        static void Fire(Callbacks c, AlertType type, ConnectionId id) { var a = new AlertInfo(); a.AlertType = type; a.ConnectionId = id; c.Alert(a); }
        static List<object[]> Run(Action<Callbacks> act, bool subscribe) {
            var cap = new Capture(); var pump = new OutputPump(cap); var c = new Callbacks(pump);
            if (subscribe) lock (c.Gate) c.Subs["CME:ESZ6"] = new Sub { Exchange = "CME", Symbol = "ESZ6", Depth = true, Mbo = true };
            act(c); pump.Drain(5000); return cap.Lines();
        }
        public static int Main() {
            // ---- line writer
            Check(new Line("T").Str("a\"b\\c\n").Num(6486.25).Int(-1).Bool(true).Null().ToString() == "[\"T\",\"a\\\"b\\\\c\\n\",6486.25,-1,true,null]", "line escaping and numbers");
            Check(new Line("X").Num(double.NaN).Open().Num(1.5).Int(2).Close().Open().Close().ToString() == "[\"X\",null,[1.5,2],[]]", "nested arrays and NaN");
            Check(new Line("P").Num(0.1 + 0.2).ToString() == "[\"P\",0.30000000000000004]", "round-trip double formatting");
            // ---- config
            string cfg = "# public\nDomainName=d\nDmnSrvrAddr=a.example:65000~b.example:65000\nLicSrvrAddr=l.example:56000\nLocBrokAddr=k.example:64100\nLoggerAddr=g.example:45454\nExchange=CME\nSymbol=NQZ6\n";
            Check(BridgeConfig.Parse(cfg).Values["DomainName"] == "d", "config parses without instrument pinning");
            bool refused = false; try { BridgeConfig.Parse(cfg.Replace("l.example:56000", "user:pw@host")); } catch (ArgumentException) { refused = true; }
            Check(refused, "config refuses non host:port endpoints");
            // ---- commands
            var js = new JavaScriptSerializer();
            var sub = Command.Parse(js.Deserialize<Dictionary<string, object>>("{\"op\":\"sub\",\"id\":7,\"ex\":\"CME\",\"sym\":\"ESZ6\",\"depth\":true,\"mbo\":true}"));
            Check(sub.Op == "sub" && sub.Id == 7 && sub.Depth && sub.Mbo && sub.Symbol == "ESZ6", "sub command");
            var bars = Command.Parse(js.Deserialize<Dictionary<string, object>>("{\"op\":\"bars\",\"id\":8,\"ex\":\"CME\",\"sym\":\"NQZ6\",\"type\":\"minute\",\"period\":1,\"start\":1791600000,\"end\":1791686400,\"profile\":true}"));
            Check(bars.BarType == "minute" && bars.Profile && bars.Start == 1791600000, "bars command");
            var search = Command.Parse(js.Deserialize<Dictionary<string, object>>("{\"op\":\"search\",\"id\":9,\"ex\":\"CME\",\"terms\":[{\"field\":\"ProductCode\",\"op\":\"Equals\",\"term\":\"ES\"}]}"));
            Check(search.Terms.Count == 1 && search.Terms[0][0] == "ProductCode", "search command");
            foreach (string bad in new[] { "{\"op\":\"sendOrder\"}", "{\"op\":\"sub\",\"ex\":\"CME\"}", "{\"op\":\"sub\",\"ex\":\"CME\",\"sym\":\"ES;DROP\"}", "{\"op\":\"bars\",\"ex\":\"CME\",\"sym\":\"ES\",\"type\":\"year\"}", "{\"op\":\"search\",\"ex\":\"CME\",\"terms\":[{\"field\":\"Password\",\"op\":\"Equals\",\"term\":\"x\"}]}" }) {
                bool threw = false; try { Command.Parse(js.Deserialize<Dictionary<string, object>>(bad)); } catch (ArgumentException) { threw = true; }
                Check(threw, "refuses " + bad);
            }
            // ---- trades with aggressor
            var lines = Run(delegate(Callbacks c) {
                var t = new TradeInfo(); t.Exchange = "CME"; t.Symbol = "ESZ6"; t.Price = 6486.25; t.Size = 3; t.AggressorSide = "B"; t.AggressorExchOrdId = "A1"; t.ExchOrdId = "R9";
                t.SourceSsboe = 1791676800; t.SourceNsecs = 123456789; t.Ssboe = 1791676800; t.Usecs = 200000; t.CallbackType = CallbackType.Update; t.VolumeBought = 10; t.VolumeSold = 7;
                c.TradePrint(t);
                var other = new TradeInfo(); other.Exchange = "CME"; other.Symbol = "NQZ6"; other.Price = 1; other.Size = 1; other.CallbackType = CallbackType.Update; c.TradePrint(other);
                var h = new TradeInfo(); h.Exchange = "CME"; h.Symbol = "GCZ6"; h.Price = 2400.1; h.Size = 2; h.AggressorSide = "S"; h.CallbackType = CallbackType.History; h.SourceSsboe = 1791676801; h.SourceUsecs = 5; h.Context = new Ctx(44, "trades", "CME:GCZ6"); c.TradePrint(h);
            }, true);
            Check(lines.Count == 2, "inactive live symbol ignored; history passes");
            var tr = lines[0];
            Check((string)tr[0] == "T" && (string)tr[1] == "CME:ESZ6" && (string)tr[2] == "U" && Convert.ToInt64(tr[3]) == 1791676800123456L && Convert.ToDouble(tr[4]) == 6486.25 && Convert.ToInt64(tr[5]) == 3
                && (string)tr[6] == "B" && (string)tr[7] == "A1" && (string)tr[8] == "R9" && Convert.ToInt64(tr[10]) == 1791676800200000L && Convert.ToInt64(tr[11]) == 10, "trade fields incl. aggressor side and order ids");
            Check((string)lines[1][2] == "H" && (string)lines[1][6] == "S" && Convert.ToInt64(lines[1][13]) == 44 && Convert.ToInt64(lines[1][3]) == 1791676801000005L, "history trade carries request id and source time");
            // ---- depth and mbo
            lines = Run(delegate(Callbacks c) {
                var b = new BidInfo(); b.Exchange = "CME"; b.Symbol = "ESZ6"; b.Price = 6486; b.Size = 40; b.NumOrders = 12; b.ImpliedSize = 5; b.UpdateType = UpdateType.Begin; b.CallbackType = CallbackType.Update; b.Ssboe = 1791676800; c.BidQuote(b);
                var a = new AskInfo(); a.Exchange = "CME"; a.Symbol = "ESZ6"; a.Price = 6486.25; a.Size = 0; a.UpdateType = UpdateType.End; a.CallbackType = CallbackType.Update; c.AskQuote(a);
                var d = new DboInfo(); d.Exchange = "CME"; d.Symbol = "ESZ6"; d.DboUpdateType = DboUpdateType.Change; d.Side = Constants.BUY_SELL_TYPE_SELL; d.Price = 6487; d.Size = 9; d.SizeFlag = true; d.ExchOrdId = "O77"; d.Priority = "88"; d.PreviousPrice = 6486.75; d.SourceSsboe = 1791676800; d.SourceNsecs = 1000; d.CallbackType = CallbackType.Update; c.Dbo(d);
                var x = new DboInfo(); x.Exchange = "CME"; x.Symbol = "ESZ6"; x.DboUpdateType = DboUpdateType.Delete; x.Side = Constants.BUY_SELL_TYPE_BUY; x.Price = double.NaN; x.SizeFlag = false; x.ExchOrdId = "O1"; x.PreviousPrice = double.NaN; x.CallbackType = CallbackType.Update; c.Dbo(x);
            }, true);
            Check(lines.Count == 4, "depth/mbo lines");
            Check((string)lines[0][0] == "Q" && (string)lines[0][2] == "B" && Convert.ToInt64(lines[0][4]) == 40 && Convert.ToInt64(lines[0][5]) == 12 && Convert.ToInt64(lines[0][6]) == 5 && (string)lines[0][7] == "B", "MBP bid level with implied size and group marker");
            Check((string)lines[1][2] == "A" && Convert.ToInt64(lines[1][4]) == 0 && (string)lines[1][7] == "E", "MBP ask removal (size 0) ends group");
            Check((string)lines[2][0] == "D" && (string)lines[2][2] == "C" && (string)lines[2][3] == "A" && Convert.ToInt64(lines[2][5]) == 9 && (string)lines[2][6] == "O77" && Convert.ToDouble(lines[2][8]) == 6486.75 && Convert.ToInt64(lines[2][9]) == 1791676800000001L, "DBO change with side, priority, previous price, source time");
            Check((string)lines[3][2] == "X" && lines[3][4] == null && Convert.ToInt64(lines[3][5]) == -1, "DBO delete with absent price/size");
            // ---- alerts: the SDK's own text and code ride with the degraded status (docs/LIVE_PROTOCOL.md "S")
            Check(AlertText.Clean(null, "kevin") == null && AlertText.Clean(" \r\n\t ", "kevin") == null, "alert text: empty is null");
            Check(AlertText.Clean("  Permission\r\n denied\tfor  market depth ", null) == "Permission denied for market depth", "alert text: controls to spaces, runs collapsed, trimmed");
            Check(AlertText.Clean("user KEVIN01 not entitled (kevin01)", "kevin01") == "user <user> not entitled (<user>)", "alert text: login name replaced, any case");
            Check(AlertText.Clean("ab", "") == "ab" && AlertText.Clean("a", "a") == "a", "alert text: no or one-character name left alone");
            string longText = new string('x', 1000), cut = AlertText.Clean(longText, null);
            Check(cut.Length == AlertText.Max && cut.EndsWith("\u2026") && cut.StartsWith("xxxx"), "alert text: cut to Max with an ellipsis");
            lines = Run(delegate(Callbacks c) {
                c.Redact = "kevin01";
                var a = new AlertInfo(); a.AlertType = AlertType.ServiceError; a.ConnectionId = ConnectionId.MarketData; a.Message = "Kevin01: market depth\nnot permitted"; a.RpCode = 13; c.Alert(a);
                var q = new AlertInfo(); q.AlertType = AlertType.QuietHeartbeat; q.ConnectionId = ConnectionId.History; q.Message = null; q.RpCode = 0; c.Alert(q);
            }, false);
            Check(lines.Count == 2 && (string)lines[0][0] == "S" && (string)lines[0][1] == "degraded" && (string)lines[0][2] == "service-error" && (string)lines[0][3] == "market-data"
                && (string)lines[0][4] == "<user>: market depth not permitted" && Convert.ToInt64(lines[0][5]) == 13, "service-error status carries the alert's text (cleaned, name replaced) and code");
            Check((string)lines[1][2] == "quiet-heartbeat" && (string)lines[1][3] == "history" && lines[1][4] == null && Convert.ToInt64(lines[1][5]) == 0, "quiet-heartbeat status: no text is null, code 0");
            // ---- a stop carries Rithmic's own words (docs/LIVE_PROTOCOL.md "S"; November 13: "sdk-error" with nothing to read)
            lines = Run(delegate(Callbacks c) { c.Redact = "kevin01"; c.Stop("sdk-error", "OMException: login refused for\nKEVIN01", 6); c.Stop("login-timeout"); c.Stopped("cleanup-returned"); }, false);
            Check(lines.Count == 1 && (string)lines[0][1] == "stopped" && (string)lines[0][2] == "sdk-error" && (string)lines[0][3] == "cleanup-returned" && (string)lines[0][4] == "OMException: login refused for <user>" && Convert.ToInt64(lines[0][5]) == 6, "stop: an SDK exception's text (cleaned, name replaced) and code ride on S stopped; the first stop wins");
            lines = Run(delegate(Callbacks c) { c.Stop("sdk-error", "InvalidOperationException: engine not ready", null); c.Stopped("cleanup-incomplete"); }, false);
            Check(lines.Count == 1 && lines[0].Length == 6 && (string)lines[0][4] == "InvalidOperationException: engine not ready" && lines[0][5] == null, "stop: text without an R|API code has a null code");
            lines = Run(delegate(Callbacks c) {
                var f = new AlertInfo(); f.AlertType = AlertType.LoginFailed; f.ConnectionId = ConnectionId.MarketData; f.Message = "too many sessions"; f.RpCode = 13; c.Alert(f); c.Stopped("cleanup-returned");
            }, false);
            Check(lines.Count == 1 && (string)lines[0][2] == "login-rejected" && (string)lines[0][4] == "LoginFailed MarketData: too many sessions" && Convert.ToInt64(lines[0][5]) == 13, "stop: a login the SDK refused carries the alert's type, connection, text and code");
            lines = Run(delegate(Callbacks c) {
                var b = new AlertInfo(); b.AlertType = AlertType.ConnectionBroken; b.ConnectionId = ConnectionId.History; b.Message = "connection reset"; b.RpCode = 11; c.Alert(b); c.Stop("login-timeout"); c.Stopped("cleanup-returned");
            }, false);
            Check((string)lines[lines.Count - 1][2] == "login-timeout" && (string)lines[lines.Count - 1][4] == "last alert ConnectionBroken History: connection reset" && Convert.ToInt64(lines[lines.Count - 1][5]) == 11, "stop: a timeout carries the last alert the SDK sent before it");
            lines = Run(delegate(Callbacks c) {
                var b = new AlertInfo(); b.AlertType = AlertType.LoginComplete; b.ConnectionId = ConnectionId.MarketData; c.Alert(b); c.Stop("operator-stop"); c.Stopped("cleanup-returned");
            }, false);
            Check(lines.Count == 1 && lines[0].Length == 4 && (string)lines[0][2] == "operator-stop", "stop: a stop the desk asked for carries no alert text");
            // ---- a service error naming an instrument is that instrument's (SE), not the source state (docs/LIVE_PROTOCOL.md "SE"; October 25: COMEX:HGZ6)
            lines = Run(delegate(Callbacks c) {
                c.Redact = "kevin01";
                var a = new AlertInfo(); a.AlertType = AlertType.ServiceError; a.ConnectionId = ConnectionId.MarketData; a.Exchange = "COMEX"; a.Symbol = "HGZ6"; a.Message = "The subscription to this instrument has been aborted. (mrv error : 13)"; a.RpCode = 13; c.Alert(a);
                var h = new AlertInfo(); h.AlertType = AlertType.ServiceError; h.ConnectionId = ConnectionId.History; h.Exchange = "CME"; h.Symbol = "ESZ6"; h.Message = null; h.RpCode = 7; c.Alert(h);
                var n = new AlertInfo(); n.AlertType = AlertType.ServiceError; n.ConnectionId = ConnectionId.MarketData; n.Exchange = ""; n.Symbol = null; n.Message = "kevin01: service unavailable"; n.RpCode = 9; c.Alert(n);
            }, true);
            Check(lines.Count == 3 && (string)lines[0][0] == "SE" && (string)lines[0][1] == "COMEX:HGZ6" && (string)lines[0][2] == "market-data" && (string)lines[0][3] == "The subscription to this instrument has been aborted. (mrv error : 13)" && Convert.ToInt64(lines[0][4]) == 13, "service error naming an instrument: SE with key, detail, text and code; no source status");
            Check((string)lines[1][0] == "SE" && (string)lines[1][1] == "CME:ESZ6" && (string)lines[1][2] == "history" && lines[1][3] == null && Convert.ToInt64(lines[1][4]) == 7, "SE on the history connection: no text is null");
            Check((string)lines[2][0] == "S" && (string)lines[2][1] == "degraded" && (string)lines[2][2] == "service-error" && (string)lines[2][3] == "market-data" && (string)lines[2][4] == "<user>: service unavailable" && Convert.ToInt64(lines[2][5]) == 9, "service error naming no instrument still degrades the source");
            // ---- re-login recovery (November 7, 2026): a market-data re-login asks the main loop for Resubscribe whether or not a
            // loop turn saw the connection down; a history-only outage asks for none and reports its recovery.
            {
                var cap = new Capture(); var pump = new OutputPump(cap); var c = new Callbacks(pump); var due = new List<bool>();
                Fire(c, AlertType.LoginComplete, ConnectionId.MarketData); Fire(c, AlertType.LoginComplete, ConnectionId.History);
                due.Add(c.Recovery.Due(c.Md));                                                                       // 0 first login: nothing due
                Fire(c, AlertType.ConnectionBroken, ConnectionId.MarketData); Fire(c, AlertType.LoginComplete, ConnectionId.MarketData);
                due.Add(c.Recovery.Due(c.Md)); due.Add(c.Recovery.Due(c.Md));                                        // 1-2 outage between two turns: once
                Fire(c, AlertType.ConnectionBroken, ConnectionId.MarketData);
                due.Add(c.Recovery.Due(c.Md)); due.Add(c.Recovery.Due(c.Md));                                        // 3-4 seen down: not yet
                Fire(c, AlertType.LoginComplete, ConnectionId.MarketData);
                due.Add(c.Recovery.Due(c.Md)); due.Add(c.Recovery.Due(c.Md));                                        // 5-6 back: once
                Fire(c, AlertType.ConnectionBroken, ConnectionId.MarketData); Fire(c, AlertType.LoginComplete, ConnectionId.MarketData);
                Fire(c, AlertType.ConnectionBroken, ConnectionId.MarketData); Fire(c, AlertType.LoginComplete, ConnectionId.MarketData);
                due.Add(c.Recovery.Due(c.Md)); due.Add(c.Recovery.Due(c.Md));                                        // 7-8 two re-logins before a turn: once
                Fire(c, AlertType.ConnectionBroken, ConnectionId.MarketData); Fire(c, AlertType.LoginComplete, ConnectionId.MarketData); Fire(c, AlertType.ConnectionBroken, ConnectionId.MarketData);
                due.Add(c.Recovery.Due(c.Md));                                                                       // 9 re-login then down again: not while down
                Fire(c, AlertType.LoginComplete, ConnectionId.MarketData);
                due.Add(c.Recovery.Due(c.Md)); due.Add(c.Recovery.Due(c.Md));                                        // 10-11 then once
                Fire(c, AlertType.ConnectionBroken, ConnectionId.History); Fire(c, AlertType.LoginComplete, ConnectionId.History);
                due.Add(c.Recovery.Due(c.Md));                                                                       // 12 history only: nothing due
                Fire(c, AlertType.ConnectionBroken, ConnectionId.MarketData); Fire(c, AlertType.ConnectionBroken, ConnectionId.History);
                Fire(c, AlertType.LoginComplete, ConnectionId.History); Fire(c, AlertType.LoginComplete, ConnectionId.MarketData);
                due.Add(c.Recovery.Due(c.Md));                                                                       // 13 both down, history back first: once, for market data
                pump.Drain(5000); var all = cap.Lines(); var tail = all.GetRange(all.Count - 5, 5); // the last five statuses: the history steps
                Check(string.Join(",", due.ConvertAll(b => b ? "1" : "0").ToArray()) == "0,1,0,0,0,1,0,1,0,0,1,0,0,1", "re-login: Resubscribe due once per recovery, seen down or not, never while down or for history");
                string first = string.Join(" ", all.GetRange(0, 4).ConvertAll(l => (string)l[1] + "/" + (string)l[2] + "/" + (string)l[3]).ToArray());
                Check(first == "reconnecting/disconnect/market-data connected/relogin/market-data reconnecting/disconnect/market-data connected/relogin/market-data", "re-login: statuses unchanged (reconnecting, then relogin)");
                string hist = string.Join(" ", tail.ConvertAll(l => (string)l[1] + "/" + (string)l[2] + "/" + (string)l[3]).ToArray());
                Check(hist == "reconnecting/disconnect/history connected/history-relogin/history reconnecting/disconnect/market-data reconnecting/disconnect/history connected/relogin/market-data",
                    "history re-login: reported as connected only while market data is up");
                var bare = new MdRecovery(); bool b0 = bare.Due(false), b1 = bare.Due(true), b2 = bare.Due(true);
                Check(!b0 && b1 && !b2, "a disconnection a loop turn saw still leads to one Resubscribe (as before)");
            }
            lines = Run(delegate(Callbacks c) {
                Fire(c, AlertType.LoginComplete, ConnectionId.MarketData); Fire(c, AlertType.LoginComplete, ConnectionId.History);
                c.Stop("operator-stop");
                Fire(c, AlertType.ConnectionClosed, ConnectionId.MarketData); Fire(c, AlertType.ConnectionClosed, ConnectionId.History);
            }, false);
            Check(lines.Count == 0, "the bridge's own logout after an operator stop is not reported as an outage");
            lines = Run(delegate(Callbacks c) {
                Fire(c, AlertType.LoginComplete, ConnectionId.MarketData); Fire(c, AlertType.LoginComplete, ConnectionId.History);
                Fire(c, AlertType.ForcedLogout, ConnectionId.MarketData);
                Fire(c, AlertType.ConnectionClosed, ConnectionId.MarketData);
            }, false);
            Check(lines.Count == 1 && (string)lines[0][1] == "reconnecting" && (string)lines[0][3] == "market-data", "a forced logout's closed connection is still reported at once");
            // ---- backpressure: a stalled consumer sheds market data but keeps control lines and reports the gap
            OutputPump.MarketDataLimit = 50;
            var stalled = new Capture(); stalled.Block = true; var p2 = new OutputPump(stalled);
            for (int i = 0; i < 500; i++) p2.Market("CME:ESZ6", new Line("T").Str("CME:ESZ6").Int(i).ToString());
            p2.Control(new Line("S").Str("connected").Str("x").Null().ToString());
            stalled.Block = false; p2.Drain(5000); var shed = stalled.Lines();
            long gapCount = 0; bool control = false; foreach (var l in shed) { if ((string)l[0] == "GAP") gapCount += Convert.ToInt64(l[2]); if ((string)l[0] == "S") control = true; }
            Check(control && gapCount > 0 && gapCount + shed.Count - 2 >= 500 - 1, "backpressure keeps control lines and reports exact shed count");
            OutputPump.MarketDataLimit = 4000000;
            // ---- throughput: 1M market lines through the pump
            var sink = new Sink(); var p3 = new OutputPump(sink); var clock = System.Diagnostics.Stopwatch.StartNew();
            for (int i = 0; i < 1000000; i++) p3.Market("CME:ESZ6", new Line("T").Str("CME:ESZ6").Str("U").Int(1791676800000000L + i).Num(6486.25).Int(1).Str("B").Str("").Str("").Str("").Int(0).Int(0).Int(0).Int(0).ToString());
            p3.Drain(60000); double rate = 1000000 / clock.Elapsed.TotalSeconds;
            Console.WriteLine("     pump throughput " + ((long)rate).ToString() + " lines/s");
            Check(rate > 75000 && sink.Bytes > 60000000, "pump + line building sustain >75k lines/s under Mono on a 2-core container");
            Console.WriteLine(failures == 0 ? "ALL BRIDGE CHECKS PASSED" : failures + " FAILED");
            return failures == 0 ? 0 : 1;
        }
    }
}

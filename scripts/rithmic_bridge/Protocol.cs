using System;
using System.Collections.Generic;
using System.Globalization;
using System.Text;
using System.Text.RegularExpressions;

namespace TradeDesk.RithmicBridge {
    // SDK-free pieces of the bridge: public connection configuration, the compact
    // output line writer and command validation. Everything here is unit tested
    // without the Rithmic SDK (see scripts/rithmic_bridge/ProtocolChecks.cs).
    public sealed class BridgeConfig {
        public static readonly string[] Required = { "DomainName", "DmnSrvrAddr", "LicSrvrAddr", "LocBrokAddr", "LoggerAddr" };
        public readonly Dictionary<string, string> Values;
        BridgeConfig(Dictionary<string, string> values) { Values = values; }
        // Accepts the existing public plug-in configuration file. Exchange/Symbol
        // lines from older files are tolerated and ignored: instruments are chosen
        // at runtime by the desk, not pinned in configuration.
        public static BridgeConfig Parse(string text) {
            if (text == null || text.Length > 16384) throw new ArgumentException("config-size");
            var values = new Dictionary<string, string>(StringComparer.Ordinal);
            foreach (string raw in text.Split('\n')) {
                string line = raw.Trim();
                if (line.Length == 0 || line.StartsWith("#")) continue;
                int split = line.IndexOf('=');
                if (split <= 0) throw new ArgumentException("config-line");
                string key = line.Substring(0, split).Trim(), value = line.Substring(split + 1).Trim();
                if (values.ContainsKey(key)) throw new ArgumentException("config-duplicate");
                if (value.Length == 0 || value.Length > 2048 || value.Contains("TODO") || value.Contains("CHANGE_ME")) throw new ArgumentException("config-unresolved");
                foreach (char c in value) if (char.IsControl(c)) throw new ArgumentException("config-control");
                values.Add(key, value);
            }
            foreach (string key in Required) if (!values.ContainsKey(key)) throw new ArgumentException("config-missing");
            foreach (string key in new[] { "DmnSrvrAddr", "LicSrvrAddr", "LocBrokAddr", "LoggerAddr" })
                foreach (string endpoint in values[key].Split('~')) {
                    Match match = Regex.Match(endpoint, "^([A-Za-z0-9][A-Za-z0-9.-]*):([0-9]{1,5})$");
                    int port;
                    if (!match.Success || !int.TryParse(match.Groups[2].Value, out port) || port < 1 || port > 65535) throw new ArgumentException("config-endpoint");
                }
            return new BridgeConfig(values);
        }
    }

    // Minimal allocation-light JSON array writer. Output lines are JSON arrays whose
    // first element is the message type; see docs/LIVE_PROTOCOL.md.
    public sealed class Line {
        readonly StringBuilder sb = new StringBuilder(160);
        bool first = true;
        public Line(string type) { sb.Append('['); Str(type); }
        public Line Str(string value) {
            if (!first) sb.Append(','); else first = false;
            if (value == null) { sb.Append("null"); return this; }
            sb.Append('"');
            foreach (char c in value) {
                switch (c) {
                    case '"': sb.Append("\\\""); break;
                    case '\\': sb.Append("\\\\"); break;
                    case '\n': sb.Append("\\n"); break;
                    case '\r': sb.Append("\\r"); break;
                    case '\t': sb.Append("\\t"); break;
                    default:
                        if (c < 0x20) sb.Append("\\u").Append(((int)c).ToString("x4"));
                        else sb.Append(c);
                        break;
                }
            }
            sb.Append('"');
            return this;
        }
        public Line Num(double value) {
            if (!first) sb.Append(','); else first = false;
            if (double.IsNaN(value) || double.IsInfinity(value)) sb.Append("null");
            else sb.Append(value.ToString("R", CultureInfo.InvariantCulture));
            return this;
        }
        public Line Int(long value) { if (!first) sb.Append(','); else first = false; sb.Append(value.ToString(CultureInfo.InvariantCulture)); return this; }
        public Line Bool(bool value) { if (!first) sb.Append(','); else first = false; sb.Append(value ? "true" : "false"); return this; }
        public Line Null() { if (!first) sb.Append(','); else first = false; sb.Append("null"); return this; }
        // Nested array: the caller writes elements with the returned writer, then calls End().
        public Line Open() { if (!first) sb.Append(','); else first = false; sb.Append('['); first = true; return this; }
        public Line Close() { sb.Append(']'); first = false; return this; }
        public override string ToString() { sb.Append(']'); string text = sb.ToString(); sb.Length--; return text; }
    }

    // An SDK alert's free text for the status line: control characters become spaces, runs of spaces collapse, the
    // login name (if the SDK repeats it) is replaced by "<user>", and the result is cut to Max characters (U+2026 marks a
    // cut). Empty text is null. The text is the SDK's own and is shown as such; it is never parsed for meaning.
    public static class AlertText {
        public const int Max = 240;
        public static string Clean(string text, string redact) {
            if (string.IsNullOrEmpty(text)) return null;
            if (text.Length > 4 * Max) text = text.Substring(0, 4 * Max);
            if (!string.IsNullOrEmpty(redact) && redact.Length >= 2) {
                var sb0 = new StringBuilder(text.Length); int at = 0, hit;
                while ((hit = text.IndexOf(redact, at, StringComparison.OrdinalIgnoreCase)) >= 0) { sb0.Append(text, at, hit - at).Append("<user>"); at = hit + redact.Length; }
                text = sb0.Append(text, at, text.Length - at).ToString();
            }
            var sb = new StringBuilder(Math.Min(text.Length, Max + 1)); bool space = false;
            foreach (char ch in text) {
                char c = char.IsControl(ch) || char.IsWhiteSpace(ch) ? ' ' : ch;
                if (c == ' ') { if (space || sb.Length == 0) continue; space = true; } else space = false;
                sb.Append(c);
            }
            string clean = sb.ToString().TrimEnd();
            if (clean.Length == 0) return null;
            return clean.Length <= Max ? clean : clean.Substring(0, Max - 1) + "\u2026";
        }
    }

    public static class Clock {
        static readonly DateTime Epoch = new DateTime(1970, 1, 1, 0, 0, 0, DateTimeKind.Utc);
        public static long NowUs() { return (DateTime.UtcNow - Epoch).Ticks / 10; }
        // Exchange/source timestamps arrive as whole seconds plus a fraction.
        public static long Us(int ssboe, int usecs) { return ssboe <= 0 ? 0 : (long)ssboe * 1000000L + Math.Max(0, Math.Min(999999, usecs)); }
        public static long UsNs(int ssboe, int nsecs) { return ssboe <= 0 ? 0 : (long)ssboe * 1000000L + Math.Max(0, Math.Min(999999999, nsecs)) / 1000; }
    }

    // Command validation. The desk server is the only writer to stdin; still, every
    // field is bounded and whitelisted so a malformed line can never reach the SDK.
    public sealed class Command {
        public string Op, Exchange, Symbol, Text, BarType, StartDate, EndDate, Product, Expiry, Underlying;
        public long Id; public int Start, End, Period; public bool Depth, Mbo, Profile; public double Range;
        public List<string[]> Terms = new List<string[]>();
        static readonly Regex Name = new Regex("^[A-Za-z0-9 ._:/&+-]{1,64}$");
        static readonly Regex Date = new Regex("^[0-9]{8}$");
        static readonly HashSet<string> Ops = new HashSet<string> { "hb", "stop", "sub", "unsub", "trades", "bars", "search", "ref", "exchanges", "options", "chain", "vap", "rebuild" };
        static readonly HashSet<string> BarTypes = new HashSet<string> { "second", "minute", "daily", "weekly", "tick", "volume", "range" };
        static readonly HashSet<string> Fields = new HashSet<string> { "Any", "Exchange", "ProductCode", "InstrumentType", "Symbol", "Description", "ExpirationDate" };
        static readonly HashSet<string> Operators = new HashSet<string> { "Equals", "Contains", "StartsWith", "EndsWith" };
        static string Get(Dictionary<string, object> d, string key, bool required) {
            object v; if (!d.TryGetValue(key, out v) || v == null) { if (required) throw new ArgumentException("missing-" + key); return null; }
            var s = v as string; if (s == null || !Name.IsMatch(s)) throw new ArgumentException("bad-" + key); return s;
        }
        static long Number(Dictionary<string, object> d, string key, long min, long max, long fallback) {
            object v; if (!d.TryGetValue(key, out v) || v == null) return fallback;
            long n; try { n = Convert.ToInt64(v, CultureInfo.InvariantCulture); } catch { throw new ArgumentException("bad-" + key); }
            if (n < min || n > max) throw new ArgumentException("range-" + key); return n;
        }
        static bool Flag(Dictionary<string, object> d, string key) { object v; return d.TryGetValue(key, out v) && v is bool && (bool)v; }
        public static Command Parse(Dictionary<string, object> d) {
            var c = new Command();
            object op; if (!d.TryGetValue("op", out op) || !(op is string) || !Ops.Contains((string)op)) throw new ArgumentException("op");
            c.Op = (string)op; c.Id = Number(d, "id", 0, long.MaxValue / 2, 0);
            switch (c.Op) {
                case "sub": c.Exchange = Get(d, "ex", true); c.Symbol = Get(d, "sym", true); c.Depth = Flag(d, "depth"); c.Mbo = Flag(d, "mbo"); break;
                case "unsub": case "ref": case "vap": case "rebuild": c.Exchange = Get(d, "ex", true); c.Symbol = Get(d, "sym", true); break;
                case "trades":
                    c.Exchange = Get(d, "ex", true); c.Symbol = Get(d, "sym", true);
                    c.Start = (int)Number(d, "start", 0, int.MaxValue, 0); c.End = (int)Number(d, "end", 0, int.MaxValue, 0);
                    break;
                case "bars":
                    c.Exchange = Get(d, "ex", true); c.Symbol = Get(d, "sym", true); c.BarType = Get(d, "type", true);
                    if (!BarTypes.Contains(c.BarType)) throw new ArgumentException("bar-type");
                    c.Period = (int)Number(d, "period", 1, 10000000, 1); c.Start = (int)Number(d, "start", 0, int.MaxValue, 0); c.End = (int)Number(d, "end", 0, int.MaxValue, 0);
                    c.StartDate = Get(d, "startDate", false); c.EndDate = Get(d, "endDate", false); c.Profile = Flag(d, "profile");
                    if ((c.StartDate != null && !Date.IsMatch(c.StartDate)) || (c.EndDate != null && !Date.IsMatch(c.EndDate))) throw new ArgumentException("bar-date");
                    object range; if (d.TryGetValue("range", out range) && range != null) c.Range = Convert.ToDouble(range, CultureInfo.InvariantCulture);
                    if (c.BarType == "range" && !(c.Range > 0 && c.Range < 1e9)) throw new ArgumentException("bar-range");
                    break;
                case "search": {
                    c.Exchange = Get(d, "ex", true);
                    object terms; d.TryGetValue("terms", out terms);
                    var list = terms as System.Collections.IList;
                    if (list == null || list.Count < 1 || list.Count > 4) throw new ArgumentException("terms");
                    foreach (object t in list) {
                        var term = t as Dictionary<string, object>; if (term == null) throw new ArgumentException("term");
                        string field = Get(term, "field", true), oper = Get(term, "op", true), text = Get(term, "term", true);
                        if (!Fields.Contains(field) || !Operators.Contains(oper)) throw new ArgumentException("term-kind");
                        c.Terms.Add(new[] { field, oper, text });
                    }
                    break; }
                case "options": c.Exchange = Get(d, "ex", true); c.Product = Get(d, "product", true); c.Expiry = Get(d, "expiry", false); break;
                case "chain": c.Exchange = Get(d, "ex", true); c.Underlying = Get(d, "underlying", true); c.Expiry = Get(d, "expiry", false); break;
            }
            return c;
        }
    }
}

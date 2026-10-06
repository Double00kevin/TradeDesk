using System;
using System.Collections.Generic;
using System.IO;
using System.Text.RegularExpressions;

namespace TradeDesk.PluginProbe
{
    // This file has no SDK dependency and performs no network or credential IO.
    public sealed class ProbeConfig
    {
        public const string AppName = "TradeDesk.PluginProbe";
        public const string AppVersion = "0.1.0";
        public const string MdEndpoint = "127.0.0.1:3010";
        public readonly Dictionary<string, string> Values;
        private static readonly string[] Keys = { "Exchange", "Symbol", "DomainName", "DmnSrvrAddr",
            "LicSrvrAddr", "LocBrokAddr", "LoggerAddr", "ConfigurationSource" };
        private ProbeConfig(Dictionary<string, string> values) { Values = values; }
        public static ProbeConfig Parse(string text)
        {
            if (text == null || text.Length > 16384) throw new ArgumentException("config-size");
            var values = new Dictionary<string, string>(StringComparer.Ordinal);
            foreach (string raw in text.Split('\n'))
            {
                string line = raw.Trim();
                if (line.Length == 0 || line.StartsWith("#")) continue;
                int split = line.IndexOf('=');
                if (split <= 0) throw new ArgumentException("config-line");
                string key = line.Substring(0, split).Trim(), value = line.Substring(split + 1).Trim();
                if (Array.IndexOf(Keys, key) < 0 || values.ContainsKey(key)) throw new ArgumentException("config-key");
                if (value.Length == 0 || value.Length > 2048 || value.Contains("TODO") || value.Contains("CHANGE_ME"))
                    throw new ArgumentException("config-unresolved");
                foreach (char c in value) if (char.IsControl(c)) throw new ArgumentException("config-control");
                values.Add(key, value);
            }
            foreach (string key in Keys) if (!values.ContainsKey(key)) throw new ArgumentException("config-missing");
            if (values["Exchange"] != "CME" || !Regex.IsMatch(values["Symbol"], "^(NQ|ES)[HMUZ][0-9]{1,2}$"))
                throw new ArgumentException("explicit-cme-contract-required");
            foreach (string key in new[] { "DmnSrvrAddr", "LicSrvrAddr", "LocBrokAddr", "LoggerAddr" })
                foreach (string endpoint in values[key].Split('~'))
                {
                    // Public host:port addresses only; no URI, credentials or path syntax.
                    Match match = Regex.Match(endpoint, "^([A-Za-z0-9][A-Za-z0-9.-]*):([0-9]{1,5})$");
                    int port;
                    if (!match.Success || !int.TryParse(match.Groups[2].Value, out port) || port < 1 || port > 65535)
                        throw new ArgumentException("config-endpoint");
                }
            return new ProbeConfig(values);
        }
        public static ProbeConfig Read(string path)
        {
            var file = new FileInfo(path);
            if (file.Length > 16384) throw new ArgumentException("config-size");
            return Parse(File.ReadAllText(path));
        }
        public string Disclosure()
        {
            var lines = new List<string> { "Identity: " + AppName + " " + AppVersion,
                "MD: " + MdEndpoint + "; TS/PnL/history/repository: omitted", "Instrument: " + Values["Exchange"] + " " + Values["Symbol"],
                "Configuration source: " + Values["ConfigurationSource"], "Domain: " + Values["DomainName"] };
            foreach (string key in new[] { "DmnSrvrAddr", "LicSrvrAddr", "LocBrokAddr", "LoggerAddr" })
                lines.Add(key + ": " + Values[key]);
            lines.Add("SDK may contact constructor administrative/license/logger endpoints; loopback-only is not established.");
            return string.Join(Environment.NewLine, lines);
        }
    }
    public sealed class FinitePolicy
    {
        public const int LoginSeconds = 15, ObservationSeconds = 60, MaxEvents = 10000;
        public readonly object Gate = new object();
        public int Events { get; private set; }
        public string StopReason { get; private set; }
        public double? LoginCompletedAt { get; private set; }
        public bool Stop(string reason) { lock (Gate) { if (StopReason == null) StopReason = reason; return false; } }
        public bool CompleteLogin(double elapsed)
        {
            lock (Gate)
            {
                if (StopReason != null) return false;
                if (double.IsNaN(elapsed) || elapsed < 0 || elapsed >= LoginSeconds) return Stop("login-timeout");
                if (!LoginCompletedAt.HasValue) LoginCompletedAt = elapsed;
                return true;
            }
        }
        public bool AdmitSubscription(Action subscribe)
        {
            // Stop and call admission share one gate; stop cannot commit between
            // the final check and invoking the subscription action.
            lock (Gate)
            {
                if (StopReason != null || !LoginCompletedAt.HasValue) return false;
                subscribe();
                return true;
            }
        }
        public bool AcceptEvent()
        {
            lock (Gate)
            {
            if (StopReason != null) return false;
            if (Events >= MaxEvents) return Stop("event-cap");
            Events++;
            if (Events == MaxEvents) Stop("event-cap");
            return true;
            }
        }
        public bool Tick(double loginElapsed, double observationElapsed)
        {
            lock (Gate)
            {
            if (StopReason != null) return false;
            if (!LoginCompletedAt.HasValue && loginElapsed >= LoginSeconds) return Stop("login-timeout");
            if (LoginCompletedAt.HasValue && observationElapsed >= ObservationSeconds) return Stop("observation-complete");
            return true;
            }
        }
    }
}

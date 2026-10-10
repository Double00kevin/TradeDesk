using System;
namespace TradeDesk.RithmicConformance {
    // No raw text storage, formatting, exception ToString, file/network sinks.
    // Output is a literal category/code, not an arbitrary captured error number.
    public static class Transport {
        public const int MaxMessage=2048;
        static bool Has(string text,string token){return text.IndexOf(token,StringComparison.OrdinalIgnoreCase)>=0;}
        public static string Classify(string text){
            if(string.IsNullOrEmpty(text))return "no-detail|0";
            if(text.Length>MaxMessage)return "oversized-detail|0";
            if(Has(text,"remote certificate is invalid")||Has(text,"RemoteCertificateChainErrors")||Has(text,"certificate chain was issued by an authority that is not trusted"))return "tls-certificate-validation|0";
            if(Has(text,"RemoteCertificateNameMismatch")||Has(text,"CERT_E_CN_NO_MATCH"))return "tls-certificate-name|0";
            if(Has(text,"AuthenticationException")||Has(text,"SSL handshake failed")||Has(text,"TLS handshake failed"))return "tls-handshake|0";
            if(Has(text,"SocketException")||Has(text,"SocketError.")){
                if(Has(text,"ConnectionRefused")||Has(text,"actively refused"))return "socket-refused|10061";
                if(Has(text,"TimedOut")||Has(text,"timed out"))return "socket-timeout|10060";
                if(Has(text,"ConnectionReset")||Has(text,"forcibly closed"))return "socket-reset|10054";
                if(Has(text,"HostNotFound")||Has(text,"No such host is known"))return "socket-name-resolution|11001";
                if(Has(text,"NetworkUnreachable"))return "socket-network-unreachable|10051";
            }
            return "unclassified-detail|0";
        }
    }
}

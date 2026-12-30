import Foundation
import os

/// Sony Bravia istemcisi — lib/bravia.js'in Swift portu.
///
/// Üç resmî arayüz (otomatik algılanır):
///  1. REST API          JSON-RPC over HTTP   POST /sony/<service>   (X-Auth-PSK)
///  2. IRCC-IP           SOAP over HTTP        POST /sony/ircc
///  3. Simple IP control raw TCP                port 20060, 24 bayt
final class BraviaClient {

    private static let log = Logger(subsystem: "net.tvremote.braviaremote", category: "Bravia")

    let ip: String
    let name: String
    var psk: String
    var port: Int
    var simplePort: Int
    /// nil → henüz algılanmadı
    var mode: Detected.Mode?

    private var idCounter = 1
    lazy var simple = SimpleIPTransport(host: ip, port: UInt16(clamping: simplePort))

    init(ip: String, name: String? = nil, psk: String = "",
         port: Int = 80, simplePort: Int = 20060, mode: Detected.Mode? = nil) {
        self.ip = ip
        self.name = name ?? ip
        self.psk = psk
        self.port = port
        self.simplePort = simplePort
        self.mode = mode
    }

    var base: String { "http://\(ip):\(port)" }

    // MARK: - REST API

    /// JSON-RPC çağrısı. Hata durumunda BraviaError (auth/offline/timeout) fırlatır.
    func rest(_ service: String, _ method: String,
              params: [[String: Any]] = [],
              version: String = "1.0",
              timeout: TimeInterval = 4) async throws -> Any? {
        idCounter += 1
        let body: [String: Any] = [
            "method": method, "id": idCounter, "params": params, "version": version
        ]
        guard let url = URL(string: "\(base)/sony/\(service)") else {
            throw BraviaError("Geçersiz adres: \(base)", kind: .error)
        }
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.timeoutInterval = timeout
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.setValue("application/json", forHTTPHeaderField: "Accept")
        if !psk.isEmpty { req.setValue(psk, forHTTPHeaderField: "X-Auth-PSK") }
        req.httpBody = try JSONSerialization.data(withJSONObject: body)

        let (data, response): (Data, URLResponse)
        do {
            (data, response) = try await URLSession.shared.data(for: req)
        } catch {
            let ns = error as NSError
            if ns.code == NSURLErrorTimedOut {
                throw BraviaError("TV zaman aşımına uğradı", kind: .timeout)
            }
            throw BraviaError("Bağlantı kurulamadı: \(error.localizedDescription)", kind: .offline)
        }

        guard let http = response as? HTTPURLResponse else {
            throw BraviaError("Beklenmeyen yanıt", kind: .error)
        }
        let json = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
        let tvError = json?["error"] as? [Any]

        if http.statusCode != 200 || tvError != nil {
            let needsPsk = http.statusCode == 401 || http.statusCode == 403 ||
                ((tvError?.first as? Int) == 401)
            var msg = "HTTP \(http.statusCode)"
            if let tvError = tvError, tvError.count >= 2 {
                msg = "\(tvError[0]) – \(tvError[1])"
            }
            throw BraviaError("\(service).\(method) hatası: \(msg)",
                              kind: needsPsk ? .auth : .error,
                              status: http.statusCode, needsPsk: needsPsk)
        }
        return json?["result"]
    }

    // MARK: - IRCC-IP (SOAP)

    /// IRCC tuş kodu gönder. `nameOrCode`: IRCC tablosundaki ad ya da ham base64 kod.
    func ircc(_ nameOrCode: String) async throws -> Bool {
        let code = IRCC.code(for: nameOrCode) ?? nameOrCode
        guard !code.isEmpty else {
            throw BraviaError("Bilinmeyen IRCC komutu: \(nameOrCode)", kind: .unsupported)
        }
        let xml =
            "<?xml version=\"1.0\"?>" +
            "<s:Envelope xmlns:s=\"http://schemas.xmlsoap.org/soap/envelope/\" " +
            "s:encodingStyle=\"http://schemas.xmlsoap.org/soap/encoding/\">" +
            "<s:Body><u:X_SendIRCC xmlns:u=\"urn:schemas-sony-com:service:IRCC:1\">" +
            "<IRCCCode>\(code)</IRCCCode></u:X_SendIRCC></s:Body></s:Envelope>"

        guard let url = URL(string: "\(base)/sony/ircc") else {
            throw BraviaError("Geçersiz adres: \(base)", kind: .error)
        }
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.timeoutInterval = 4
        req.setValue("text/xml; charset=UTF-8", forHTTPHeaderField: "Content-Type")
        req.setValue("\"urn:schemas-sony-com:service:IRCC:1#X_SendIRCC\"", forHTTPHeaderField: "SOAPACTION")
        req.setValue("*/*", forHTTPHeaderField: "Accept")
        if !psk.isEmpty { req.setValue(psk, forHTTPHeaderField: "X-Auth-PSK") }
        req.httpBody = Data(xml.utf8)

        let (data, response): (Data, URLResponse)
        do { (data, response) = try await URLSession.shared.data(for: req) }
        catch { throw BraviaError("Bağlantı kurulamadı: \(error.localizedDescription)", kind: .offline) }

        guard let http = response as? HTTPURLResponse else {
            throw BraviaError("Beklenmeyen yanıt", kind: .error)
        }
        if http.statusCode != 200 {
            let needsPsk = http.statusCode == 401 || http.statusCode == 403
            let text = String(decoding: data.prefix(120), as: UTF8.self)
            throw BraviaError("IRCC-IP hatası: HTTP \(http.statusCode)\(text.isEmpty ? "" : " – \(text)")",
                              kind: needsPsk ? .auth : .error,
                              status: http.statusCode, needsPsk: needsPsk)
        }
        return true
    }

    // MARK: - Algılama

    /// Bu TV hangi arayüzü destekliyor? REST önceliklidir (lib/bravia.js:358-395).
    /// timeoutMs 5000: TV'nin HTTP yanıtı 1.8s'yi aşabiliyor (KD-55X8505C REST "ready"
    /// olana kadar ulaşıp sonra iptal oluyordu — çok kısa timeout).
    static func detect(ip: String, psk: String = "", port: Int = 80,
                       simplePort: Int = 20060,
                       timeoutMs: Int = 5000) async throws -> Detected {
        let t = Double(timeoutMs) / 1000
        let client = BraviaClient(ip: ip, psk: psk, port: port, simplePort: simplePort)

        // Probe'lar asılı kalırsa (URLSession timeout tetiklenmese bile) detect bloklanmasin:
        // hard-timeout task'i ile yarista — ilk biten kazanir, digerleri (asılı olanlar) iptal.
        let hardLimit = UInt64((t + 1.5) * 1_000_000_000)
        let (r, s): (Detected?, Detected?) = await withTaskGroup(of: (Detected?, Detected?).self) { group in
            group.addTask {
                async let rp = probeRest(client, timeout: t)
                async let sp = probeSimple(client, timeout: t)
                return (try? await rp, try? await sp)
            }
            group.addTask {
                try? await Task.sleep(nanoseconds: hardLimit)
                return (nil, nil)  // hard timeout — probe'lar hâlâ asılıysa buradan doner
            }
            let first = await group.next() ?? (nil, nil)
            group.cancelAll()
            return first
        }
        if let r = r {
            log.debug("detect OK (rest) ip=\(client.ip, privacy: .public) needsPsk=\(r.needsPsk, privacy: .public)")
            return r
        }
        if let s = s {
            log.debug("detect OK (simple) ip=\(client.ip, privacy: .public)")
            return s
        }
        log.error("detect FAILED (rest+simple both nil / timeout) ip=\(ip, privacy: .public)")
        throw BraviaError("TV bulunamadı veya IP kontrol kapalı", kind: .offline)
    }

    private static func probeRest(_ b: BraviaClient, timeout: TimeInterval) async throws -> Detected {
        do {
            let result = try await b.rest("system", "getPowerStatus", timeout: timeout)
            var power: Bool?
            if let arr = result as? [[String: Any]], let first = arr.first,
               let status = first["status"] as? String {
                power = (status == "active")
            }
            // PSK gerekli mi? Zararsız idempotent yazma: güncel durumu aynı değerle geri gönder.
            var needsPsk = false
            if let power = power {
                do {
                    _ = try await b.rest("system", "setPowerStatus",
                                         params: [["status": power]], timeout: timeout)
                } catch let e as BraviaError where e.kind == .auth || e.needsPsk {
                    needsPsk = true
                } catch { /* ağ hatası: PSK talebi değil */ }
            }
            return Detected(mode: .rest, needsPsk: needsPsk, power: power)
        } catch let e as BraviaError where e.needsPsk {
            return Detected(mode: .rest, needsPsk: true, power: nil)
        }
    }

    private static func probeSimple(_ b: BraviaClient, timeout: TimeInterval) async throws -> Detected {
        let a = try await b.simple.query("POWR", timeoutMs: Int(timeout * 1000))
        return Detected(mode: .simple, needsPsk: false, power: a.lastParam == "1")
    }
}
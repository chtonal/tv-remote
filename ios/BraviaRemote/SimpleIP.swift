import Foundation
import Network

/// Simple IP control — 24 baytlık sabit mesaj protokolü.
/// lib/bravia.js:125-159 (simpleMsg / parseSimple / simpleAnswer) portu.
///
///    bayt 0-1   : 0x2A 0x53  ("*S")
///    bayt 2     : mesaj tipi (C = komut, E = sorgu, A = yanıt, N = bildirim)
///    bayt 3-6   : fourCC (ör. "POWR", "VOLU")
///    bayt 7-22  : 16ASCII parametre ('#' = parametresiz dolgu)
///    bayt 23    : 0x0A (LF)
enum SimpleIP {

    static let messageLength = 24

    /// 24 baytlık mesaj üret. `params` en fazla 16 karakter; kısaysa '#' ile dolar.
    static func message(type: Character, fourCC: String, params: String = "") -> Data {
        var buf = [UInt8](repeating: 0, count: messageLength)
        buf[0] = 0x2A
        buf[1] = 0x53
        buf[2] = type.asciiValue ?? 0x3F  // ASCII bayt (tip her zaman C/E/A/N)
        let cc = Array(fourCC.utf8.prefix(4))
        for i in 0..<4 { buf[3 + i] = i < cc.count ? cc[i] : 0x23 }  // 0x23 = '#'
        let p = Array(params.utf8.prefix(16))
        for i in 0..<16 { buf[7 + i] = i < p.count ? p[i] : 0x23 }   // 0x23 = '#'
        buf[23] = 0x0A
        return Data(buf)
    }

    /// Akıştan 24 baytlık mesajlar çıkar. Baş aralığı varsa 1 bayt ilerleyerek tara.
    static func parse(_ data: Data) -> [SimpleMessage] {
        var out: [SimpleMessage] = []
        let bytes = [UInt8](data)
        var i = 0
        while i + messageLength <= bytes.count {
            if bytes[i] == 0x2A && bytes[i + 1] == 0x53 && bytes[i + 23] == 0x0A {
                let type = Character(UnicodeScalar(UInt32(bytes[i + 2]))!)  // byte 0...255 hep gecerli scalar (surrogate 0xD800+ cok yuksek)
                let fourCC = String(decoding: bytes[(i + 3)..<(i + 7)], as: UTF8.self)
                let params = String(decoding: bytes[(i + 7)..<(i + 23)], as: UTF8.self)
                out.append(SimpleMessage(type: type, fourCC: fourCC, params: params))
                i += messageLength
            } else {
                i += 1
            }
        }
        return out
    }

    /// 'A' yanıtı: tüm parametreler 'F' ise TV komutu reddetmiştir.
    static func answer(from msgs: [SimpleMessage]) throws -> SimpleMessage {
        guard let a = msgs.first(where: { $0.type == "A" }) ?? msgs.first else {
            throw BraviaError("TV yanıt vermedi")
        }
        if !a.params.isEmpty && a.params.allSatisfy({ $0 == "F" }) {
            throw BraviaError("TV komutu reddetti (Simple IP control)")
        }
        return a
    }
}

/// TCP 20060 üzerine tek istek/yanıt. lib/bravia.js:243-294 portu.
final class SimpleIPTransport {
    let host: String
    let port: UInt16

    init(host: String, port: UInt16) {
        self.host = host
        self.port = port
    }

    /// Mesaj gönder, yanıtı bekle.
    /// `extraWaitMs`: ikinci mesajı (ör. *SNPOWR bildirimi) yakalamak için kısa pencere.
    func request(type: Character, fourCC: String, params: String = "",
                 timeoutMs: Int = 3500, extraWaitMs: Int = 150) async throws -> [SimpleMessage] {
        try await withCheckedThrowingContinuation { cont in
            TCPSession(host: host, port: port, type: type, fourCC: fourCC, params: params,
                       timeoutMs: timeoutMs, extraWaitMs: extraWaitMs, continuation: cont).start()
        }
    }

    /// Komut gönder ('C') ve yanıtı doğrula.
    func command(_ fourCC: String, params: String = "") async throws -> SimpleMessage {
        try SimpleIP.answer(from: try await request(type: "C", fourCC: fourCC, params: params))
    }

    /// Sorgu gönder ('E').
    func query(_ fourCC: String, timeoutMs: Int = 3500) async throws -> SimpleMessage {
        try SimpleIP.answer(from: try await request(type: "E", fourCC: fourCC,
                                                     params: String(repeating: "#", count: 16),
                                                     timeoutMs: timeoutMs))
    }
}

/// Tek bir TCP istek-yanıt oturumu.
///
/// Durum, closure'lar arasında paylaşılan mutable değişkenler yerine bu sınıfta
/// tutulur (Swift concurrency'de kaçırılan değişken yakalama hatasız olur) ve
/// NSLock ile korunur. Zaman aşımı + "ikinci mesaj penceresi" birlikte yönetilir.
///
/// ÖNEMLİ: `request`'de `TCPSession(...).start()` local temporary olarak oluşturulur;
/// tüm closure'lar `[weak self]` yakaladığı için instance hemen dealloc olurdu →
/// timeout work + state handler `self=nil` → `continuation` hiç resume olmazdı →
/// `request`/`probeSimple` asılı kalırdı. Bu yüzden aktif oturumlar statik registry'de
/// strong reference ile tutulur, `finish`'ta bırakılır.
private final class TCPSession {
    /// Aktif oturumlar — continuation resume olana kadar instance'ı alive tutar.
    private static var activeSessions: [TCPSession] = []
    private static let sessionsLock = NSLock()

    private func retainSelf() {
        TCPSession.sessionsLock.lock()
        TCPSession.activeSessions.append(self)
        TCPSession.sessionsLock.unlock()
    }

    private func releaseSelf() {
        TCPSession.sessionsLock.lock()
        TCPSession.activeSessions.removeAll { $0 === self }
        TCPSession.sessionsLock.unlock()
    }

    private let host: String
    private let port: UInt16
    private let type: Character
    private let fourCC: String
    private let params: String
    private let timeoutMs: Int
    private let extraWaitMs: Int
    private let continuation: CheckedContinuation<[SimpleMessage], Error>

    private let conn: NWConnection
    private let lock = NSLock()
    private var buffer = Data()
    private var finished = false
    private var timeoutWork: DispatchWorkItem?

    init(host: String, port: UInt16, type: Character, fourCC: String, params: String,
         timeoutMs: Int, extraWaitMs: Int,
         continuation: CheckedContinuation<[SimpleMessage], Error>) {
        self.host = host
        self.port = port
        self.type = type
        self.fourCC = fourCC
        self.params = params
        self.timeoutMs = timeoutMs
        self.extraWaitMs = extraWaitMs
        self.continuation = continuation
        // NWEndpoint.Port 1...65535 aralığını kabul eder; 0 gelirse çökmemesi için taban al.
        let nwPort = NWEndpoint.Port(rawValue: max(port, 1))!
        self.conn = NWConnection(host: NWEndpoint.Host(host), port: nwPort, using: .tcp)
    }

    func start() {
        retainSelf()  // instance'ı alive tut — continuation resume olana kadar
        conn.stateUpdateHandler = { [weak self] state in
            guard let self = self else { return }
            switch state {
            case .ready:
                self.send()
            case .failed(let err):
                self.finish(throwing: BraviaError(
                    "TCP \(self.port) bağlantısı başarısız: \(err.localizedDescription)", kind: .offline))
            default:
                break
            }
        }
        conn.start(queue: DispatchQueue(label: "net.tvremote.simple"))
        scheduleTimeout(afterMs: timeoutMs)
    }

    private func scheduleTimeout(afterMs ms: Int) {
        lock.lock()
        timeoutWork?.cancel()
        let work = DispatchWorkItem { [weak self] in self?.finishCurrent() }
        timeoutWork = work
        lock.unlock()
        DispatchQueue.global().asyncAfter(deadline: .now() + .milliseconds(ms), execute: work)
    }

    private func send() {
        let msg = SimpleIP.message(type: type, fourCC: fourCC, params: params)
        conn.send(content: msg, completion: .contentProcessed { [weak self] err in
            guard let self = self else { return }
            if let err = err {
                self.finish(throwing: BraviaError(
                    "TCP gönderim hatası: \(err.localizedDescription)", kind: .offline))
                return
            }
            self.beginReceive()
        })
    }

    private func beginReceive() {
        conn.receive(minimumIncompleteLength: 1, maximumLength: 65536) { [weak self] data, _, _, err in
            guard let self = self else { return }
            if err != nil {
                // Akış kapandı: elimizdeki mesajlarla çöz (yanıt zaten gelmiş olabilir)
                self.finishCurrent()
                return
            }
            if let data = data {
                self.lock.lock()
                self.buffer.append(data)
                let complete = self.buffer.count >= SimpleIP.messageLength
                self.lock.unlock()
                if complete {
                    // Tam mesaj geldi; kısa bir pencere sonra bitir (bildirimleri de topla)
                    self.scheduleTimeout(afterMs: self.extraWaitMs)
                    return
                }
            }
            self.beginReceive()
        }
    }

    private func finishCurrent() {
        lock.lock()
        let snapshot = buffer
        lock.unlock()
        finish(returning: SimpleIP.parse(snapshot))
    }

    private func finish(returning value: [SimpleMessage]) {
        lock.lock()
        if finished { lock.unlock(); return }
        finished = true
        timeoutWork?.cancel()
        lock.unlock()
        conn.cancel()
        releaseSelf()
        continuation.resume(returning: value)
    }

    private func finish(throwing error: Error) {
        lock.lock()
        if finished { lock.unlock(); return }
        finished = true
        timeoutWork?.cancel()
        lock.unlock()
        conn.cancel()
        releaseSelf()
        continuation.resume(throwing: error)
    }
}

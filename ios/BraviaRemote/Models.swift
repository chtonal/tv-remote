import Foundation

/// Sony Bravia istemci hatası — lib/bravia.js:96-104 (BraviaError) portu.
struct BraviaError: Error, LocalizedError {
    enum Kind: String {
        case error       // genel
        case offline     // TV'ye ulaşılamıyor
        case timeout     // zaman aşımı
        case unsupported // bu TV komutu desteklemiyor
        case auth        // PSK gerekli / hatalı
    }

    let message: String
    let kind: Kind
    let status: Int
    let needsPsk: Bool

    init(_ message: String,
         kind: Kind = .error,
         status: Int = 0,
         needsPsk: Bool = false) {
        self.message = message
        self.kind = kind
        self.status = status
        self.needsPsk = needsPsk
    }

    var errorDescription: String? { message }
}

/// Algılama sonucu — lib/bravia.js:358-395 (Bravia.detect) dönüşü.
struct Detected {
    enum Mode: String { case rest, simple }
    let mode: Mode
    let needsPsk: Bool
    let power: Bool?
}

/// Tek TV kaydı — data/tvs.json şemasıyla aynı.
struct TV: Identifiable, Codable, Hashable {
    var id: Int
    var name: String
    var ip: String
    var psk: String
    var port: Int
    var simplePort: Int
    var mode: String?          // "rest" | "simple" | nil
    var addedAt: String?

    enum CodingKeys: String, CodingKey {
        case id, name, ip, psk, port, simplePort, mode, addedAt
    }

    init(id: Int, name: String, ip: String, psk: String = "",
         port: Int = 80, simplePort: Int = 20060,
         mode: String? = nil, addedAt: String? = nil) {
        self.id = id
        self.name = name
        self.ip = ip
        self.psk = psk
        self.port = port
        self.simplePort = simplePort
        self.mode = mode
        self.addedAt = addedAt
    }
}

/// Salt-okunur durum — lib/bravia.js:398-456 (getState) alanları.
struct TVState {
    var ip: String = ""
    var mode: String? = nil
    var online: Bool = false
    var power: Bool? = nil
    var volume: Int? = nil
    var mute: Bool? = nil
    var maxVolume: Int? = nil
    var model: String? = nil
    var inputName: String? = nil
    var contentUri: String? = nil
    var error: String? = nil
}

/// Simple IP control 24 baytlık mesaj — lib/bravia.js:137-151 (parseSimple) portu.
struct SimpleMessage {
    let type: Character
    let fourCC: String
    let params: String

    /// Son parametre baytı (güç/sessizlik gibi bayraklı komutlar için).
    var lastParam: String { params.last.map { "\($0)" } ?? "" }
    var paramsAsInt: Int? { Int(params) }
}
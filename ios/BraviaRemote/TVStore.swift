import Foundation

/// TV kayıt defteri — data/tvs.json şemasıyla birebir uyumlu JSON kalıcılığı.
/// (Node tarafındaki lib/store.js'in Swift karşılığı: atomik yazım + bozuk dosya yedeği)
@MainActor
final class TVStore: ObservableObject {

    @Published var tvs: [TV] = []
    @Published var nextId: Int = 1

    private let fileURL: URL
    private let encoder: JSONEncoder = {
        let e = JSONEncoder()
        e.outputFormatting = [.prettyPrinted, .sortedKeys]
        return e
    }()
    private let decoder = JSONDecoder()

    init(filename: String = "tvs.json") {
        let dir = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
            ?? URL(fileURLWithPath: NSTemporaryDirectory())
        let appDir = dir.appendingPathComponent("BraviaRemote", isDirectory: true)
        try? FileManager.default.createDirectory(at: appDir, withIntermediateDirectories: true)
        fileURL = appDir.appendingPathComponent(filename)
        load()
    }

    // MARK: - Kalıcılık

    func load() {
        guard FileManager.default.fileExists(atPath: fileURL.path) else { return }
        do {
            let data = try Data(contentsOf: fileURL)
            let decoded = try decoder.decode(Store.self, from: data)
            tvs = decoded.tvs
            nextId = max(decoded.nextId, (decoded.tvs.map(\.id).max() ?? 0) + 1)
        } catch {
            // Bozuk dosya: yedekle, varsayılana düş (Node'daki Store.load ile aynı davranış)
            let bad = fileURL.appendingPathExtension("bad")
            try? FileManager.default.removeItem(at: bad)
            try? FileManager.default.moveItem(at: fileURL, to: bad)
            tvs = []
            nextId = 1
            NSLog("[TVStore] Bozuk kayıt → yedeklendi: %@", bad.path)
        }
    }

    func save() {
        do {
            let data = try encoder.encode(Store(tvs: tvs, nextId: nextId))
            let tmp = fileURL.appendingPathExtension("tmp")
            try data.write(to: tmp, options: [.atomic, .completeFileProtection])
            _ = try FileManager.default.replaceItemAt(fileURL, withItemAt: tmp)
        } catch {
            NSLog("[TVStore] Kaydedilemedi: %@", error.localizedDescription)
        }
    }

    private struct Store: Codable {
        var tvs: [TV]
        var nextId: Int
    }

    // MARK: - CRUD

    @discardableResult
    func add(name: String, ip: String, psk: String = "",
             port: Int = 80, simplePort: Int = 20060,
             mode: String? = nil) -> TV? {
        guard isValidIPv4(ip) || ip.hasSuffix(".local") else { return nil }
        // Aynı IP+port zaten varsa üzerine yaz (Node'daki addTv davranışı)
        if let idx = tvs.firstIndex(where: { $0.ip == ip && $0.port == port }) {
            tvs[idx].name = name.isEmpty ? tvs[idx].name : name
            if !psk.isEmpty { tvs[idx].psk = psk }
            tvs[idx].mode = mode ?? tvs[idx].mode
            save()
            return tvs[idx]
        }
        let tv = TV(id: nextId, name: name.isEmpty ? ip : name, ip: ip, psk: psk,
                    port: port, simplePort: simplePort, mode: mode,
                    addedAt: ISO8601DateFormatter().string(from: Date()))
        nextId += 1
        tvs.append(tv)
        save()
        return tv
    }

    func update(_ tv: TV) {
        guard let idx = tvs.firstIndex(where: { $0.id == tv.id }) else {
            NSLog("[Store.update] id=%d BULUNAMADI (tvs.count=%d)", tv.id, tvs.count)
            return
        }
        tvs[idx] = tv
        NSLog("[Store.update] id=%d idx=%d pskLen=%d -> kaydedildi", tv.id, idx, tv.psk.count)
        save()
    }

    func setMode(_ mode: String?, for id: Int) {
        guard let idx = tvs.firstIndex(where: { $0.id == id }) else { return }
        tvs[idx].mode = mode
        save()
    }

    func remove(id: Int) {
        tvs.removeAll { $0.id == id }
        save()
    }

    func tv(id: Int) -> TV? { tvs.first { $0.id == id } }

    // MARK: - Doğrulama

    private func isValidIPv4(_ s: String) -> Bool {
        let parts = s.split(separator: ".")
        guard parts.count == 4 else { return false }
        return parts.allSatisfy { p in Int(String(p)).map { $0 >= 0 && $0 <= 255 } ?? false }
    }
}
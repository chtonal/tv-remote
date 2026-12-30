import Foundation

/// Semantik aksiyonlar — lib/bravia.js:460-571 portu.
extension BraviaClient {

    /// 16 karaktere sola `fill` ile doldur (Simple IP control parametre alanı).
    private func pad(_ s: String, fill: Character = "0") -> String {
        s.count >= 16 ? String(s.suffix(16))
                      : String(repeating: fill, count: 16 - s.count) + s
    }

    func power(_ on: Bool) async throws {
        if mode == .rest {
            _ = try await rest("system", "setPowerStatus", params: [["status": on]])
            return
        }
        _ = try await simple.command("POWR", params: pad(on ? "1" : "0"))
    }

    func setVolume(_ set: String) async throws {
        if mode == .rest {
            let vol: String
            switch set {
            case "up": vol = "+1"
            case "down": vol = "-1"
            default: vol = set
            }
            _ = try await rest("audio", "setAudioVolume", params: [["target": "speaker", "volume": vol]])
            return
        }
        if set == "up" || set == "down" {
            let a = try await simple.query("VOLU")
            let next = min(100, max(0, (a.paramsAsInt ?? 0) + (set == "up" ? 1 : -1)))
            _ = try await simple.command("VOLU", params: pad(String(next)))
            return
        }
        _ = try await simple.command("VOLU", params: pad(set))
    }

    func setMute(_ on: Bool) async throws {
        if mode == .rest {
            _ = try await rest("audio", "setAudioMute", params: [["status": on]])
            return
        }
        _ = try await simple.command("AMUT", params: pad(on ? "1" : "0"))
    }

    func selectInput(type: String, port: Int) async throws {
        let p = max(1, port)
        if mode == .rest {
            let map: [String: String] = [
                "hdmi": "hdmi", "component": "component", "composite": "component",
                "av": "component", "widi": "widi", "mirroring": "widi"
            ]
            let scheme = map[type.lowercased()] ?? "hdmi"
            _ = try await rest("avContent", "setPlayContent", params: [["uri": "extInput:\(scheme)?port=\(p)"]])
            return
        }
        guard let t = SimpleInputType.code(for: type) else {
            throw BraviaError("Simple IP control desteklemiyor: \(type)", kind: .unsupported)
        }
        // 16 bayt: 7x'0' + tip + 4x'0' + 4 haneli port
        let params = String(repeating: "0", count: 7) + String(t) +
                     String(repeating: "0", count: 4) + String(format: "%04d", p)
        _ = try await simple.command("INPT", params: params)
    }

    func setScene(_ value: String) async throws {
        if mode == .rest {
            _ = try await rest("videoScreen", "setSceneSetting", params: [["value": value]])
            return
        }
        let p = value.count >= 16 ? String(value.prefix(16))
                                  : value + String(repeating: "#", count: 16 - value.count)
        _ = try await simple.command("SCEN", params: p)
    }

    /// Kumandadaki INPUT tuşu (IRCC) — bir girişi seçmekten farklıdır.
    func inputKey() async throws {
        if mode == .simple {
            guard let v = SimpleIR.value(for: "input") else {
                throw BraviaError("Bu TV \"input\" tuşunu desteklemiyor", kind: .unsupported)
            }
            _ = try await simple.command("IRCC", params: String(repeating: "0", count: 15) + String(v))
            return
        }
        _ = try await ircc("input")
    }

    /// Simple IP control IRCC tuşu — 15 sıfır + kod baytı.
    /// Simple IP control IRCC tuşu — 15 sıfır + kod baytı.
    /// (BraviaClient+Dispatch.swift de kullanıyor → internal olmalı)
    func simpleIRCC(_ name: String) async throws {
        guard let v = SimpleIR.value(for: name) else {
            throw BraviaError("Bu TV \"\(name)\" komutunu desteklemiyor", kind: .unsupported)
        }
        _ = try await simple.command("IRCC", params: String(repeating: "0", count: 15) + String(v))
    }
}
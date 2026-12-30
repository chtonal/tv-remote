import Foundation

/// Aksiyon yönlendirici — lib/bravia.js:532-571 (execute) portu.
/// Bilinmeyen adlar IRCC tablosuna düşer (tuş adı ya da ham base64 kod).
extension BraviaClient {

    func execute(_ action: String, params: [String: Any] = [:]) async throws {
        switch action {
        case "power":     try await power((params["on"] as? Bool) ?? true)
        case "powerOff":  try await power(false)
        case "volup":     try await setVolume("up")
        case "voldown":   try await setVolume("down")
        case "mute":      try await setMute((params["on"] as? Bool) ?? true)
        case "unmute":    try await setMute(false)
        case "inputKey":  try await inputKey()
        case "hdmi1":     try await selectInput(type: "hdmi", port: 1)
        case "hdmi2":     try await selectInput(type: "hdmi", port: 2)
        case "hdmi3":     try await selectInput(type: "hdmi", port: 3)
        case "hdmi4":     try await selectInput(type: "hdmi", port: 4)
        case "composite": try await selectInput(type: "composite", port: 1)
        case "component": try await selectInput(type: "component", port: 1)
        case "widi":      try await selectInput(type: "widi", port: 1)
        case "volume":
            guard let v = params["value"] as? String else {
                throw BraviaError("volume: 'value' gerekli", kind: .error)
            }
            try await setVolume(v)
        case "input":
            // params yoksa kumandadaki INPUT tuşu; varsa giriş seçimi
            let type = params["type"] as? String
            let port = params["port"] as? Int
            if type == nil && port == nil { try await inputKey() }
            else { try await selectInput(type: type ?? "hdmi", port: port ?? 1) }
        case "scene":
            try await setScene((params["value"] as? String) ?? "auto")
        case "ircc":
            guard let n = params["name"] as? String else {
                throw BraviaError("ircc: 'name' gerekli", kind: .error)
            }
            _ = try await ircc(n)
        case "raw-ircc":
            guard let c = params["code"] as? String else {
                throw BraviaError("raw-ircc: 'code' gerekli", kind: .error)
            }
            _ = try await ircc(c)
        default:
            // IRCC tablosundaki bir tuş adı mı?
            guard IRCC.code(for: action) != nil else {
                throw BraviaError("Bilinmeyen aksiyon: \(action)", kind: .unsupported)
            }
            if mode == .simple { try await simpleIRCC(action) }
            else { _ = try await ircc(action) }
        }
    }
}
import Foundation

/// Durum sorgusu — lib/bravia.js:398-456 (getState) portu.
extension BraviaClient {

    /// Salt-okunur durum. `mode` daha önce belirlenmemişse otomatik algılar.
    func getState() async throws -> TVState {
        if mode == nil {
            let d = try await BraviaClient.detect(ip: ip, psk: psk, port: port, simplePort: simplePort)
            mode = d.mode
        }
        var st = TVState(ip: ip, mode: mode?.rawValue, online: true)

        switch mode {
        case .rest:
            async let p = try? rest("system", "getPowerStatus")
            async let v = try? rest("audio", "getVolumeInformation")
            async let c = try? rest("avContent", "getPlayingContentInfo")
            async let i = try? rest("system", "getSystemInformation")

            if let arr = await p as? [[String: Any]], let first = arr.first,
               let status = first["status"] as? String {
                st.power = (status == "active")
            }
            if let arr = await v as? [[String: Any]] {
                let sp = arr.first(where: { ($0["target"] as? String) == "speaker" }) ?? arr.first
                if let sp = sp {
                    if let s = sp["volume"] as? String, let n = Int(s) { st.volume = n }
                    else if let n = sp["volume"] as? Int { st.volume = n }
                    st.mute = (sp["mute"] as? Bool)
                    if let s = sp["maxVolume"] as? String, let n = Int(s) { st.maxVolume = n }
                    else if let n = sp["maxVolume"] as? Int { st.maxVolume = n }
                }
            }
            if let arr = await c as? [[String: Any]], let first = arr.first,
               let uri = first["uri"] as? String {
                st.contentUri = uri
            }
            if let arr = await i as? [[String: Any]], let first = arr.first {
                // Firmware'ler farklı anahtar döndürür (KD-55X8505C: model/name/product)
                let model = (first["model"] as? String) ?? (first["productName"] as? String) ?? ""
                let dev = (first["name"] as? String) ?? (first["deviceName"] as? String) ?? ""
                let joined = [model, dev].filter { !$0.isEmpty }.joined(separator: " ")
                if !joined.isEmpty { st.model = joined }
            }
            // Çekirdek sorguların tümü başarısızsa gerçek hatayı göster (PSK vb.)
            if st.power == nil && st.volume == nil {
                throw BraviaError("REST API yanıt vermedi — PSK'yi kontrol edin", kind: .auth, needsPsk: true)
            }

        case .simple, .none:
            if let p = try? await simple.query("POWR") { st.power = p.lastParam == "1" }
            if let v = try? await simple.query("VOLU"), let n = v.paramsAsInt { st.volume = n }
            if let m = try? await simple.query("AMUT") { st.mute = m.lastParam == "1" }
            if let inp = try? await simple.query("INPT") {
                let typeCode = Int(inp.params.dropFirst(7).prefix(1)) ?? 0
                let portNum = Int(inp.params.suffix(4)) ?? 0
                let names: [Int: String] = [1: "hdmi", 3: "composite", 4: "component", 5: "widi"]
                let baseName = names[typeCode] ?? "input"
                st.inputName = portNum > 0 ? "\(baseName) \(portNum)" : baseName
            }
        }
        return st
    }
}
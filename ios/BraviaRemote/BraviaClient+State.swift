import Foundation

/// Durum sorgusu — lib/bravia.js:398-456 (getState) portu.
extension BraviaClient {

    /// `rest` çağrısını hata yutarak sarmalar (başarısızsa nil döner).
    /// Neden: `async let p = try? rest(...)` — `rest` zaten `Any?` döndürür;
    /// `try?` çift optional (`Any??`) üretir ve aşağıdaki `as? [[String: Any]]`
    /// cast'ini sürekli nil yapar → getState hep "yanıt vermedi" atıyordu.
    /// Bu sarmalayıcı tek seviye `Any?` garantiler.
    private func quietRest(_ service: String, _ method: String) async -> Any? {
        do { return try await rest(service, method) } catch { return nil }
    }

    /// Salt-okunur durum. `mode` daha önce belirlenmemişse otomatik algılar.
    func getState() async throws -> TVState {
        if mode == nil {
            let d = try await BraviaClient.detect(ip: ip, psk: psk, port: port, simplePort: simplePort)
            mode = d.mode
        }
        var st = TVState(ip: ip, mode: mode?.rawValue, online: true)

        switch mode {
        case .rest:
            // Güç sorgusunun GERÇEK hatasını yakala — quietRest yutuyordu, bu yüzden
            // bağlantı/zaman aşımı hataları "PSK gerekli" diye gösteriliyordu (yanlış pozitif).
            var powerError: Error?
            do {
                if let arr = try await rest("system", "getPowerStatus") as? [[String: Any]],
                   let first = arr.first, let status = first["status"] as? String {
                    st.power = (status == "active")
                }
            } catch {
                powerError = error
            }

            async let v = quietRest("audio", "getVolumeInformation")
            async let c = quietRest("avContent", "getPlayingContentInfo")
            async let i = quietRest("system", "getSystemInformation")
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
            // Çekirdek sorguların tümü başarısızsa GERÇEK nedeni göster (PSK varsayımı değil).
            if st.power == nil && st.volume == nil {
                if let be = powerError as? BraviaError { throw be }
                let detail = powerError.map { " — \($0.localizedDescription)" } ?? ""
                throw BraviaError("REST API yanıt vermedi\(detail)", kind: .offline)
            }

        case .simple, .none:
            if let p = try? await simple.query("POWR") { st.power = p.lastParam == "1" }
            if let v = try? await simple.query("VOLU"), let n = v.paramsAsInt { st.volume = n }
            if let m = try? await simple.query("AMUT") { st.mute = m.lastParam == "1" }
            if let inp = try? await simple.query("INPT") {
                let typeCode = Int(String(inp.params.dropFirst(7).prefix(1))) ?? 0
                let portNum = Int(String(inp.params.suffix(4))) ?? 0
                let names: [Int: String] = [1: "hdmi", 3: "composite", 4: "component", 5: "widi"]
                let baseName = names[typeCode] ?? "input"
                st.inputName = portNum > 0 ? "\(baseName) \(portNum)" : baseName
            }
        }
        return st
    }
}
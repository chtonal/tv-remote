import SwiftUI

/// Tek TV için komut/durum yöneticisi — web arayüzündeki `send()` + 5 sn poll'ün karşılığı.
@MainActor
final class RemoteViewModel: ObservableObject {
    let tv: TV
    let client: BraviaClient

    @Published var state = TVState()
    @Published var busy = false
    @Published var error: String?
    @Published var needsPsk = false

    init(tv: TV) {
        self.tv = tv
        NSLog("[RVM.init] ip=%@ pskLen=%d", tv.ip, tv.psk.count)
        self.client = BraviaClient(ip: tv.ip, name: tv.name, psk: tv.psk,
                                   port: tv.port, simplePort: tv.simplePort,
                                   mode: tv.mode.flatMap { Detected.Mode(rawValue: $0) })
        state.ip = tv.ip
    }

    /// Bir aksiyon gönder. `busy` sırasında ikinci komut yok sayılır (çift tıklama koruması).
    func send(_ action: String, params: [String: Any] = [:]) {
        guard !busy else { return }
        busy = true
        error = nil
        Task {
            defer { busy = false }
            do {
                try await client.execute(action, params: params)
            } catch let e as BraviaError {
                error = e.message
                needsPsk = e.needsPsk
            } catch {
                self.error = error.localizedDescription
            }
        }
    }

    func refresh() async {
        do {
            state = try await client.getState()
            error = nil
            needsPsk = false
        } catch let e as BraviaError {
            var st = state
            st.online = false
            st.error = e.message
            state = st
            error = e.message
            needsPsk = e.needsPsk
        } catch {
            var st = state
            st.online = false
            st.error = error.localizedDescription
            state = st
            self.error = error.localizedDescription
        }
    }

    var isOffline: Bool { state.online == false }
    var isOn: Bool { state.power == true }
}
import Foundation
import Network
import UIKit

/// mDNS/Bonjour keşfi — lib/discovery.js'in Swift karşılığı.
///
/// iOS 14+ yerel ağ izni ve Info.plist'teki `NSBonjourServices` ZORUNLU;
/// eksikse NWBrowser SESSİZCE boş sonuç döndürür (en yaygın kurulum hatası).
final class Discovery: NSObject, ObservableObject {

    struct DiscoveredTV: Identifiable, Hashable {
        let ip: String          // çözümlenmiş IPv4 (çözülemediyse .local adı kalır)
        let name: String
        let serviceType: String
        var id: String { ip }
    }

    @Published var found: [DiscoveredTV] = []
    @Published var isBrowsing = false
    /// Yerel ağ izni reddedildiğinde NWBrowser .failed duruma düşer.
    @Published var permissionDenied = false

    private static let serviceTypes = ["_ip-control._tcp", "_androidtvremote2._tcp", "_sony._tcp"]
    private var browsers: [NWBrowser] = []
    private var seen: Set<String> = []
    /// Cozum sonuclari isleme (seen dedupe + found publish) icin serial queue — thread-safe.
    private let resolveQueue = DispatchQueue(label: "net.tvremote.discovery.bookkeeping")

    // MARK: - Tarama

    func start() {
        guard !isBrowsing else { return }
        isBrowsing = true
        permissionDenied = false
        seen.removeAll()
        found.removeAll()

        browsers = Self.serviceTypes.map { type in
            let desc = NWBrowser.Descriptor.bonjour(type: type, domain: "local")
            let b = NWBrowser(for: desc, using: .tcp)
            b.stateUpdateHandler = { [weak self] state in
                if case .failed = state {
                    DispatchQueue.main.async { self?.permissionDenied = true }
                }
            }
            b.browseResultsChangedHandler = { [weak self] results, _ in
                self?.handle(results, type: type)
            }
            b.start(queue: DispatchQueue(label: "net.tvremote.discovery"))
            return b
        }
    }

    func stop() {
        for b in browsers { b.cancel() }
        browsers.removeAll()
        isBrowsing = false
    }

    // MARK: - Sonuç işleme

    private func handle(_ results: Set<NWBrowser.Result>, type: String) {
        for result in results {
            let endpoint = result.endpoint
            let name = serviceName(endpoint)
            if let hostText = endpointHostText(endpoint) {
                // .hostPort: dogrudan cozumlenmis host var.
                register(hostText: hostText, name: name, type: type)
            } else {
                // .service (bonjour): host yok — NWConnection ile SRV+A coz.
                resolveEndpoint(endpoint, name: name, type: type)
            }
        }
    }

    /// .service endpoint'ini gecici bir NWConnection ile coz. DNS SRV+A cozumlenince
    /// path.remoteEndpoint .hostPort'a donusur; host'u yakalip baglantiyi iptal ederiz.
    private func resolveEndpoint(_ endpoint: NWEndpoint, name: String?, type: String) {
        let conn = NWConnection(to: endpoint, using: .tcp)
        conn.pathUpdateHandler = { [weak self, weak conn] path in
            guard let self = self else { return }
            if case let .hostPort(host, _) = path.remoteEndpoint {
                self.register(hostText: host.debugDescription, name: name, type: type)
                conn?.cancel()
            }
        }
        conn.stateUpdateHandler = { [weak conn] state in
            if case .failed = state { conn?.cancel() }
        }
        conn.start(queue: DispatchQueue(label: "net.tvremote.discovery.resolve"))
    }

    /// Cozulen host metnini IPv4'e indir, dedupe et ve found'a ekle (thread-safe).
    private func register(hostText: String, name: String?, type: String) {
        let ip = isIPv4(hostText) ? hostText : (resolveIPv4(hostText) ?? hostText)
        resolveQueue.async { [weak self] in
            guard let self = self else { return }
            guard !self.seen.contains(ip) else { return }
            self.seen.insert(ip)
            let item = DiscoveredTV(ip: ip, name: name ?? ip, serviceType: type)
            DispatchQueue.main.async { self.found.append(item) }
        }
    }

    /// Endpoint'ten anahtar metin (IPv4 ya da .local adı) çıkar.
    private func endpointHostText(_ endpoint: NWEndpoint) -> String? {
        switch endpoint {
        case let .hostPort(host, _):
            return host.debugDescription
        case let .service(_, _, _, _):
            // .service endpoint'inde host yok (name/type/domain/interface). TV IP'sini
            // bulmak icin service cozumleme (NWResolver/baglanma) gerekir — bkz. ROADMAP not.
            return nil
        default:
            return nil
        }
    }

    private func serviceName(_ endpoint: NWEndpoint) -> String? {
        if case let .service(name, _, _, _) = endpoint, !name.isEmpty { return name }
        return nil
    }

    private func isIPv4(_ s: String) -> Bool {
        let parts = s.split(separator: ".")
        guard parts.count == 4 else { return false }
        return parts.allSatisfy { p in Int(String(p)).map { $0 >= 0 && $0 <= 255 } ?? false }
    }

    /// Senkron DNS (getaddrinfo). hints'i NULL geçip AF_INET sonuçlarını filtreliyoruz.
    private func resolveIPv4(_ name: String) -> String? {
        var res: UnsafeMutablePointer<addrinfo>?
        // getaddrinfo C API'si `const char *` ister; Swift String'i withCString ile verir.
        let code = name.withCString { ptr -> Int32 in getaddrinfo(ptr, nil, nil, &res) }
        guard code == 0, let first = res else { return nil }
        defer { freeaddrinfo(first) }
        var cur: UnsafeMutablePointer<addrinfo>? = first
        while let c = cur {
            // sa_family (UInt16) ile AF_INET (Int32) farklı tip → Int'e çevirip karşılaştır.
            if let addr = c.pointee.ai_addr, Int(addr.pointee.sa_family) == Int(AF_INET) {
                let sin = addr.withMemoryRebound(to: sockaddr_in.self, capacity: 1) { $0.pointee }
                var inAddr = sin.sin_addr
                var buf = [CChar](repeating: 0, count: Int(INET_ADDRSTRLEN))
                if inet_ntop(AF_INET, &inAddr, &buf, socklen_t(INET_ADDRSTRLEN)) != nil {
                    return buf.withUnsafeBufferPointer { String(cString: $0.baseAddress!) }
                }
            }
            cur = c.pointee.ai_next
        }
        return nil
    }
}

/// Ayarlar → Gizlilik ve Güvenlik → Yerel Ağ ekranını açar (izin reddedildiyse).
enum LocalNetworkSettings {
    static var url: URL { URL(string: "App-Prefs:PRIVATE=LOCAL_NETWORK")! }

    static func open() {
        guard UIApplication.shared.canOpenURL(url) else { return }
        UIApplication.shared.open(url)
    }
}
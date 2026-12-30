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
            guard let hostText = endpointHostText(result.endpoint) else { continue }
            let ip = isIPv4(hostText) ? hostText : (resolveIPv4(hostText) ?? hostText)
            guard !seen.contains(ip) else { continue }
            seen.insert(ip)
            let item = DiscoveredTV(ip: ip,
                                    name: serviceName(result.endpoint) ?? ip,
                                    serviceType: type)
            DispatchQueue.main.async { [weak self] in self?.found.append(item) }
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
import Foundation
import Network
import UIKit
import os

/// mDNS/Bonjour keşfi — lib/discovery.js'in Swift karşılığı.
///
/// iOS 14+ yerel ağ izni ve Info.plist'teki `NSBonjourServices` ZORUNLU;
/// eksikse NWBrowser SESSİZCE boş sonuç döndürür (en yaygın kurulum hatası).
final class Discovery: NSObject, ObservableObject, NetServiceDelegate {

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

    /// Cozumu süren NetService'leri TUT (strong reference — NetService resolve sirasinda
    /// alive kalmali). DNS-SD cozumu (SRV+A) TCP baglantisi KURMAZ; hostName+addresses verir.
    private var resolvingServices: [NetService] = []
    /// Ayni service ornegini tekrar tekrar cozmemek icin (browseResultsChangedHandler cok kez fire eder).
    private var resolvingNames: Set<String> = []

    private let log = Logger(subsystem: "net.tvremote.braviaremote", category: "Discovery")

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
                // .service (bonjour): host yok — NetService (DNS-SD) ile SRV+A coz.
                resolveEndpoint(endpoint, name: name, type: type)
            }
        }
    }

    /// .service endpoint'ini NetService (DNS-SD) ile coz. SRV+A cozumlenir, TCP baglantisi
    /// KURULMAZ; hostName + addresses (IP'ler) + port doner. NWConnection'un aksine
    /// remoteEndpoint .hostPort'a dönmüyor (dogrulandi) — bu yuzden NetService sart.
    private func resolveEndpoint(_ endpoint: NWEndpoint, name: String?, type: String) {
        guard let instanceName = name, !instanceName.isEmpty else {
            log.error("service endpoint name yok — cozumlenemiyor")
            return
        }
        // NetService delegate callback'leri run loop ister; main thread'de kur+coz.
        DispatchQueue.main.async { [weak self] in
            guard let self = self else { return }
            guard !self.resolvingNames.contains(instanceName) else { return }
            self.resolvingNames.insert(instanceName)
            let svc = NetService(domain: "local", type: type, name: instanceName)
            svc.delegate = self
            self.resolvingServices.append(svc)
            svc.resolve(withTimeout: 10.0)
        }
    }

    // MARK: - NetServiceDelegate

    func netServiceDidResolveAddress(_ sender: NetService) {
        let instanceName = sender.name
        let addrCount = sender.addresses?.count ?? 0
        self.log.debug("NetService resolved: \(instanceName, privacy: .public) host=\(sender.hostName ?? "?", privacy: .public) port=\(sender.port) addrCount=\(addrCount, privacy: .public)")
        // Öncelik: addresses (DNS-SD'nin çözdüğü IP'ler). Yoksa hostName'i getaddrinfo ile çöz.
        var ipText = addressesToIPv4(sender.addresses)
        if ipText == nil, let host = sender.hostName {
            ipText = resolveIPv4(host) ?? host
        }
        cleanupService(sender)
        if let ip = ipText {
            register(hostText: ip, name: instanceName, type: sender.type)
        }
    }

    func netService(_ sender: NetService, didNotResolve errorDict: [String: NSNumber]) {
        self.log.error("NetService did NOT resolve: \(sender.name, privacy: .public) err=\(String(describing: errorDict), privacy: .public)")
        cleanupService(sender)
    }

    /// Cozumu biten NetService'i listelerden cikar (main thread — run loop'un kendisi).
    private func cleanupService(_ sender: NetService) {
        DispatchQueue.main.async { [weak self] in
            guard let self = self else { return }
            self.resolvingNames.remove(sender.name)
            if let idx = self.resolvingServices.firstIndex(where: { $0 === sender }) {
                self.resolvingServices.remove(at: idx)
            }
        }
    }

    /// NetService.addresses ([Data] = sockaddr blob) → IPv4 metin. AF_INET olan ilk adres.
    /// sockaddr_in layout: sa_family (2) + sin_port (2) + sin_addr (4) → sin_addr 4. offset'te.
    private func addressesToIPv4(_ addresses: [Data]?) -> String? {
        guard let addresses = addresses else { return nil }
        for data in addresses where data.count >= MemoryLayout<sockaddr_in>.size {
            var family = sa_family_t()
            data.withUnsafeBytes { raw in family = raw.load(fromByteOffset: 0, as: sa_family_t.self) }
            guard Int(family) == Int(AF_INET) else { continue }
            var inAddr = in_addr()
            data.withUnsafeBytes { raw in inAddr = raw.load(fromByteOffset: 4, as: in_addr.self) }
            var buf = [CChar](repeating: 0, count: Int(INET_ADDRSTRLEN))
            if inet_ntop(AF_INET, &inAddr, &buf, socklen_t(INET_ADDRSTRLEN)) != nil {
                return buf.withUnsafeBufferPointer { String(cString: $0.baseAddress!) }
            }
        }
        return nil
    }

    /// Cozulen host metnini IPv4'e indir, dedupe et ve found'a ekle (thread-safe).
    private func register(hostText: String, name: String?, type: String) {
        let ip = isIPv4(hostText) ? hostText : (resolveIPv4(hostText) ?? hostText)
        resolveQueue.async { [weak self] in
            guard let self = self else { return }
            guard !self.seen.contains(ip) else { return }
            self.seen.insert(ip)
            let item = DiscoveredTV(ip: ip, name: name ?? ip, serviceType: type)
            self.log.debug("REGISTER TV: \(ip, privacy: .public) name=\(name ?? "?", privacy: .public) [\(type, privacy: .public)]")
            DispatchQueue.main.async { self.found.append(item) }
        }
    }

    /// Endpoint'ten anahtar metin (IPv4 ya da .local adı) çıkar.
    private func endpointHostText(_ endpoint: NWEndpoint) -> String? {
        switch endpoint {
        case let .hostPort(host, _):
            return host.debugDescription
        case .service(_, _, _, _):
            // .service endpoint'inde host yok (name/type/domain/interface). TV IP'sini
            // bulmak icin service cozumleme (NetService/DNS-SD) gerekir — bkz. resolveEndpoint.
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
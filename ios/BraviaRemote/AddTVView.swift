import SwiftUI

/// TV ekleme — Bonjour keşfi + manuel IP. (Web arayüzündeki "Televizyon Ekle" modalı)
struct AddTVView: View {
    @ObservedObject var discovery: Discovery
    @EnvironmentObject var store: TVStore
    let onDismiss: () -> Void

    @State private var tab = 0
    @State private var name = ""
    @State private var ip = ""
    @State private var psk = ""
    @State private var testing = false
    @State private var testResult: String?
    @State private var testFailed = false

    var body: some View {
        NavigationStack {
            Form {
                Picker("Yöntem", selection: $tab) {
                    Text("Ağda Tara").tag(0)
                    Text("Manuel IP").tag(1)
                }
                .pickerStyle(.segmented)

                if tab == 0 { discoverySection } else { manualSection }
            }
            .navigationTitle("Televizyon Ekle")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Kapat", action: onDismiss)
                }
            }
            .onAppear { discovery.start() }
            .onDisappear { discovery.stop() }
        }
    }

    // MARK: - Keşif

    @ViewBuilder private var discoverySection: some View {
        if discovery.permissionDenied {
            Section {
                VStack(alignment: .leading, spacing: 8) {
                    Text("Yerel ağ izni reddedilmiş görünüyor.")
                    Text("Ayarlar → Gizlilik ve Güvenlik → Yerel Ağ → Bravia Remote")
                        .font(.caption).foregroundStyle(.secondary)
                    Button("Ayarları aç") { LocalNetworkSettings.open() }
                        .font(.body.bold())
                }
            }
        }
        Section {
            if discovery.found.isEmpty {
                Text(discovery.isBrowsing
                     ? "Taranıyor… (Sony Bravia TV'ler ~5-20 sn içinde görünür)"
                     : "Bulunamadı. TV'de IP kontrol açık mı? Aynı ağda mısın? Manuel IP'yi dene.")
                    .font(.footnote).foregroundStyle(.secondary)
            } else {
                ForEach(discovery.found) { d in
                    Button {
                        name = d.name == d.ip ? "" : d.name
                        ip = d.ip
                        tab = 1
                    } label: {
                        HStack {
                            VStack(alignment: .leading) {
                                Text(d.name).font(.body)
                                Text(d.ip).font(.caption.monospaced()).foregroundStyle(.secondary)
                            }
                            Spacer()
                            Text(d.serviceType.replacingOccurrences(of: "._tcp", with: ""))
                                .font(.caption2).foregroundStyle(.blue)
                        }
                    }
                    .accessibilityLabel("\(d.name), \(d.ip) — bu TV'yi seç")
                }
            }
        } header: {
            HStack {
                Text("Bulunan cihazlar")
                Spacer()
                Button(discovery.isBrowsing ? "Durdur" : "Yenile") {
                    if discovery.isBrowsing { discovery.stop() } else { discovery.start() }
                }
                .font(.caption.bold())
            }
        }
    }

    // MARK: - Manuel

    @ViewBuilder private var manualSection: some View {
        Section("Bilgiler") {
            TextField("Ad (ör. Ev TV)", text: $name)
                .textInputAutocapitalization(.words)
            TextField("IP adresi (ör. 192.168.1.50)", text: $ip)
                .keyboardType(.URL).textInputAutocapitalization(.never)
                .autocorrectionDisabled().font(.body.monospaced())
            SecureField("PSK — 4 haneli anahtar (boş = yok)", text: $psk)
                .keyboardType(.numberPad).textInputAutocapitalization(.never)
        }
        Section {
            Button(testing ? "Test ediliyor…" : "Bağlantıyı test et") {
                Task { await testConnection() }
            }
            .disabled(ip.isEmpty || testing)
            if let testResult {
                Text(testResult).font(.footnote)
                    .foregroundStyle(testFailed ? Color.red : Color.green)
            }
            Button("Ekle") { addTV() }
                .disabled(ip.isEmpty).bold()
        } footer: {
            Text("TV'de: Ayarlar → Ağı ve İnternet → Ev ağı ayarları → IP kontrol açık olmalı.")
                .font(.caption)
        }
    }

    private func testConnection() async {
        testing = true
        testResult = nil
        defer { testing = false }
        do {
            let d = try await BraviaClient.detect(ip: ip.trimmingCharacters(in: .whitespaces), psk: psk)
            testResult = "Başarılı! Mod: \(d.mode == .rest ? "REST API" : "Simple IP control")"
            testFailed = false
        } catch let e as BraviaError {
            testResult = e.needsPsk ? "PSK gerekli veya hatalı — \(e.message)" : e.message
            testFailed = true
        } catch {
            testResult = error.localizedDescription
            testFailed = true
        }
    }

    private func addTV() {
        let cleanIP = ip.trimmingCharacters(in: .whitespaces)
        let saved = store.add(name: name.trimmingCharacters(in: .whitespaces), ip: cleanIP, psk: psk)
        if saved == nil {
            testResult = "Geçersiz IP adresi"
            testFailed = true
            return
        }
        onDismiss()
    }
}
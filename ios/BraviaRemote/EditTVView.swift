import SwiftUI

/// Mevcut TV'yi düzenle (ad / IP / PSK). Web arayüzündeki "TV Ayarları" modalının karşılığı.
struct EditTVView: View {
    @EnvironmentObject var store: TVStore
    @Environment(\.dismiss) private var dismiss

    let tv: TV
    @State private var name: String
    @State private var ip: String
    @State private var psk: String
    @State private var message: String?

    init(tv: TV) {
        self.tv = tv
        _name = State(initialValue: tv.name)
        _ip = State(initialValue: tv.ip)
        _psk = State(initialValue: "")
    }

    var body: some View {
        NavigationStack {
            Form {
                Section("Bilgiler") {
                    TextField("Ad", text: $name)
                    TextField("IP adresi", text: $ip)
                        .keyboardType(.URL).textInputAutocapitalization(.never)
                        .autocorrectionDisabled().font(.body.monospaced())
                    SecureField("Yeni PSK (boş = mevcut kalsın)", text: $psk)
                        .keyboardType(.numberPad).textInputAutocapitalization(.never)
                }
                if let message {
                    Section {
                        Text(message).font(.footnote).foregroundStyle(.orange)
                    }
                }
                Section {
                    Button("Kaydet") { save() }.bold()
                } footer: {
                    Text("IP değiştiyse yeni adresi girin; bulunamadıysa ana ekrandan keşfet.")
                        .font(.caption)
                }
            }
            .navigationTitle("TV Ayarları")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Vazgeç") { dismiss() }
                }
            }
        }
    }

    private func save() {
        let cleanName = name.trimmingCharacters(in: .whitespaces)
        let cleanIP = ip.trimmingCharacters(in: .whitespaces)
        guard !cleanIP.isEmpty else { message = "IP adresi boş olamaz"; return }
        var updated = tv
        if !cleanName.isEmpty { updated.name = cleanName }
        updated.ip = cleanIP
        if !psk.isEmpty { updated.psk = psk }
        NSLog("[EditTV] save tvID=%d pskInputLen=%d updatedPskLen=%d ip=%@",
              tv.id, psk.count, updated.psk.count, updated.ip)
        store.update(updated)
        dismiss()
    }
}
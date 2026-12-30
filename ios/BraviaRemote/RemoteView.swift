import SwiftUI

/// Kumanda ekranı — web arayüzündeki `#remote` bölümünün karşılığı.
struct RemoteView: View {
    let tv: TV
    @StateObject private var vm: RemoteViewModel
    @State private var pollTask: Task<Void, Never>?

    init(tv: TV) {
        self.tv = tv
        _vm = StateObject(wrappedValue: RemoteViewModel(tv: tv))
    }

    var body: some View {
        ScrollView {
            VStack(spacing: 18) {
                statusStrip
                if let err = vm.error { banner(err) }
                powerRow
                volumeChannelRow
                dpad
                utilityRow
                RemoteViewSections.colorRow(vm: vm)
                RemoteViewSections.inputRow(vm: vm)
                RemoteViewSections.numberPad(vm: vm)
                RemoteViewSections.transportRow(vm: vm)
            }
            .padding()
        }
        .navigationTitle(tv.name)
        .navigationBarTitleDisplayMode(.inline)
        .background(Color(.systemGroupedBackground))
        .task {
            await vm.refresh()
            pollTask = Task {
                while !Task.isCancelled {
                    try? await Task.sleep(nanoseconds: 5_000_000_000)
                    await vm.refresh()
                }
            }
        }
        .onDisappear { pollTask?.cancel() }
        .alert("PSK gerekli", isPresented: $vm.needsPsk) {
            Button("Tamam", role: .cancel) { }
        } message: {
            Text("TV ayarındaki 4 haneli anahtarı (PSK) TV düzenleme ekranından girin.")
        }
    }

    // MARK: - Durum şeridi

    var statusStrip: some View {
        HStack(spacing: 8) {
            pill(powerText, color: powerColor)
            if let v = vm.state.volume {
                pill(vm.state.mute == true ? "🔇 \(v)" : "ses \(v)", color: .secondary)
            }
            if let i = vm.state.inputName { pill("giriş: \(i)", color: .secondary) }
            if let m = vm.state.model, !m.isEmpty { pill(m, color: .secondary) }
        }
        .font(.caption)
    }

    func pill(_ text: String, color: Color) -> some View {
        Text(text)
            .padding(.horizontal, 10).padding(.vertical, 5)
            .background(Capsule().fill(Color(.secondarySystemBackground)))
            .foregroundStyle(color)
    }

    func banner(_ text: String) -> some View {
        HStack {
            Image(systemName: "exclamationmark.triangle.fill").foregroundStyle(.orange)
            Text(text).font(.footnote)
            Spacer()
            Button("Yenile") { Task { await vm.refresh() } }.font(.footnote.bold())
        }
        .padding(10)
        .background(RoundedRectangle(cornerRadius: 10).fill(Color(.secondarySystemBackground)))
    }

    var powerColor: Color {
        if vm.isOffline { return .red }
        return vm.isOn ? .green : .secondary
    }

    var powerText: String {
        if vm.isOffline { return "çevrimdışı" }
        guard vm.state.power != nil else { return "bilinmiyor" }
        return vm.isOn ? "Açık" : "Kapalı"
    }

    // MARK: - Tuş grupları

    var powerRow: some View {
        RemoteButton(title: "", systemImage: "power",
                     tint: vm.isOn ? .green : .red, large: true) {
            vm.send(vm.isOn ? "powerOff" : "power")
        }
        .accessibilityLabel(vm.isOn ? "TV'yi kapat" : "TV'yi aç")
    }

    var volumeChannelRow: some View {
        HStack(spacing: 10) {
            RemoteButton(title: "SES −", systemImage: "minus") { vm.send("voldown") }
                .accessibilityLabel("Ses azalt")
            RemoteButton(title: "SES +", systemImage: "plus") { vm.send("volup") }
                .accessibilityLabel("Ses artır")
            RemoteButton(title: "KANAL −", systemImage: "chevron.down") { vm.send("chdown") }
                .accessibilityLabel("Kanal azalt")
            RemoteButton(title: "KANAL +", systemImage: "chevron.up") { vm.send("chup") }
                .accessibilityLabel("Kanal artır")
            RemoteButton(title: vm.state.mute == true ? "SESSİZ AÇ" : "SESSİZ", systemImage: "speaker.slash") {
                vm.send(vm.state.mute == true ? "unmute" : "mute")
            }
            .accessibilityLabel("Sessize al")
        }
    }

    var dpad: some View {
        VStack(spacing: 8) {
            HStack(spacing: 8) {
                Spacer()
                RemoteButton(title: "", systemImage: "chevron.up") { vm.send("up") }
                    .accessibilityLabel("Yukarı")
                Spacer()
            }
            HStack(spacing: 8) {
                RemoteButton(title: "", systemImage: "chevron.left") { vm.send("left") }
                    .accessibilityLabel("Sol")
                RemoteButton(title: "OK", systemImage: "checkmark.circle") { vm.send("ok") }
                    .accessibilityLabel("Onay")
                RemoteButton(title: "", systemImage: "chevron.right") { vm.send("right") }
                    .accessibilityLabel("Sağ")
            }
            HStack(spacing: 8) {
                Spacer()
                RemoteButton(title: "", systemImage: "chevron.down") { vm.send("down") }
                    .accessibilityLabel("Aşağı")
                Spacer()
            }
        }
    }

    var utilityRow: some View {
        HStack(spacing: 10) {
            RemoteButton(title: "Ana Menü", systemImage: "house") { vm.send("home") }
                .accessibilityLabel("Ana menü")
            RemoteButton(title: "Geri", systemImage: "arrow.uturn.backward") { vm.send("back") }
                .accessibilityLabel("Geri")
            RemoteButton(title: "INPUT", systemImage: "rectangle.portrait.and.arrow.right") { vm.send("inputKey") }
                .accessibilityLabel("Input tuşu")
        }
    }
}
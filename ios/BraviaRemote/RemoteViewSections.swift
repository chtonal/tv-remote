import SwiftUI

/// Kumandanın alt bölümleri (renk tuşları, girişler, sayılar, oynatma).
/// `RemoteView`'dan ayrı tutuldu ki dosya boyutları okunabilir kalsın.
@MainActor
enum RemoteViewSections {

    static func colorRow(vm: RemoteViewModel) -> some View {
        HStack(spacing: 10) {
            ColorButton(label: "Kırmızı tuş", color: .red) { vm.send("red") }
            ColorButton(label: "Yeşil tuş", color: .green) { vm.send("green") }
            ColorButton(label: "Sarı tuş", color: .yellow) { vm.send("yellow") }
            ColorButton(label: "Mavi tuş", color: .blue) { vm.send("blue") }
        }
    }

    static func inputRow(vm: RemoteViewModel) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text("Girişler").font(.caption.bold()).foregroundStyle(.secondary)
            HStack(spacing: 8) {
                ForEach(1...4, id: \.self) { n in
                    RemoteButton(title: "HDMI \(n)", systemImage: "video") { vm.send("hdmi\(n)") }
                        .accessibilityLabel("HDMI \(n)")
                }
            }
            HStack(spacing: 8) {
                RemoteButton(title: "AV", systemImage: "antenna.radiowaves.left.and.right") { vm.send("composite") }
                    .accessibilityLabel("AV / Composite")
                RemoteButton(title: "Component", systemImage: "cable.coaxial") { vm.send("component") }
                    .accessibilityLabel("Component")
            }
        }
    }

    static func numberPad(vm: RemoteViewModel) -> some View {
        LazyVGrid(columns: Array(repeating: GridItem(.flexible()), count: 5), spacing: 8) {
            ForEach(0...9, id: \.self) { n in
                RemoteButton(title: String(n)) { vm.send("num\(n)") }
                    .accessibilityLabel("Sayı \(n)")
            }
        }
    }

    static func transportRow(vm: RemoteViewModel) -> some View {
        HStack(spacing: 8) {
            transport(vm, "backward.end.fill", "Önceki", "prev")
            transport(vm, "gobackward", "Geri sar", "rewind")
            transport(vm, "play.fill", "Oynat", "play")
            transport(vm, "pause.fill", "Duraklat", "pause")
            transport(vm, "stop.fill", "Durdur", "stop")
            transport(vm, "goforward", "İleri sar", "forward")
            transport(vm, "forward.end.fill", "Sonraki", "next")
        }
    }

    private static func transport(_ vm: RemoteViewModel, _ icon: String,
                                  _ label: String, _ action: String) -> some View {
        RemoteButton(title: "", systemImage: icon) { vm.send(action) }
            .accessibilityLabel(label)
    }
}
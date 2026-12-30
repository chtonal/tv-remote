import SwiftUI

/// Kumanda tuşu — iOS erişilebilirlik (VoiceOver) etiketleri ve 44+ pt dokunma alanı ile.
struct RemoteButton: View {
    let title: String
    var systemImage: String? = nil
    var tint: Color = .primary
    var large: Bool = false
    let action: () -> Void

    @State private var pressed = false

    var body: some View {
        Button(action: action) {
            VStack(spacing: 4) {
                if let systemImage {
                    Image(systemName: systemImage)
                        .font(large ? .title : .body)
                        .foregroundStyle(tint)
                }
                if !title.isEmpty {
                    Text(title).font(large ? .headline : .caption2.bold())
                }
            }
            .frame(maxWidth: .infinity, minHeight: large ? 88 : 52)
            .background(RoundedRectangle(cornerRadius: 12).fill(Color(.secondarySystemBackground)))
            .scaleEffect(pressed ? 0.95 : 1)
            .animation(.easeOut(duration: 0.08), value: pressed)
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
        .simultaneousGesture(
            DragGesture(minimumDistance: 0)
                .onChanged { _ in pressed = true }
                .onEnded { _ in pressed = false }
        )
    }

    private var label: String {
        title.isEmpty ? (systemImage ?? "tuş") : title
    }
}

/// Renkli tuş (kırmızı/yeşil/sarı/mavi) — daire gösterim.
struct ColorButton: View {
    let label: String
    let color: Color
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Circle()
                .fill(color)
                .frame(height: 44)
                .overlay(Circle().stroke(color.opacity(0.45), lineWidth: 6))
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
    }
}
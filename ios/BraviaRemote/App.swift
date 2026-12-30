import SwiftUI

@main
struct BraviaRemoteApp: App {
    @StateObject private var store = TVStore()

    var body: some Scene {
        WindowGroup {
            ContentView()
                .environmentObject(store)
                .preferredColorScheme(.dark)
        }
    }
}

// MARK: - Ana ekran: TV listesi + ekleme

struct ContentView: View {
    @EnvironmentObject var store: TVStore
    @StateObject private var discovery = Discovery()
    @State private var showAdd = false
    @State private var editing: TV?
    @State private var statuses: [Int: TVState] = [:]
    @State private var pollTask: Task<Void, Never>?

    var body: some View {
        NavigationStack {
            Group {
                if store.tvs.isEmpty { emptyState } else { tvList }
            }
            .navigationTitle("Bravia Remote")
            .toolbar {
                ToolbarItem(placement: .primaryAction) {
                    Button { showAdd = true } label: { Image(systemName: "plus") }
                        .accessibilityLabel("Televizyon ekle")
                }
            }
            .sheet(isPresented: $showAdd) { AddTVView(discovery: discovery, onDismiss: { showAdd = false }) }
            .sheet(item: $editing) { tv in EditTVView(tv: tv) }
            .task { startPolling() }
            .onDisappear { pollTask?.cancel() }
        }
    }

    /// iOS 16 uyumlu boş durum (ContentUnavailableView iOS 17+ ister).
    private var emptyState: some View {
        VStack(spacing: 14) {
            Image(systemName: "tv").font(.system(size: 52)).foregroundStyle(.secondary)
            Text("Henüz televizyon yok").font(.title3.bold())
            Text("Yerel ağdaki Sony Bravia TV'leri keşfedin veya IP adresiyle manuel ekleyin.")
                .font(.subheadline).foregroundStyle(.secondary)
                .multilineTextAlignment(.center)
            Button { showAdd = true } label: {
                Label("Televizyon ekle", systemImage: "plus.circle.fill").font(.body.bold())
            }
            .padding(.top, 6)
        }
        .padding(32)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    private var tvList: some View {
        List {
            ForEach(store.tvs) { tv in
                NavigationLink { RemoteView(tv: tv) } label: { TVRow(tv: tv, state: statuses[tv.id]) }
                    .swipeActions(edge: .trailing) {
                        Button(role: .destructive) {
                            store.remove(id: tv.id)
                            statuses[tv.id] = nil
                        } label: { Label("Sil", systemImage: "trash") }
                        Button { editing = tv } label: { Label("Düzenle", systemImage: "slider.horizontal.3") }
                            .tint(.blue)
                    }
            }
        }
        .listStyle(.insetGrouped)
        .refreshable { await refreshAll() }
    }

    // MARK: - Durum yoklaması (web arayüzündeki 5 sn'lik poll'ün karşılığı)

    private func startPolling() {
        pollTask?.cancel()
        pollTask = Task {
            while !Task.isCancelled {
                await refreshAll()
                try? await Task.sleep(nanoseconds: 5_000_000_000)
            }
        }
    }

    private func refreshAll() async {
        await withTaskGroup(of: (Int, TVState?).self) { group in
            for tv in store.tvs {
                group.addTask {
                    let client = BraviaClient(ip: tv.ip, name: tv.name, psk: tv.psk,
                                              port: tv.port, simplePort: tv.simplePort,
                                              mode: tv.mode.flatMap { Detected.Mode(rawValue: $0) })
                    do { return (tv.id, try await client.getState()) }
                    catch {
                        var st = TVState(ip: tv.ip, online: false)
                        st.error = (error as? BraviaError)?.message ?? error.localizedDescription
                        return (tv.id, st)
                    }
                }
            }
            for await (id, st) in group {
                if let st = st {
                    await MainActor.run {
                        statuses[id] = st
                        if let mode = st.mode, mode != store.tv(id: id)?.mode {
                            store.setMode(mode, for: id)
                        }
                    }
                }
            }
        }
    }
}

// MARK: - Satır görünümü

struct TVRow: View {
    let tv: TV
    let state: TVState?

    var body: some View {
        HStack(spacing: 12) {
            Circle().fill(dotColor).frame(width: 10, height: 10)
                .accessibilityLabel(statusText)
            VStack(alignment: .leading, spacing: 3) {
                Text(tv.name).font(.headline)
                Text(tv.ip).font(.subheadline.monospaced()).foregroundStyle(.secondary)
                if let model = state?.model, !model.isEmpty {
                    Text(model).font(.caption).foregroundStyle(.secondary)
                }
            }
            Spacer()
            VStack(alignment: .trailing, spacing: 3) {
                if let p = state?.power {
                    Text(p ? "Açık" : "Kapalı").font(.caption.bold())
                        .foregroundStyle(p ? Color.green : Color.secondary)
                }
                if let v = state?.volume {
                    Text(state?.mute == true ? "sessiz \(v)" : "ses \(v)")
                        .font(.caption2).foregroundStyle(.secondary)
                }
                if let mode = tv.mode {
                    Text(mode == "rest" ? "REST" : "Simple IP")
                        .font(.caption2.bold()).foregroundStyle(.blue)
                }
            }
        }
        .padding(.vertical, 4)
    }

    private var dotColor: Color {
        guard let state = state else { return .gray }
        if state.online == false { return .red }
        return state.power == true ? .green : .gray
    }

    private var statusText: String {
        guard let state = state else { return "durum bilinmiyor" }
        if state.online == false { return "çevrimdışı" }
        return state.power == true ? "açık" : "kapalı"
    }
}
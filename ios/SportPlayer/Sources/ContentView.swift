import SwiftUI

struct ContentView: View {
    @EnvironmentObject var store: ChannelStore
    @State private var search = ""
    @State private var showAdd = false
    @State private var showImport = false
    @State private var editing: Channel?
    @State private var playing: Channel?

    private var filtered: [Channel] {
        search.isEmpty ? store.channels
            : store.channels.filter { $0.name.localizedCaseInsensitiveContains(search) }
    }

    var body: some View {
        NavigationStack {
            Group {
                if store.channels.isEmpty {
                    emptyState
                } else {
                    list
                }
            }
            .navigationTitle("سبورت بلاير")
            .searchable(text: $search, prompt: "ابحث عن قناة")
            .toolbar {
                ToolbarItemGroup(placement: .primaryAction) {
                    Menu {
                        Button { showAdd = true } label: { Label("إضافة قناة", systemImage: "plus") }
                        Button { showImport = true } label: { Label("استيراد قائمة M3U", systemImage: "square.and.arrow.down") }
                    } label: { Image(systemName: "plus.circle.fill") }
                }
            }
            .sheet(isPresented: $showAdd) { ChannelEditor(channel: nil) }
            .sheet(item: $editing) { ChannelEditor(channel: $0) }
            .sheet(isPresented: $showImport) { ImportView() }
            .fullScreenCover(item: $playing) { PlayerScreen(channel: $0) }
        }
    }

    private var list: some View {
        List {
            ForEach(store.groups.filter { g in filtered.contains { $0.group == g } }, id: \.self) { group in
                Section(group) {
                    ForEach(filtered.filter { $0.group == group }) { ch in
                        Button { playing = ch } label: { ChannelRow(channel: ch) }
                            .swipeActions {
                                Button(role: .destructive) { store.delete(ch) } label: { Label("حذف", systemImage: "trash") }
                                Button { editing = ch } label: { Label("تعديل", systemImage: "pencil") }.tint(.orange)
                            }
                    }
                }
            }
        }
    }

    private var emptyState: some View {
        VStack(spacing: 16) {
            Image(systemName: "sportscourt.fill").font(.system(size: 64)).foregroundStyle(.green)
            Text("ما فيه قنوات بعد").font(.title2.bold())
            Text("أضف رابط بث مباشر (m3u8) أو استورد قائمة M3U").foregroundStyle(.secondary)
                .multilineTextAlignment(.center)
            HStack {
                Button("إضافة قناة") { showAdd = true }.buttonStyle(.borderedProminent)
                Button("استيراد قائمة") { showImport = true }.buttonStyle(.bordered)
            }
        }
        .padding()
    }
}

struct ChannelRow: View {
    let channel: Channel
    var body: some View {
        HStack(spacing: 12) {
            AsyncImage(url: URL(string: channel.logo ?? "")) { img in
                img.resizable().scaledToFit()
            } placeholder: {
                Image(systemName: "tv").foregroundStyle(.green)
            }
            .frame(width: 44, height: 44)
            .background(Color.white.opacity(0.06), in: RoundedRectangle(cornerRadius: 8))
            Text(channel.name).foregroundStyle(.primary)
            Spacer()
            Image(systemName: "play.circle.fill").foregroundStyle(.green).font(.title2)
        }
    }
}

struct ChannelEditor: View {
    @EnvironmentObject var store: ChannelStore
    @Environment(\.dismiss) var dismiss
    let channel: Channel?
    @State private var name = ""
    @State private var url = ""
    @State private var group = ""

    var body: some View {
        NavigationStack {
            Form {
                TextField("اسم القناة", text: $name)
                TextField("رابط البث", text: $url)
                    .keyboardType(.URL).textInputAutocapitalization(.never).autocorrectionDisabled()
                    .environment(\.layoutDirection, .leftToRight)
                TextField("التصنيف (اختياري)", text: $group)
            }
            .navigationTitle(channel == nil ? "قناة جديدة" : "تعديل القناة")
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("إلغاء") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("حفظ") {
                        let g = group.trimmingCharacters(in: .whitespaces)
                        var c = channel ?? Channel(name: "", url: "")
                        c.name = name.isEmpty ? "قناة" : name
                        c.url = url.trimmingCharacters(in: .whitespacesAndNewlines)
                        c.group = g.isEmpty ? "عام" : g
                        if channel == nil { store.add(c) } else { store.update(c) }
                        dismiss()
                    }
                    .disabled(url.isEmpty)
                }
            }
            .onAppear {
                if let c = channel { name = c.name; url = c.url; group = c.group }
            }
        }
    }
}

struct ImportView: View {
    @EnvironmentObject var store: ChannelStore
    @Environment(\.dismiss) var dismiss
    @State private var link = ""
    @State private var pasted = ""
    @State private var message: String?
    @State private var loading = false

    var body: some View {
        NavigationStack {
            Form {
                Section("من رابط") {
                    TextField("https://.../playlist.m3u", text: $link)
                        .keyboardType(.URL).textInputAutocapitalization(.never).autocorrectionDisabled()
                        .environment(\.layoutDirection, .leftToRight)
                    Button(loading ? "جاري التحميل…" : "استيراد من الرابط") {
                        loading = true
                        Task {
                            do {
                                let n = try await store.importPlaylist(from: link)
                                message = "تمت إضافة \(n) قناة"
                            } catch {
                                message = "تعذّر الاستيراد: \(error.localizedDescription)"
                            }
                            loading = false
                        }
                    }
                    .disabled(link.isEmpty || loading)
                }
                Section("أو الصق محتوى M3U") {
                    TextEditor(text: $pasted).frame(minHeight: 120)
                        .environment(\.layoutDirection, .leftToRight)
                    Button("استيراد النص") {
                        let n = store.importText(pasted)
                        message = n > 0 ? "تمت إضافة \(n) قناة" : "ما لقيت قنوات في النص"
                    }
                    .disabled(pasted.isEmpty)
                }
                if let message { Section { Text(message) } }
            }
            .navigationTitle("استيراد قائمة")
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("تم") { dismiss() } } }
            .onAppear { link = store.playlistURL }
        }
    }
}

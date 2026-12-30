package com.diexar.keepcapture

/** Run by scripts/check-archive-android.mjs. */
fun main() {
    // Only an open label has an archive part.
    require(ArchiveInLabel.shows(inNotes = true, remindersOnly = false, label = "Films"))
    require(ArchiveInLabel.shows(inNotes = true, remindersOnly = false, label = "Paper drawer"))
    require(!ArchiveInLabel.shows(inNotes = true, remindersOnly = false, label = null)) { "Notes itself stays without archived notes" }
    require(!ArchiveInLabel.shows(inNotes = true, remindersOnly = true, label = "Films"))
    require(!ArchiveInLabel.shows(inNotes = false, remindersOnly = false, label = "Films"))

    // Several notes chosen: all archived puts them back, a mix archives only the others.
    val archived = setOf("a", "b")
    require(ArchiveInLabel.restores(setOf("a", "b"), archived) && ArchiveInLabel.moves(setOf("a", "b"), archived) == listOf("a", "b"))
    require(!ArchiveInLabel.restores(setOf("a", "x"), archived) && ArchiveInLabel.moves(setOf("a", "x", "y"), archived) == listOf("x", "y"))
    require(!ArchiveInLabel.restores(setOf("x"), archived) && ArchiveInLabel.moves(setOf("x"), archived) == listOf("x"))
    require(!ArchiveInLabel.restores(emptySet<String>(), archived)) { "nothing chosen restores nothing" }
    require(!ArchiveInLabel.restores(setOf("x"), emptySet()))

    // The quick look may say yes too often, never no for a note that has a label.
    for (note in listOf("---\njotdrop_labels: [Films]\n---\ntext", "---\r\ntags: []\r\nJotDrop_Labels:\r\n  - Films\r\n---\r\n", "---\njotdrop_labels: \"Films\"\n---")) {
        require(FrontmatterParser.parse(note).meta.labels == listOf("Films")) { note }
        require(ArchiveInLabel.mayHaveLabel(note)) { note }
    }
    require(!ArchiveInLabel.mayHaveLabel("---\nsource: Google Keep\n---\ntext") && !ArchiveInLabel.mayHaveLabel("jotdrop_labels: [Films]"))

    // The folder itself, not a folder or a note that only looks like it.
    fun at(document: String, tree: String = "primary:Documents/Vault", folder: String = "Mini Notes") = ArchiveInLabel.isArchived(document, tree, folder)
    require(at("primary:Documents/Vault/Mini Notes/Archive/a.md"))
    require(at("primary:Documents/Vault/Mini Notes/Archive/a.md", folder = "/Mini Notes/"))
    require(at("primary:Mini Notes/Archive/a.md", tree = "primary:"))
    require(at("primary:Vault/Archive/a.md", tree = "primary:Vault", folder = ""))
    require(!at("primary:Documents/Vault/Mini Notes/a.md"))
    require(!at("primary:Documents/Vault/Mini Notes/Archive.md"))
    require(!at("primary:Documents/Vault/Mini Notes/Shared/Archive/a.md"))
    require(!at("primary:Documents/Vault/Archive/a.md"))
    require(!at("primary:Documents/Vault2/Mini Notes/Archive/a.md"))
    require(!at("primary:Documents/Vault/Mini Notes/Trash/a.md"))

    // What the app remembers of the notes, so an archive is read once and not after every load of Notes.
    val text = "x".repeat(90)
    /** One load of all notes, as Storage.cachedPreview does it; gives how many files had to be opened. */
    fun NotePreviews.load(notes: List<String>): Int = notes.count { key ->
        (get(key, 1, 90) == null).also { if (it) put(key, NotePreviews.Entry(1, 90, text).apply { used = true }) }
    }
    fun notes(folder: String, count: Int) = List(count) { "$folder/%05d".format(it) }
    val many = NotePreviews(10_000_000)
    require(many.load(notes("a", 12_000)) == 12_000 && many.load(notes("a", 12_000)) == 0) { "more than 5,000 notes are read once" }

    // No room for all: what is remembered stays, and only the rest is read again. Each note takes 97 here.
    val small = NotePreviews(97L * 1000)
    small.load(notes("a", 1200))
    repeat(3) { require(small.load(notes("a", 1200)) == 200) { "only what does not fit is read again" } }
    require(!small.dropUnused() && small.load(notes("a", 1200)) == 200) { "notes that are still there never make way" }
    // A note that changed is remembered again, also without room.
    require(small.put("a/00000", NotePreviews.Entry(2, 91, text + "y")) && small.get("a/00000", 2, 91) != null && small.get("a/00000", 1, 90) == null)

    // Notes that were moved or deleted make way, after a whole load and only when there is no room.
    val later = NotePreviews(97L * 1000)
    for (key in notes("g", 600)) later.put(key, NotePreviews.Entry(1, 90, text))
    require(later.load(notes("a", 400)) == 400 && !later.dropUnused() && later.all.size == 1000) { "with room nothing is dropped" }
    require(later.load(notes("a", 700)) == 300 && later.dropUnused() && later.all.size == 400)
    require(later.load(notes("a", 700)) == 300 && later.load(notes("a", 700)) == 0) { "the room is used again" }

    println("ArchiveInLabel checks passed")
}

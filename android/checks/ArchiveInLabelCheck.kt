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

    println("ArchiveInLabel checks passed")
}

package com.diexar.keepcapture

/**
 * A label shows its archived notes too, last, under "Archive", as Google Keep, the web app and the Obsidian plugin do.
 * The rules without Android, so checks/ArchiveInLabelCheck.kt runs them on the JVM.
 */
internal object ArchiveInLabel {

    /** Of an open label only: the board itself, Reminders, Archive and Trash have no such part. */
    fun shows(inNotes: Boolean, remindersOnly: Boolean, label: String?): Boolean = inNotes && !remindersOnly && label != null

    /** Notes chosen in both parts: only when every one is archived they are put back, else the rest is archived. */
    fun <T> restores(chosen: Set<T>, archived: Set<T>): Boolean = chosen.isNotEmpty() && archived.containsAll(chosen)

    /** What that button works on; an archived note among others stays where it is. */
    fun <T> moves(chosen: Set<T>, archived: Set<T>): List<T> = if (restores(chosen, archived)) chosen.toList() else chosen.filterNot { it in archived }

    /** Whether the start of a note can hold a label at all: most of an archive has none, and is not looked at further. */
    fun mayHaveLabel(start: String): Boolean = start.startsWith("---") && start.contains("jotdrop_labels", ignoreCase = true)

    /** Whether a document is in the Archive folder of [notesFolder], by its place in the folder tree [tree] the user chose. */
    fun isArchived(document: String, tree: String, notesFolder: String): Boolean {
        val root = if (tree.endsWith(":") || tree.endsWith("/")) tree else "$tree/"
        val folder = notesFolder.trim('/').let { if (it.isEmpty()) "" else "$it/" }
        return document.startsWith("$root${folder}Archive/")
    }
}

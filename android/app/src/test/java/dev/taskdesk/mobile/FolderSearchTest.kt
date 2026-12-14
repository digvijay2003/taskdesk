package dev.taskdesk.mobile

import dev.taskdesk.mobile.api.Folder
import org.junit.Assert.assertEquals
import org.junit.Test

class FolderSearchTest {
    private val folders = listOf(Folder("/home/a/Source/taskdesk", false), Folder("/home/a/Source/café", true), Folder("/home/a/Source/linedesk", false))

    @Test fun recentFirstThenRepositories() {
        assertEquals(listOf("/home/a/Source/café", "/home/a/Source/taskdesk", "/home/a/Source/linedesk"), FolderSearch.rows(folders, "").map { it.path })
    }

    @Test fun searchFoldsCaseAndAccents() {
        assertEquals(listOf("/home/a/Source/café"), FolderSearch.rows(folders, "CAFE").map { it.path })
        assertEquals(listOf("/home/a/Source/taskdesk"), FolderSearch.rows(folders, "task").map { it.path })
    }

    @Test fun aTypedPathComesFirst() {
        val r = FolderSearch.rows(folders, "~/work/new")
        assertEquals(FolderSearch.Row("~/work/new", recent = false, typed = true), r.first())
        // A path that is already a folder is not offered twice.
        assertEquals(listOf(false), FolderSearch.rows(folders, "/home/a/Source/linedesk").map { it.typed })
    }
}

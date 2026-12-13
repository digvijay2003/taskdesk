package dev.taskdesk.mobile

import kotlinx.serialization.Serializable

// Projects on the phone, a port of web/projects.ts (the desktop sidebar's own folders): how a list of chats falls into
// the person's projects, and a project page's chats. Pure. The cases of web/projects.cases.json run here
// (ProjectsTest), on the web (web/projects.test.ts) and on the iPhone (ProjectsTests): change them together.

/** One project (GET /api/projects): a stable id, its name, the default working folder and the shared instructions. */
@Serializable
data class Project(
    val id: String,
    val name: String = "",
    val cwd: String? = null,
    val instructions: String? = null,
    val icon: String? = null,
    val color: String? = null,
)

/** What the phone knows of the person's projects (GET /api/projects, server/routes/settings.ts). */
@Serializable
data class ProjectsInfo(
    val sort: String = "list",
    val projects: List<Project> = emptyList(),
    val taskProjects: Map<String, String> = emptyMap(),
)

/** A chat as the rules see it: its id and the main chat of a side chat. */
interface ProjectChat {
    val id: String
    val sideOf: String?
}

/** One section of a list: a project (with `projectId`) or the chats in none (`projectId` null). `ids` is empty while a
 *  project is folded; `count` is always all of its chats in this list. A list with no projects is one section without a
 *  name. */
data class ProjectSection(val projectId: String?, val name: String?, val count: Int, val ids: List<String>)

object Projects {
    /** The heading of the chats in no project (English; the list translates it where it shows). */
    const val NO_PROJECT = "No project"

    /** The project a chat is in: its own, else its main chat's (a side chat). */
    fun projectOf(info: ProjectsInfo, chat: ProjectChat): String? {
        val id = info.taskProjects[chat.id] ?: chat.sideOf?.let { info.taskProjects[it] }
        return id?.takeIf { p -> info.projects.any { it.id == p } }
    }

    /** Whether the list shows projects: the person sorts by projects and has at least one (the desktop's own rule). */
    fun showsProjects(info: ProjectsInfo?): Boolean = info != null && info.sort == "folders" && info.projects.isNotEmpty()

    /** The list (in its own order) in sections: the projects in the person's order, then the chats in none. A project
     *  without chats here shows only with `showEmpty` (the Active list, so its New task stays in reach). */
    fun projectSections(chats: List<ProjectChat>, info: ProjectsInfo?, folded: Collection<String>, showEmpty: Boolean): List<ProjectSection> {
        if (info == null || !showsProjects(info)) return listOf(ProjectSection(null, null, chats.size, chats.map { it.id }))
        val byProject = LinkedHashMap<String?, MutableList<String>>()
        for (c in chats) byProject.getOrPut(projectOf(info, c)) { mutableListOf() }.add(c.id)
        val out = mutableListOf<ProjectSection>()
        for (p in info.projects) {
            val ids = byProject[p.id].orEmpty()
            if (ids.isEmpty() && !showEmpty) continue
            out.add(ProjectSection(p.id, p.name, ids.size, if (p.id in folded) emptyList() else ids))
        }
        val rest = byProject[null].orEmpty()
        if (rest.isNotEmpty()) out.add(ProjectSection(null, NO_PROJECT, rest.size, rest))
        return out
    }

    /** A project page: its active chats, then the archived ones, each newest first. */
    fun <T> projectChatSplit(chats: List<T>, status: (T) -> String, updatedAt: (T) -> Double): Pair<List<T>, List<T>> {
        val newest = chats.sortedByDescending(updatedAt)
        return newest.filter { status(it) != "archived" } to newest.filter { status(it) == "archived" }
    }
}

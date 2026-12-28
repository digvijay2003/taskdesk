// Projects on every client (the desktop sidebar is web/sidesort.ts; this is the part the phone apps share): how a list
// of chats falls into the person's projects, and a project page's chats. Pure. The cases in web/projects.cases.json are
// run here (web/projects.test.ts), on the iPhone (ios/Dreamshift/Projects.swift, ProjectsTests) and on Android
// (Projects.kt, ProjectsTest): change them together.

/** What a client knows of the person's projects (GET /api/projects, server/routes/settings.ts). */
export type ProjectsInfo = {
  sort: 'list' | 'groups' | 'folders';
  projects: { id: string; name: string }[];
  taskProjects: Record<string, string>;
};

/** One section of a list: a project (with `projectId`) or the chats in none (`projectId` null). `ids` is empty while a
 *  project is folded; `count` is always all of its chats in this list. A list with no projects is one section without a
 *  name. */
export type ProjectSection = { projectId: string | null; name: string | null; count: number; ids: string[] };

/** The heading of the chats in no project. */
export const NO_PROJECT = 'No project';

/** The project a chat is in: its own, else its main chat's (a side chat). */
export function projectOf(info: ProjectsInfo, chat: { id: string; sideOf?: string | null }): string | null {
  const id = info.taskProjects[chat.id] ?? (chat.sideOf ? info.taskProjects[chat.sideOf] : undefined);
  return id && info.projects.some((p) => p.id === id) ? id : null;
}

/** Whether the list shows projects: the person sorts by projects and has at least one (the desktop's own rule). */
export const showsProjects = (info: ProjectsInfo | null | undefined): info is ProjectsInfo =>
  !!info && info.sort === 'folders' && info.projects.length > 0;

/** The list (in its own order) in sections: the projects in the person's order, then the chats in none. A project
 *  without chats here shows only with `showEmpty` (the Active list, so its New task stays in reach). */
export function projectSections(
  chats: { id: string; sideOf?: string | null }[],
  info: ProjectsInfo | null | undefined,
  folded: string[],
  showEmpty: boolean,
): ProjectSection[] {
  if (!showsProjects(info)) return [{ projectId: null, name: null, count: chats.length, ids: chats.map((c) => c.id) }];
  const byProject = new Map<string | null, string[]>();
  for (const c of chats) {
    const p = projectOf(info, c);
    byProject.set(p, [...(byProject.get(p) ?? []), c.id]);
  }
  const out: ProjectSection[] = [];
  for (const p of info.projects) {
    const ids = byProject.get(p.id) ?? [];
    if (!ids.length && !showEmpty) continue;
    out.push({ projectId: p.id, name: p.name, count: ids.length, ids: folded.includes(p.id) ? [] : ids });
  }
  const rest = byProject.get(null) ?? [];
  if (rest.length) out.push({ projectId: null, name: NO_PROJECT, count: rest.length, ids: rest });
  return out;
}

/** A project page: its active chats, then the archived ones, each newest first. */
export function projectChatSplit<T extends { id: string; status: string; updatedAt: number }>(chats: T[]): { active: T[]; archived: T[] } {
  const newest = [...chats].sort((a, b) => b.updatedAt - a.updatedAt);
  return { active: newest.filter((c) => c.status !== 'archived'), archived: newest.filter((c) => c.status === 'archived') };
}

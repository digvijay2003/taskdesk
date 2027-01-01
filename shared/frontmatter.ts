/** A Markdown file's leading YAML header (`---` … `---`) as a fenced YAML code block, so Markdown does not read
 *  the text before the closing `---` as a heading. Only at the very start of the file, and only when the first line
 *  is a YAML `key:` line, so a file that starts with a horizontal rule stays unchanged. */
export const frontMatterAsCode = (md: string) =>
  md.replace(
    /^---[ \t]*\r?\n(?=[\w-]+:(?:[ \t]|\r?\n))([\s\S]*?)\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/,
    (_, yaml: string) => `~~~~yaml\n${yaml}\n~~~~\n`,
  );

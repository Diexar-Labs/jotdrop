// esbuild bundles the style sheets of the note editor as text (see esbuild.config.mjs): the editor draws in a shadow
// root, where styles.css does not reach.
declare module "*/editor.css" {
  const source: string;
  export default source;
}

declare module "*/editor-obsidian.css" {
  const source: string;
  export default source;
}

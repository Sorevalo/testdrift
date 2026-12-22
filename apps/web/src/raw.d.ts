// Vite features that the web app uses at build time.

/** `?raw` imports a file as a string: the example reports in the Worker and the example specs on the page. */
declare module '*?raw' {
  const text: string;
  export default text;
}

interface ImportMeta {
  /** Every file that matches a pattern, by its path, as a `data:` address with the content. */
  glob(pattern: string, options: { readonly eager: true; readonly query: '?inline'; readonly import: 'default' }): Record<string, string>;
}

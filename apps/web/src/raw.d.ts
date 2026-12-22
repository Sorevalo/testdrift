// Vite features that the web app uses at build time.

/** `?raw` imports a file as a string: the examples in the Worker and the example specs on the page. */
declare module '*?raw' {
  const text: string;
  export default text;
}

interface ImportMeta {
  /** The addresses of all files that match a pattern, by their path. */
  glob(pattern: string, options: { readonly eager: true; readonly query: '?url'; readonly import: 'default' }): Record<string, string>;
}

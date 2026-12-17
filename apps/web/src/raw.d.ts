// Vite's `?raw` suffix imports a file as a string at build time: the sample
// reports in the Worker and the sample specs on the page.
declare module '*?raw' {
  const text: string;
  export default text;
}

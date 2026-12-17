// Vite's `?raw` suffix imports a file as a string at build time.
declare module '*.json?raw' {
  const text: string;
  export default text;
}

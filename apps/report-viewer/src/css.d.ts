// Stylesheets are imported for their side effect and the logo as text; Vite bundles both.
declare module '*.css';
declare module '*?raw' {
  const text: string;
  export default text;
}

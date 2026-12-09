// electron-vite copies `?asset` imports into the build and resolves the path.
declare module "*.png?asset" {
  const path: string;
  export default path;
}

// Vite inlines `?raw` imports as the file's text.
declare module "*?raw" {
  const text: string;
  export default text;
}

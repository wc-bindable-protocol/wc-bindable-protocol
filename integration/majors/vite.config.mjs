import marko from "@marko/vite";
import solid from "@solidjs/vite-plugin";

export default {
  plugins: [
    solid({ include: /[\\/]solid[\\/].*\.tsx$/ }),
    // Rendered in the browser only: no server entry to link with.
    marko({ linked: false }),
  ],
  // One page per framework. Scanning every page at start-up finds every
  // dependency to pre-bundle: one that is found later reloads the open page,
  // and a reload in the middle of a test fails it for no reason of the
  // adapter's.
  optimizeDeps: { entries: ["*/index.html"] },
};

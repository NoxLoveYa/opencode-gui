const NPM_OMIT_RUNTIME_DEFAULT = /process\.env\.NODE_ENV===?["'`]production["'`]\?\[["'`]dev["'`]\]:\[\]/;

export const bundleDefines = (serverVersion) => ({
  __OPENCODE_SERVER_VERSION__: JSON.stringify(serverVersion),
  'process.env.WS_NO_BUFFER_UTIL': JSON.stringify('1'),
  // external: #9489 Without this, minifying folds NODE_ENV to "production" and agent shells inherit it.
  'process.env.NODE_ENV': 'process.env.NODE_ENV',
});

export const assertRuntimeNodeEnv = async (outputs) => {
  const emitted = await Promise.all(outputs.map((output) => output.text()));
  if (!emitted.some((code) => NPM_OMIT_RUNTIME_DEFAULT.test(code))) {
    throw new Error("Failed to keep NODE_ENV a run-time read in npm's omit default");
  }
};

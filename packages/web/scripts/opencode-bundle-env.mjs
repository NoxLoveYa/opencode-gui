const NPM_OMIT_RUNTIME_DEFAULT = /process\.env\.NODE_ENV===?["'`]production["'`]\?\[["'`]dev["'`]\]:\[\]/;

export const assertRuntimeNodeEnv = async (outputs) => {
  const emitted = await Promise.all(outputs.map((output) => output.text()));
  if (!emitted.some((code) => NPM_OMIT_RUNTIME_DEFAULT.test(code))) {
    throw new Error("Failed to keep NODE_ENV a run-time read in npm's omit default");
  }
};

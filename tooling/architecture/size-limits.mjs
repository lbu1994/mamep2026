export const codePattern = /\.[cm]?[jt]sx?$/;
const testPattern = /(^|\/)tests\/|\.(spec|test|test-utils)\.[cm]?[jt]sx?$/;
const reactPattern = /\.[jt]sx$|(?:^|\/)use(?:-|[A-Z])[^/]*\.[jt]s$/;

export function sizeLimits(file) {
  const test = testPattern.test(file);
  return { file: test ? 800 : 500, fn: test || reactPattern.test(file) ? 150 : 100, test };
}

export function lineOptions(max) {
  return { max, skipBlankLines: true, skipComments: true };
}

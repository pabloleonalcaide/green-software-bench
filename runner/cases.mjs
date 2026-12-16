// Every case lives in cases/<name>/case.mjs and exports:
//   name        - id used in --cases and in the results
//   description - one line about what it measures
//   fixtures    - files that must exist before running (created by `npm run setup`)
//   setup()     - creates the fixtures (optional)
//   beforeEach(variant) - resets state before every run (optional)
//   variants    - [{ name, command: [...argv], stdoutFile? }]. The first one is the baseline.
//
// To add a case, create its folder and add it to this list.

import streams from '../cases/streams/case.mjs';
import logging from '../cases/logging/case.mjs';
import build from '../cases/build/case.mjs';

export const allCases = [streams, logging, build];

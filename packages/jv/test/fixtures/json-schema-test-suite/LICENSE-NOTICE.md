# JSON-Schema-Test-Suite

The fixtures in this folder are converted by `scripts/convert/validator-json-schema-test-suite.ts` from the JSON-Schema-Test-Suite (https://github.com/json-schema-org/JSON-Schema-Test-Suite, commit e2a68a15cd490750fd6b95e604e4054d7d978d1f), `validation/tests` and `validation/tests/optional`. Each fixture keeps its source file. Where Spectral's Ajv 8 instances disagree with the suite, the case records Ajv's outcome under `spectral` and aspec lint follows it.

Licence: MIT.

```text
Copyright (c) 2012 Julian Berman

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
```

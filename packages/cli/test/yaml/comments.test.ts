import { describe, expect, it } from 'vite-plus/test';
import { lostComments, yamlComments } from '../../src/yaml/comments.ts';

const TEXT = `# leading
a: 1 # on a
# before b
b:
  # first item
  - x # on x
  - y
c:
  d: 2
# trailing
`;

describe('yamlComments', () => {
  it('lists every comment with the pointer of its node, in text order', () => {
    expect(yamlComments(TEXT)).toEqual([
      { pointer: '/a', text: ' leading' },
      { pointer: '/a', text: ' on a' },
      { pointer: '/b', text: ' before b' },
      { pointer: '/b/0', text: ' first item' },
      { pointer: '/b/0', text: ' on x' },
      { pointer: '', text: ' trailing' },
    ]);
    expect(yamlComments('x')).toEqual([]);
    expect(yamlComments('# doc\n\na: 1\n')).toEqual([{ pointer: '', text: ' doc' }]);
    expect(yamlComments('# lead\nx # on x\n')).toEqual([
      { pointer: '', text: ' lead' },
      { pointer: '', text: ' on x' },
    ]);
    expect(yamlComments('a: # empty\n  {}\n')).toEqual([{ pointer: '/a', text: ' empty' }]);
    expect(yamlComments('- 1 # one\n')).toEqual([{ pointer: '/0', text: ' one' }]);
    expect(yamlComments('? x\n')).toEqual([]);
    // A complex key is outside the JSON data model (IN-003): its member has no pointer, its comment goes to the map
    expect(yamlComments('? [a]\n: 1 # complex key\nb: # empty\n')).toEqual([
      { pointer: '', text: ' complex key' },
      { pointer: '/b', text: ' empty' },
    ]);
  });

  it('tells the comments a rewrite lost, each occurrence once', () => {
    const after = TEXT.replace('  # first item\n  - x # on x\n', '');
    expect(lostComments(TEXT, after)).toEqual([
      { pointer: '/b/0', text: ' first item' },
      { pointer: '/b/0', text: ' on x' },
    ]);
    expect(lostComments('a: 1 # same\nb: 2 # same\n', 'a: 1 # same\n')).toEqual([{ pointer: '/b', text: ' same' }]);
    expect(lostComments(TEXT, TEXT)).toEqual([]);
  });
});

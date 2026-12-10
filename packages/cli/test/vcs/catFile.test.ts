import { join } from 'node:path';
import { describe, expect, it, vi } from 'vite-plus/test';
import { gitSandbox } from '../support/gitSandbox.ts';
import { tempDir } from '../support/tempDir.ts';
import { AnswerStream } from '../../src/vcs/catFile.ts';
import { openCatFile, parseBatchAnswer } from '../../src/vcs/index.ts';

const decode = (bytes: Uint8Array | undefined): string | undefined =>
  bytes === undefined ? undefined : new TextDecoder().decode(bytes);

describe('parseBatchAnswer', () => {
  it('waits for complete answers', () => {
    expect(parseBatchAnswer(Buffer.from('abc'))).toBeUndefined();
    expect(parseBatchAnswer(Buffer.from('0123 blob 5\nhel'))).toBeUndefined();
    const parsed = parseBatchAnswer(Buffer.from('0123 blob 5\nhello\nnext'));
    expect(parsed?.consumed).toBe(18);
    expect(decode(parsed?.value)).toBe('hello');
  });

  it('answers missing and ambiguous objects with undefined', () => {
    expect(parseBatchAnswer(Buffer.from('x missing\n'))).toEqual({ consumed: 10, value: undefined });
    expect(parseBatchAnswer(Buffer.from('x ambiguous\n'))).toEqual({ consumed: 12, value: undefined });
  });
});

describe('AnswerStream (code-006)', () => {
  it('joins the chunks of a large body once, when all its bytes are there', () => {
    const stream = new AnswerStream();
    const body = 'y'.repeat(1_000_000);
    const text = Buffer.from(`abc blob ${body.length}\n${body}\nx missing\n0`);
    const concat = vi.spyOn(Buffer, 'concat');
    try {
      const answers = [];
      for (let at = 0; at < text.length; at += 1000) answers.push(...stream.push(text.subarray(at, at + 1000)));
      expect(answers.map((value) => decode(value)?.length)).toEqual([body.length, undefined]);
      expect(concat.mock.calls.length).toBeLessThanOrEqual(4);
    } finally {
      concat.mockRestore();
    }
    expect(stream.push(Buffer.from(' blob 1\nz\n')).map(decode)).toEqual(['z']);
  });
});

describe('openCatFile', () => {
  it('reads many objects in order through one process', async () => {
    const repo = await gitSandbox();
    const big = 'x'.repeat(300_000);
    await repo.write({ 'a.txt': 'alpha\n', 'dir/b.txt': 'beta\n', 'big.txt': big, 'empty.txt': '' });
    const head = await repo.commit('init');
    const reader = openCatFile(repo);
    const [a, b, missing, large, empty, weird] = await Promise.all([
      reader.read(`${head}:a.txt`),
      reader.read(`${head}:dir/b.txt`),
      reader.read(`${head}:nope.txt`),
      reader.read(`${head}:big.txt`),
      reader.read(`${head}:empty.txt`),
      reader.read('bad\nname'),
    ]);
    expect(decode(a)).toBe('alpha\n');
    expect(decode(b)).toBe('beta\n');
    expect(missing).toBeUndefined();
    expect(decode(large)).toBe(big);
    expect(decode(empty)).toBe('');
    expect(weird).toBeUndefined();
    await reader.close();
    await expect(reader.read(`${head}:a.txt`)).rejects.toMatchObject({ condition: 'internal' });
  });

  it('rejects reads when git is missing', async () => {
    const dir = await tempDir();
    const reader = openCatFile({ cwd: dir.path, binary: join(dir.path, 'no-git') });
    await expect(reader.read('HEAD')).rejects.toMatchObject({ condition: 'missing' });
    await reader.close();
  });

  it('rejects pending reads when the process dies', async () => {
    const dir = await tempDir();
    const reader = openCatFile({ cwd: dir.path });
    await expect(reader.read('HEAD:x')).rejects.toMatchObject({ condition: 'internal' });
    await reader.close();
    const flooded = openCatFile({ cwd: dir.path });
    await expect(flooded.read(`HEAD:${'x'.repeat(4_000_000)}`)).rejects.toMatchObject({ condition: 'internal' });
    await flooded.close();
  });
});

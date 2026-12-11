import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { describe, it } from 'node:test';

import { createPrompter, PromptCancelled } from './prompt.mjs';

/** A prompter over in-memory streams; `answer(text)` types into it. */
function session({ tty = false, columns = 100 } = {}) {
  const input = new PassThrough();
  const output = new PassThrough();
  let printed = '';
  output.on('data', (chunk) => (printed += chunk.toString()));
  if (tty) {
    Object.assign(input, {
      isTTY: true,
      isRaw: false,
      setRawMode: () => input,
    });
    Object.assign(output, { isTTY: true, columns });
  }
  const prompter = createPrompter({ input, output, plain: false });
  // Each answer is sent once the prompt is waiting, as a person would type it.
  const answer = (text) => setImmediate(() => input.write(text));
  // eslint-disable-next-line no-control-regex
  const plain = () => printed.replace(/\u001b\[[0-9;?]*[A-Za-z]/g, '');
  return { prompter, answer, printed: plain, input };
}

describe('prompts without a terminal', () => {
  it('takes the suggestion on an empty line and asks again until the answer is valid', async () => {
    const { prompter, input, printed } = session();
    input.write('\nBad Name\nacme-api\n');
    const first = await prompter.text('Project', { initial: 'Acme' });
    const second = await prompter.text('Package', {
      validate: (value) =>
        /^[a-z-]+$/.test(value) ? undefined : 'Use lowercase words',
    });
    prompter.close();
    assert.equal(first, 'Acme');
    assert.equal(second, 'acme-api');
    assert.match(printed(), /✖ Use lowercase words/);
  });

  it('chooses from numbered menus and validates several choices', async () => {
    const { prompter, input, printed } = session();
    input.write('\n3\n9\n2\n1,2\n');
    const choices = [
      { value: 'a', label: 'Alpha', description: 'first' },
      { value: 'b', label: 'Beta' },
      { value: 'c', label: 'Gamma' },
    ];
    assert.equal(await prompter.select('Pick', choices, { initial: 1 }), 'b');
    assert.equal(await prompter.select('Pick', choices), 'c');
    assert.equal(await prompter.select('Pick', choices), 'b');
    const many = await prompter.multiSelect('Several', choices, {
      validate: (values) =>
        values.includes('a') ? undefined : 'Alpha is required',
    });
    prompter.close();
    assert.deepEqual(many, ['a', 'b']);
    assert.match(printed(), /1\) Alpha\s+first/);
    assert.match(printed(), /✖ Enter a number from 1 to 3/);
  });

  it('reports a closed input as a cancellation', async () => {
    const { prompter, input } = session();
    input.end();
    await assert.rejects(prompter.text('Project'), PromptCancelled);
    prompter.close();
  });
});

describe('prompts on a terminal', () => {
  it('moves with the arrow keys and toggles with Space', async () => {
    const { prompter, answer, printed } = session({ tty: true });
    const choices = [
      { value: 'a', label: 'Alpha' },
      { value: 'b', label: 'Beta' },
      { value: 'c', label: 'Gamma' },
    ];
    answer('\u001b[B\r');
    assert.equal(await prompter.select('Pick', choices), 'b');
    answer('\u001b[B \r');
    const many = await prompter.multiSelect('Several', choices, {
      initial: ['a'],
      toggle: (selected, value, on) =>
        on
          ? [...selected, value, 'c']
          : selected.filter((item) => item !== value),
    });
    assert.deepEqual(many, ['a', 'b', 'c']);
    assert.match(printed(), /✔ Pick Beta/);
    assert.match(printed(), /✔ Several Alpha, Beta, Gamma/);
  });

  it('cancels on Ctrl+C', async () => {
    const { prompter, answer } = session({ tty: true });
    answer('\u0003');
    await assert.rejects(
      prompter.select('Pick', [{ value: 1, label: 'One' }]),
      PromptCancelled,
    );
  });
});

it('fits question and selection markers into narrow menu rows without losing text', async () => {
  const { prompter, answer, printed } = session({ tty: true, columns: 42 });
  const label = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
  answer('\r');
  await prompter.multiSelect(
    'A question that fills the available space',
    [{ value: 'a', label }],
    { initial: ['a'] },
  );
  const rows = printed().split('\n');
  assert.ok(rows.some((row) => row.includes(label.slice(0, 37))));
  assert.ok(rows.some((row) => row.trim() === label.slice(37)));
  assert.ok(
    rows.filter((row) => !row.includes('✔')).every((row) => row.length <= 41),
  );
});

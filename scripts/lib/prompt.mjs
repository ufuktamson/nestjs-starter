// Interactive prompts for `npm run init`, Node.js built-ins only. On a terminal, menus use the
// arrow keys and text answers start from an editable suggestion. Without a terminal (pipes,
// scripts), every answer is one line: a menu takes option numbers and an empty line takes the
// suggestion. Every answer is validated as it is given, and asked again until it is valid.
import {
  clearScreenDown,
  createInterface as createLineReader,
  emitKeypressEvents,
  moveCursor,
} from 'node:readline';
import { createInterface } from 'node:readline/promises';
import { styleText } from 'node:util';

export class PromptCancelled extends Error {
  constructor() {
    super('Cancelled');
  }
}

export function createPrompter({
  input = process.stdin,
  output = process.stdout,
} = {}) {
  const tty = Boolean(
    input.isTTY && output.isTTY && typeof input.setRawMode === 'function',
  );
  const style = (format, text) => styleText(format, text, { stream: output });
  const write = (text) => output.write(text);
  const width = () => Math.max(40, (output.columns ?? 80) - 1);
  const fit = (text) =>
    text.length > width() ? `${text.slice(0, width() - 1)}…` : text;
  const question = (message) =>
    `${style('cyan', '?')} ${style('bold', message)}`;
  const answered = (message, value) =>
    write(`${style('green', '✔')} ${message} ${style('cyan', value)}\n`);
  const problem = (text) => write(`${style('red', '✖')} ${text}\n`);

  // Without a terminal, one reader serves the whole session so that no buffered answer is lost.
  let reader;
  let lines;
  const nextLine = async () => {
    reader ??= createLineReader({ input, terminal: false });
    lines ??= reader[Symbol.asyncIterator]();
    const { value, done } = await lines.next();
    if (done) throw new PromptCancelled();
    write(`${value.trim()}\n`);
    return value.trim();
  };

  function note(text) {
    write(`${style('dim', text)}\n`);
  }

  function heading(text) {
    write(`\n${style('bold', text)}\n`);
  }

  /** A text answer. `initial` is the suggestion; `validate` returns a problem or undefined. */
  async function text(
    message,
    { initial = '', hint, validate = () => undefined } = {},
  ) {
    if (hint) note(hint);
    let value = initial;
    for (;;) {
      if (tty) {
        const rl = createInterface({ input, output, terminal: true });
        const abort = new AbortController();
        rl.on('SIGINT', () => abort.abort());
        const pending = rl.question(`${question(message)} `, {
          signal: abort.signal,
        });
        rl.write(value);
        try {
          value = (await pending).trim();
        } catch {
          throw new PromptCancelled();
        } finally {
          rl.close();
        }
      } else {
        write(`${question(message)}${initial ? ` (${initial})` : ''}: `);
        const answer = await nextLine();
        value = answer === '' ? initial : answer;
      }
      const issue = validate(value);
      if (!issue) return value;
      problem(issue);
    }
  }

  async function confirm(message, initial = true) {
    const value = await select(
      message,
      [
        { value: true, label: 'Yes' },
        { value: false, label: 'No' },
      ],
      { initial: initial ? 0 : 1 },
    );
    return value;
  }

  /** One choice from a list of `{ value, label, description }`. */
  async function select(message, choices, { initial = 0 } = {}) {
    const labelWidth = Math.max(
      ...choices.map((choice) => choice.label.length),
    );
    if (!tty) {
      write(`${question(message)}\n`);
      choices.forEach((choice, index) => {
        const line = choice.description
          ? `${choice.label.padEnd(labelWidth)}  ${choice.description}`
          : choice.label;
        write(`  ${index + 1}) ${line}
`);
      });
      for (;;) {
        write(`Choose 1-${choices.length} (${initial + 1}): `);
        const answer = await nextLine();
        const index = answer === '' ? initial : Number(answer) - 1;
        if (Number.isInteger(index) && choices[index])
          return choices[index].value;
        problem(`Enter a number from 1 to ${choices.length}`);
      }
    }
    let index = initial;
    const chosen = await keyLoop(
      () => [
        `${question(message)} ${style('dim', '↑/↓ move, Enter choose')}`,
        ...choices.map((choice, position) => {
          const line = fit(`${position === index ? '❯' : ' '} ${choice.label}`);
          return position === index ? style('cyan', line) : line;
        }),
        ...(choices[index].description
          ? [style('dim', fit(`  ${choices[index].description}`))]
          : []),
      ],
      (key) => {
        if (key.name === 'up')
          index = (index - 1 + choices.length) % choices.length;
        else if (key.name === 'down') index = (index + 1) % choices.length;
        else if (
          /^[1-9]$/.test(key.sequence ?? '') &&
          choices[Number(key.sequence) - 1]
        )
          index = Number(key.sequence) - 1;
        else if (key.name === 'return') return { done: choices[index] };
        return {};
      },
    );
    answered(message, chosen.label);
    return chosen.value;
  }

  /**
   * Several choices. `toggle(selected, value, on)` returns the next selection (for example with
   * dependencies added or removed); `validate(selected)` returns a problem or undefined.
   */
  async function multiSelect(
    message,
    choices,
    { initial = [], toggle = defaultToggle, validate = () => undefined } = {},
  ) {
    let selected = [...initial];
    const labelWidth = Math.max(
      ...choices.map((choice) => choice.label.length),
    );
    const ordered = (values) =>
      choices.map((c) => c.value).filter((v) => values.includes(v));
    const labels = (values) =>
      choices
        .filter((c) => values.includes(c.value))
        .map((c) => c.label)
        .join(', ') || 'none';
    if (!tty) {
      write(`${question(message)}\n`);
      choices.forEach((choice, index) => {
        const line = choice.description
          ? `${choice.label.padEnd(labelWidth)}  ${choice.description}`
          : choice.label;
        write(`  ${index + 1}) ${line}
`);
      });
      const defaults = selected.map(
        (value) => choices.findIndex((c) => c.value === value) + 1,
      );
      for (;;) {
        write(
          `Numbers to keep, separated by commas, or "none" (${defaults.join(',') || 'none'}): `,
        );
        const answer = await nextLine();
        let values = selected;
        if (answer.toLowerCase() === 'none') values = [];
        else if (answer !== '') {
          const numbers = answer
            .split(',')
            .map((part) => Number(part.trim()) - 1);
          if (numbers.some((n) => !Number.isInteger(n) || !choices[n])) {
            problem(`Use numbers from 1 to ${choices.length}`);
            continue;
          }
          values = numbers.map((n) => choices[n].value);
        }
        const issue = validate(ordered(values));
        if (!issue) return ordered(values);
        problem(issue);
      }
    }
    let index = 0;
    let issue = '';
    await keyLoop(
      () => [
        `${question(message)} ${style('dim', '↑/↓ move, Space select, Enter confirm')}`,
        ...choices.map((choice, position) => {
          const mark = selected.includes(choice.value)
            ? style('green', '◉')
            : '◯';
          const line = `${position === index ? '❯' : ' '} ${mark} ${fit(choice.label)}`;
          return position === index ? style('cyan', line) : line;
        }),
        ...(choices[index].description
          ? [style('dim', fit(`  ${choices[index].description}`))]
          : []),
        ...(issue ? [style('red', fit(`✖ ${issue}`))] : []),
      ],
      (key) => {
        issue = '';
        if (key.name === 'up')
          index = (index - 1 + choices.length) % choices.length;
        else if (key.name === 'down') index = (index + 1) % choices.length;
        else if (key.name === 'space') {
          const value = choices[index].value;
          selected = toggle(selected, value, !selected.includes(value));
        } else if (key.name === 'return') {
          issue = validate(ordered(selected)) ?? '';
          if (!issue) return { done: true };
        }
        return {};
      },
    );
    answered(message, labels(selected));
    return ordered(selected);
  }

  function keyLoop(render, onKey) {
    return new Promise((resolve, reject) => {
      emitKeypressEvents(input);
      const wasRaw = input.isRaw;
      input.setRawMode(true);
      input.resume();
      let height = 0;
      const clear = () => {
        if (height > 0) {
          moveCursor(output, 0, -height);
          clearScreenDown(output);
        }
      };
      const draw = () => {
        clear();
        const screen = render();
        write(`${screen.join('\n')}\n`);
        height = screen.length;
      };
      const finish = (settle) => {
        input.off('keypress', onKeypress);
        input.setRawMode(wasRaw);
        input.pause();
        clear();
        write('\u001b[?25h');
        settle();
      };
      const onKeypress = (_, key = {}) => {
        if (key.ctrl && key.name === 'c') {
          finish(() => reject(new PromptCancelled()));
          return;
        }
        const outcome = onKey(key);
        if ('done' in outcome) finish(() => resolve(outcome.done));
        else draw();
      };
      write('\u001b[?25l');
      input.on('keypress', onKeypress);
      draw();
    });
  }

  function close() {
    reader?.close();
  }

  return { tty, text, confirm, select, multiSelect, note, heading, close };
}

function defaultToggle(selected, value, on) {
  return on ? [...selected, value] : selected.filter((item) => item !== value);
}

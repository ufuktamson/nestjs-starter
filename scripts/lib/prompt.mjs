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
  plain = process.env.TAMSON_PLAIN === '1' || process.env.TERM === 'dumb',
} = {}) {
  const tty = Boolean(
    !plain &&
    input.isTTY &&
    output.isTTY &&
    (output.columns ?? 80) >= 42 &&
    (output.rows ?? 24) >= 18 &&
    typeof input.setRawMode === 'function',
  );
  const style = (format, text) =>
    plain ? text : styleText(format, text, { stream: output });
  const write = (text) => output.write(text);
  const width = () => Math.max(1, (output.columns ?? 80) - 1);
  const wrap = (text, prefix = '') => {
    const limit = Math.max(1, width() - prefix.length);
    const lines = [];
    let line = '';
    for (const word of text.split(/\s+/)) {
      if (line && line.length + word.length + 1 > limit) {
        lines.push(line);
        line = '';
      }
      const chars = Array.from(word);
      while (chars.length > limit) lines.push(chars.splice(0, limit).join(''));
      line += (line ? ' ' : '') + chars.join('');
    }
    lines.push(line);
    return lines.map(
      (value, index) =>
        (index === 0 ? prefix : ' '.repeat(prefix.length)) + value,
    );
  };
  const question = (message) =>
    `${style('cyan', '?')} ${style('bold', message)}`;
  const answered = (message, value) =>
    write(
      `${style('green', plain ? 'Selected:' : '✔')} ${message} ${style('cyan', value)}\n`,
    );
  const problem = (text) =>
    write(`${style('red', plain ? 'Check:' : '✖')} ${text}\n`);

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
    if (!tty) {
      write(`${question(message)}\n`);
      choices.forEach((choice, index) => {
        write(wrap(choice.label, '  ' + (index + 1) + ') ').join('\n') + '\n');
        if (choice.description)
          write(wrap(choice.description, '     ').join('\n') + '\n');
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
        ...wrap(message, '? ').map((line) => style('bold', line)),
        ...wrap('Up/down: move  Enter: choose'),
        ...choices.flatMap((choice, position) => {
          const lines = wrap(choice.label, position === index ? '❯ ' : '  ');
          return position === index
            ? lines.map((line) => style('cyan', line))
            : lines;
        }),
        ...(choices[index].description
          ? wrap(choices[index].description).map((line) => style('dim', line))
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
        write(wrap(choice.label, '  ' + (index + 1) + ') ').join('\n') + '\n');
        if (choice.description)
          write(wrap(choice.description, '     ').join('\n') + '\n');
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
          const requested = numbers.map((n) => choices[n].value);
          values = requested.reduce(
            (all, value) => toggle(all, value, true),
            [],
          );
          const added = values.filter((value) => !requested.includes(value));
          if (added.length)
            note('Also selected as dependencies: ' + labels(added));
        }
        const issue = validate(ordered(values));
        if (!issue) return ordered(values);
        problem(issue);
      }
    }
    let index = 0;
    let issue = '';
    let change = '';
    await keyLoop(
      () => [
        ...wrap(message, '? ').map((line) => style('bold', line)),
        ...wrap('Up/down: move  Space: select  Enter: confirm'),
        ...choices.flatMap((choice, position) => {
          const mark = selected.includes(choice.value) ? '◉' : '◯';
          const prefix = (position === index ? '❯ ' : '  ') + mark + ' ';
          const lines = wrap(choice.label, prefix);
          return position === index
            ? lines.map((line) => style('cyan', line))
            : lines;
        }),
        ...(choices[index].description
          ? wrap(choices[index].description).map((line) => style('dim', line))
          : []),
        ...(change ? wrap(change) : []),
        ...(issue ? wrap(issue).map((line) => style('red', line)) : []),
      ],
      (key) => {
        issue = '';
        if (key.name === 'up')
          index = (index - 1 + choices.length) % choices.length;
        else if (key.name === 'down') index = (index + 1) % choices.length;
        else if (key.name === 'space') {
          const value = choices[index].value;
          const previous = selected;
          selected = toggle(selected, value, !selected.includes(value));
          const added = selected.filter(
            (item) => item !== value && !previous.includes(item),
          );
          const removed = previous.filter(
            (item) => item !== value && !selected.includes(item),
          );
          change = added.length ? 'Also selected: ' + labels(added) : '';
          if (removed.length) change = 'Also removed: ' + labels(removed);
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

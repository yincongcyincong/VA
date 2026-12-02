const constants = new Map([['pi', Math.PI], ['tau', 2 * Math.PI]]);
const functions = new Map([
  ['sin', [1, Math.sin]], ['cos', [1, Math.cos]], ['abs', [1, Math.abs]],
  ['min', [2, Math.min]], ['max', [2, Math.max]],
  ['clamp', [1, x => Math.min(1, Math.max(0, x))]],
  ['positiveSquare', [1, x => Math.max(0, x) ** 2]],
]);
const operators = {
  '+': (a, b) => a + b, '-': (a, b) => a - b, '*': (a, b) => a * b,
  '/': (a, b) => a / b, '**': (a, b) => a ** b,
};
const priorities = new Map([['+', 1], ['-', 1], ['*', 2], ['/', 2], ['**', 3]]);

export function compileCurve(source, variables, field) {
  if (Number.isFinite(source)) return () => source;
  const invalid = () => { throw new Error(`${field} 的运动曲线无效。`); };
  if (typeof source !== 'string' || source.length > 384) invalid();
  const tokens = [];
  const input = source.trim();
  const pattern = /\s*(\d+(?:\.\d*)?|\.\d+|[a-zA-Z_][a-zA-Z_0-9]*|\*\*|[()+\-*/,])/y;
  while (pattern.lastIndex < input.length) {
    const match = pattern.exec(input);
    if (!match) invalid();
    tokens.push(match[1]);
  }
  let index = 0;
  const take = value => tokens[index] === value && Boolean(++index);
  const expect = value => { if (!take(value)) invalid(); };

  function atom() {
    if (take('-')) {
      const value = expression(priorities.get('**'));
      return context => -value(context);
    }
    if (take('(')) {
      const value = expression();
      expect(')');
      return value;
    }
    const name = tokens[index++];
    if (name === undefined) invalid();
    const operation = functions.get(name);
    if (operation) {
      expect('(');
      const [arity, fn] = operation;
      const args = [];
      for (let i = 0; i < arity; i++) {
        if (i) expect(',');
        args.push(expression());
      }
      expect(')');
      return context => fn(...args.map(argument => argument(context)));
    }
    if (constants.has(name)) return () => constants.get(name);
    if (/^[.\d]/u.test(name)) return () => Number(name);
    if (variables.has(name)) return context => context[name];
    invalid();
  }

  function expression(minimum = 1) {
    let left = atom();
    while ((priorities.get(tokens[index]) ?? 0) >= minimum) {
      const symbol = tokens[index++];
      const right = expression(priorities.get(symbol) + (symbol === '**' ? 0 : 1));
      const from = left, combine = operators[symbol];
      left = context => combine(from(context), right(context));
    }
    return left;
  }

  const curve = expression();
  if (index !== tokens.length) invalid();
  return context => {
    const value = curve(context);
    return Number.isFinite(value) ? value : 0;
  };
}

export function compileChannels(entries, variables, field) {
  const scope = new Set(variables);
  return Object.entries(entries ?? {}).map(([key, source]) => {
    if (!/^[a-zA-Z][a-zA-Z_0-9]*$/u.test(key) || scope.has(key) || constants.has(key) || functions.has(key)) {
      throw new Error(`${field}.${key} 的曲线名称无效。`);
    }
    const curve = compileCurve(source, scope, `${field}.${key}`);
    scope.add(key);
    return [key, curve];
  });
}

export function sampleChannels(channels, context) {
  for (const [key, curve] of channels) context[key] = curve(context);
  return context;
}

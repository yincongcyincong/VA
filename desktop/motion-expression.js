// A small arithmetic language for motion data. No JavaScript evaluation or
// property access: a configuration can only use the supplied scalar inputs.
const functions = {
  sin: Math.sin, cos: Math.cos, tanh: Math.tanh, abs: Math.abs,
  min: Math.min, max: Math.max, sqrt: Math.sqrt,
  positiveSquare: x => Math.max(0, x) ** 2,
  clamp: x => Math.max(0, Math.min(1, x)),
  smooth: x => { const t = Math.max(0, Math.min(1, x)); return t * t * (3 - 2 * t); },
  ease: x => { const t = Math.max(0, Math.min(1, x)); return t ** 3 * (10 + t * (-15 + 6 * t)); },
};
const arities = { min: [2, 8], max: [2, 8] };
const precedence = { '+': 1, '-': 1, '*': 2, '/': 2, '**': 3 };

export function parseMotionExpression(value, names) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value !== 'string' || value.length > 1000) throw new Error('需要有限数值或算术表达式。');
  const tokens = value.match(/(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?|[A-Za-z]\w*|\*\*|[+*/(),-]|\S/giu) ?? [];
  let cursor = 0, count = 0;
  function expression(minimum = 0, depth = 0) {
    if (depth > 32 || ++count > 256) throw new Error('表达式过于复杂。');
    const token = tokens[cursor++];
    let left;
    if (token === '-' || token === '+') left = [token === '-' ? 'neg' : 'pos', expression(3, depth + 1)];
    else if (token === '(') {
      left = expression(0, depth + 1);
      if (tokens[cursor++] !== ')') throw new Error('括号不匹配。');
    } else if (token && /^(?:\d|\.)/u.test(token) && Number.isFinite(Number(token))) left = Number(token);
    else if (token && Object.hasOwn(functions, token) && tokens[cursor] === '(') {
      cursor++;
      const args = [];
      if (tokens[cursor] !== ')') {
        do { args.push(expression(0, depth + 1)); } while (tokens[cursor] === ',' && ++cursor);
      }
      if (tokens[cursor++] !== ')') throw new Error('函数括号不匹配。');
      const [low, high] = arities[token] ?? [1, 1];
      if (args.length < low || args.length > high) throw new Error('函数参数数量不正确。');
      left = [token, ...args];
    } else if (names.has(token)) left = token;
    else throw new Error('表达式包含未知输入：' + String(token).slice(0, 80));
    while (Object.hasOwn(precedence, tokens[cursor]) && precedence[tokens[cursor]] >= minimum) {
      const operator = tokens[cursor++], rank = precedence[operator];
      left = [operator, left, expression(rank + (operator === '**' ? 0 : 1), depth + 1)];
    }
    return left;
  }
  const result = expression();
  if (cursor !== tokens.length) throw new Error('表达式包含不支持的符号。');
  return result;
}

export function evaluateMotionExpression(tree, inputs) {
  if (typeof tree === 'number') return tree;
  if (typeof tree === 'string') return inputs[tree];
  const [operator, ...args] = tree;
  const values = args.map(arg => evaluateMotionExpression(arg, inputs));
  switch (operator) {
    case 'neg': return -values[0];
    case 'pos': return values[0];
    case '+': return values[0] + values[1];
    case '-': return values[0] - values[1];
    case '*': return values[0] * values[1];
    case '/': return values[0] / values[1];
    case '**': return values[0] ** values[1];
    default: return functions[operator](...values);
  }
}

export interface EvalContext {
  user: {
    id: number;
    first_name: string;
    last_name?: string;
    username?: string;
    language_code?: string;
  };
  event: {
    type: 'message' | 'command' | 'callback';
    text: string;
    command?: string;
    chat_type: 'private' | 'group' | 'supergroup';
    callback?: {
      data: string;
      message_id?: number;
    };
  };
  var: Record<string, unknown>;
  secrets: Record<string, string>;
}

const ALLOWED_ROOTS = new Set(['user', 'event', 'var', 'secrets']);

const TEMPLATE_REGEX = /\{\{\s*([^}]+?)\s*\}\}/g;

export function extractTemplateExpressions(text: string): string[] {
  const results: string[] = [];
  let match: RegExpExecArray | null;
  const re = new RegExp(TEMPLATE_REGEX.source, 'g');
  while ((match = re.exec(text)) !== null) {
    results.push(match[1].trim());
  }
  return results;
}

export function validateTemplatePath(expr: string): { valid: boolean; reason?: string } {
  if (!/^[a-zA-Z0-9_.]+$/.test(expr)) {
    return {
      valid: false,
      reason: `عبارت «${expr}» فقط باید مسیر متغیر خواندنی باشد (بدون تابع یا اپراتور).`,
    };
  }
  const root = expr.split('.')[0];
  if (!ALLOWED_ROOTS.has(root)) {
    return {
      valid: false,
      reason: `فضای نام «${root}» مجاز نیست. فضاهای نام مجاز: user, event, var, secrets`,
    };
  }
  return { valid: true };
}

export function lookupPath(ctx: EvalContext, path: string): unknown {
  const parts = path.split('.');
  const root = parts[0];
  if (!ALLOWED_ROOTS.has(root)) {
    return undefined;
  }

  let current: unknown = ctx[root as keyof EvalContext];
  for (let i = 1; i < parts.length; i++) {
    const key = parts[i];
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
      return undefined;
    }
    if (current && typeof current === 'object' && key in (current as Record<string, unknown>)) {
      current = (current as Record<string, unknown>)[key];
    } else {
      return undefined;
    }
  }
  return current;
}

export function resolveTemplateString(
  template: string,
  ctx: EvalContext,
  options: { redactSecrets?: boolean } = {}
): string {
  return template.replace(TEMPLATE_REGEX, (_full, rawPath: string) => {
    const path = rawPath.trim();
    if (options.redactSecrets && path.startsWith('secrets.')) {
      return '[محرمانه]';
    }
    const val = lookupPath(ctx, path);
    if (val === undefined || val === null) {
      return '';
    }
    if (typeof val === 'object') {
      return JSON.stringify(val);
    }
    return String(val);
  });
}

export function resolveTemplateObject(
  input: unknown,
  ctx: EvalContext,
  options: { redactSecrets?: boolean } = {}
): unknown {
  if (typeof input === 'string') {
    return resolveTemplateString(input, ctx, options);
  }
  if (Array.isArray(input)) {
    return input.map((item) => resolveTemplateObject(item, ctx, options));
  }
  if (input && typeof input === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
      out[k] = resolveTemplateObject(v, ctx, options);
    }
    return out;
  }
  return input;
}

/**
 * Whitelist-based Expression DSL Parser & Evaluator (ZERO eval / new Function)
 * Supports: ==, !=, >, <, >=, <=, contains, startsWith, in, &&, ||, !, (), strings, numbers, booleans, lists, paths
 */
type TokenType =
  | 'LPAREN'
  | 'RPAREN'
  | 'LBRACKET'
  | 'RBRACKET'
  | 'COMMA'
  | 'OP'
  | 'NOT'
  | 'AND'
  | 'OR'
  | 'STRING'
  | 'NUMBER'
  | 'BOOL'
  | 'IDENT';

interface Token {
  type: TokenType;
  value: string;
}

function tokenize(input: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;

  while (i < input.length) {
    const ch = input[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (ch === '(') {
      tokens.push({ type: 'LPAREN', value: '(' });
      i++;
      continue;
    }
    if (ch === ')') {
      tokens.push({ type: 'RPAREN', value: ')' });
      i++;
      continue;
    }
    if (ch === '[') {
      tokens.push({ type: 'LBRACKET', value: '[' });
      i++;
      continue;
    }
    if (ch === ']') {
      tokens.push({ type: 'RBRACKET', value: ']' });
      i++;
      continue;
    }
    if (ch === ',') {
      tokens.push({ type: 'COMMA', value: ',' });
      i++;
      continue;
    }

    // Two-char operators
    const two = input.slice(i, i + 2);
    if (two === '&&') {
      tokens.push({ type: 'AND', value: '&&' });
      i += 2;
      continue;
    }
    if (two === '||') {
      tokens.push({ type: 'OR', value: '||' });
      i += 2;
      continue;
    }
    if (two === '==' || two === '!=' || two === '>=' || two === '<=') {
      tokens.push({ type: 'OP', value: two });
      i += 2;
      continue;
    }

    if (ch === '!') {
      tokens.push({ type: 'NOT', value: '!' });
      i++;
      continue;
    }
    if (ch === '>' || ch === '<') {
      tokens.push({ type: 'OP', value: ch });
      i++;
      continue;
    }

    // Strings ('...' or "...")
    if (ch === "'" || ch === '"') {
      const quote = ch;
      i++;
      let str = '';
      while (i < input.length && input[i] !== quote) {
        if (input[i] === '\\' && i + 1 < input.length) {
          i++;
        }
        str += input[i];
        i++;
      }
      if (i >= input.length) {
        throw new Error('رشته متنی بسته نشده است');
      }
      i++; // skip closing quote
      tokens.push({ type: 'STRING', value: str });
      continue;
    }

    // Numbers
    if (/[0-9]/.test(ch) || (ch === '-' && /[0-9]/.test(input[i + 1] ?? ''))) {
      let num = ch;
      i++;
      while (i < input.length && /[0-9.]/.test(input[i])) {
        num += input[i];
        i++;
      }
      tokens.push({ type: 'NUMBER', value: num });
      continue;
    }

    // Identifiers, paths, and keyword operators
    if (/[a-zA-Z_]/.test(ch)) {
      let ident = ch;
      i++;
      while (i < input.length && /[a-zA-Z0-9_.-]/.test(input[i])) {
        ident += input[i];
        i++;
      }
      if (ident === 'true' || ident === 'false') {
        tokens.push({ type: 'BOOL', value: ident });
      } else if (ident === 'contains' || ident === 'startsWith' || ident === 'in') {
        tokens.push({ type: 'OP', value: ident });
      } else {
        tokens.push({ type: 'IDENT', value: ident });
      }
      continue;
    }

    throw new Error(`کاراکتر غیرمجاز در عبارت شرطی: ${ch}`);
  }

  return tokens;
}

class SafeConditionParser {
  private pos = 0;
  private tokens: Token[];
  private ctx: EvalContext;

  constructor(tokens: Token[], ctx: EvalContext) {
    this.tokens = tokens;
    this.ctx = ctx;
  }

  private peek(): Token | undefined {
    return this.tokens[this.pos];
  }

  private consume(): Token {
    const t = this.tokens[this.pos];
    if (!t) {
      throw new Error('پایان غیرمنتظره عبارت شرطی');
    }
    this.pos++;
    return t;
  }

  public parse(): boolean {
    if (this.tokens.length === 0) return false;
    const result = this.parseOr();
    if (this.pos < this.tokens.length) {
      throw new Error(`توکن اضافی در عبارت شرطی: ${this.tokens[this.pos].value}`);
    }
    return Boolean(result);
  }

  private parseOr(): unknown {
    let left = this.parseAnd();
    while (this.peek()?.type === 'OR') {
      this.consume();
      const right = this.parseAnd();
      left = Boolean(left) || Boolean(right);
    }
    return left;
  }

  private parseAnd(): unknown {
    let left = this.parseUnary();
    while (this.peek()?.type === 'AND') {
      this.consume();
      const right = this.parseUnary();
      left = Boolean(left) && Boolean(right);
    }
    return left;
  }

  private parseUnary(): unknown {
    if (this.peek()?.type === 'NOT') {
      this.consume();
      return !Boolean(this.parseUnary());
    }
    return this.parseComparison();
  }

  private parseComparison(): unknown {
    const left = this.parsePrimary();
    const next = this.peek();
    if (next?.type === 'OP') {
      const op = this.consume().value;
      const right = this.parsePrimary();
      return this.applyOp(op, left, right);
    }
    return left;
  }

  private applyOp(op: string, left: unknown, right: unknown): boolean {
    switch (op) {
      case '==':
        return String(left ?? '') === String(right ?? '');
      case '!=':
        return String(left ?? '') !== String(right ?? '');
      case '>':
        return Number(left) > Number(right);
      case '<':
        return Number(left) < Number(right);
      case '>=':
        return Number(left) >= Number(right);
      case '<=':
        return Number(left) <= Number(right);
      case 'contains':
        return String(left ?? '').includes(String(right ?? ''));
      case 'startsWith':
        return String(left ?? '').startsWith(String(right ?? ''));
      case 'in':
        if (Array.isArray(right)) {
          return right.map(String).includes(String(left ?? ''));
        }
        return String(right ?? '').includes(String(left ?? ''));
      default:
        throw new Error(`عملگر ناشناخته: ${op}`);
    }
  }

  private parsePrimary(): unknown {
    const tok = this.peek();
    if (!tok) {
      throw new Error('مقدار یا متغیر مورد انتظار است');
    }

    if (tok.type === 'LPAREN') {
      this.consume();
      const val = this.parseOr();
      if (this.peek()?.type !== 'RPAREN') {
        throw new Error('پرانتز بسته نشده است');
      }
      this.consume();
      return val;
    }

    if (tok.type === 'LBRACKET') {
      this.consume();
      const arr: unknown[] = [];
      while (this.peek() && this.peek()?.type !== 'RBRACKET') {
        arr.push(this.parsePrimary());
        if (this.peek()?.type === 'COMMA') {
          this.consume();
        }
      }
      if (this.peek()?.type !== 'RBRACKET') {
        throw new Error('براکت آرایه بسته نشده است');
      }
      this.consume();
      return arr;
    }

    if (tok.type === 'STRING') {
      this.consume();
      return tok.value;
    }
    if (tok.type === 'NUMBER') {
      this.consume();
      return Number(tok.value);
    }
    if (tok.type === 'BOOL') {
      this.consume();
      return tok.value === 'true';
    }
    if (tok.type === 'IDENT') {
      this.consume();
      const check = validateTemplatePath(tok.value);
      if (!check.valid) {
        throw new Error(check.reason);
      }
      return lookupPath(this.ctx, tok.value);
    }

    throw new Error(`توکن نامعتبر: ${tok.value}`);
  }
}

export function evaluateCondition(expression: string, ctx: EvalContext): boolean {
  const tokens = tokenize(expression);
  const parser = new SafeConditionParser(tokens, ctx);
  return parser.parse();
}

export function validateConditionSyntax(expression: string): { valid: boolean; error?: string } {
  try {
    const dummyCtx: EvalContext = {
      user: { id: 1, first_name: 'کاربر' },
      event: { type: 'message', text: '', chat_type: 'private', callback: { data: '' } },
      var: {},
      secrets: {},
    };
    evaluateCondition(expression, dummyCtx);
    return { valid: true };
  } catch (err) {
    return {
      valid: false,
      error: err instanceof Error ? err.message : 'خطای نحوی در عبارت شرطی',
    };
  }
}

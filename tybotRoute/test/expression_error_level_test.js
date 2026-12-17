var assert = require('assert');
const winston = require('../utils/winston');
const { TiledeskExpression } = require('../TiledeskExpression');

describe('TiledeskExpression error log level', function() {

  let logged;
  const original = { warn: winston.warn, error: winston.error };

  beforeEach(() => {
    logged = [];
    winston.warn = (msg) => logged.push(['warn', msg]);
    winston.error = (msg) => logged.push(['error', msg]);
  });

  afterEach(() => {
    winston.warn = original.warn;
    winston.error = original.error;
  });

  it('logs a missing nested value as warn and evaluates to null', () => {
    const expression = '(String($data.result.orders[0].status) === String("CANCELADA"))';
    const result = new TiledeskExpression().evaluateStaticExpression(expression, { result: {} });
    assert.strictEqual(result, null);
    assert.deepStrictEqual(logged.map(([level]) => level), ['warn']);
  });

  it('logs a missing root value as warn', () => {
    const expression = '(String($data.attributes.lead.id) === String(""))';
    new TiledeskExpression().evaluateStaticExpression(expression, {});
    assert.deepStrictEqual(logged.map(([level]) => level), ['warn']);
  });

  it('keeps a syntax error as error', () => {
    new TiledeskExpression().evaluateStaticExpression('(String($data.a) === ))', { a: 1 });
    assert.deepStrictEqual(logged.map(([level]) => level), ['error']);
  });

  it('keeps an invalid JSON parse as error', () => {
    new TiledeskExpression().evaluateStaticExpression('JSON.parse(String($data.reply))', { reply: '{"a":1}\n{"a":2}' });
    assert.deepStrictEqual(logged.map(([level]) => level), ['error']);
  });

  it('does not log when the value exists', () => {
    const expression = '(String($data.result.orders[0].status) === String("CANCELADA"))';
    const result = new TiledeskExpression().evaluateStaticExpression(expression, { result: { orders: [{ status: 'CANCELADA' }] } });
    assert.strictEqual(result, true);
    assert.strictEqual(logged.length, 0);
  });
});

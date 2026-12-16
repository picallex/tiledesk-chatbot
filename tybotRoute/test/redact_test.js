const assert = require('assert');
const http = require('http');
const axios = require('axios');
const { Writable } = require('stream');
const winston = require('winston');
const { redact, redactInfo, REDACTED } = require('../utils/redact');

const API_KEY = 'pcx-secret-api-key-123';

describe('redact', () => {

  it('hides sensitive keys at any depth without touching the original object', () => {
    const original = { config: { headers: { 'x-api-key': API_KEY, Authorization: 'Bearer abc', Accept: 'json' } } };
    const copy = redact(original);
    assert.strictEqual(copy.config.headers['x-api-key'], REDACTED);
    assert.strictEqual(copy.config.headers.Authorization, REDACTED);
    assert.strictEqual(copy.config.headers.Accept, 'json');
    assert.strictEqual(original.config.headers['x-api-key'], API_KEY);
  });

  it('hides sensitive headers inside raw header text', () => {
    const raw = 'POST /v1/api HTTP/1.1\r\nx-api-key: ' + API_KEY + '\r\nAuthorization: Bearer abc\r\nHost: crm\r\n';
    const out = redact({ _header: raw })._header;
    assert(!out.includes(API_KEY));
    assert(!out.includes('Bearer abc'));
    assert(out.includes('Host: crm'));
  });

  it('survives circular references', () => {
    const a = { name: 'a' };
    a.self = a;
    assert.strictEqual(redact(a).self, '[Circular]');
  });

  it('keeps winston symbol keys when redacting an info', () => {
    const level = Symbol.for('level');
    const info = { level: 'error', message: 'x', token: 'jwt', [level]: 'error' };
    const out = redactInfo(info);
    assert.strictEqual(out.token, REDACTED);
    assert.strictEqual(out[level], 'error');
  });

  it('removes the x-api-key of a real axios error from the logged line', async () => {
    const server = http.createServer((req, res) => { res.statusCode = 422; res.end('{"success":false}'); });
    await new Promise((resolve) => server.listen(0, resolve));
    const url = 'http://127.0.0.1:' + server.address().port + '/v1/api/automations/whatsapp/sendTemplateToLead';
    let axiosError;
    try {
      await axios.post(url, { lead: 1 }, { headers: { 'x-api-key': API_KEY } });
    } catch (err) {
      axiosError = err;
    } finally {
      server.close();
    }

    let line = '';
    const sink = new Writable({ write(chunk, enc, cb) { line += chunk.toString(); cb(); } });
    const logger = winston.createLogger({
      format: winston.format((info) => redactInfo(info))(),
      transports: [new winston.transports.Stream({ stream: sink, format: winston.format.json() })],
    });
    logger.error('(DirPicallexSendTemplate) err: ', axiosError);

    assert(line.includes('sendTemplateToLead'));
    assert(!line.includes(API_KEY), 'api key leaked into the log line');
    assert.strictEqual(axiosError.config.headers['x-api-key'], API_KEY);
  });
});

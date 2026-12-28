// La key de OpenAI que falta o rechazan: el paso gpt_task avisa a #pcx-bots-info
// (via winston.error, que Vector manda a Slack) y deja la causa en flowError.
const assert = require('assert');
const http = require('http');
const path = require('path');
const root = path.join(__dirname, '..');

const winston = require(path.join(root, 'utils/winston'));
const httpUtils = require(path.join(root, 'utils/HttpUtils'));
const integrationService = require(path.join(root, 'services/IntegrationService'));
const { TiledeskChatbot } = require(path.join(root, 'engine/TiledeskChatbot'));
const { DirGptTask } = require(path.join(root, 'tiledeskChatbotPlugs/directives/DirGptTask'));

describe('DirGptTask: problemas con la API key de OpenAI', function () {
  let alerts, params, integrationKey, openai;
  const originals = {};

  beforeEach(function () {
    alerts = [];
    params = {};
    integrationKey = 'sk-proj-FAKE';
    openai = { err: { response: { status: 401, data: { error: { code: 'invalid_api_key', message: 'Incorrect API key provided: sk-proj-*****FAKE.' } } } } };
    originals.error = winston.error;
    originals.request = httpUtils.request;
    originals.key = integrationService.getKeyFromIntegrations;
    originals.all = TiledeskChatbot.allParametersStatic;
    delete process.env.GPTKEY;
    winston.error = (message, meta) => alerts.push({ message, meta });
    integrationService.getKeyFromIntegrations = async () => integrationKey;
    TiledeskChatbot.allParametersStatic = async () => ({});
    httpUtils.request = (options, cb) => {
      if (/kbsettings/.test(options.url)) return cb(null, {});
      if (openai.err) return cb(openai.err);
      cb(null, { choices: [{ message: { content: 'hola' } }], usage: { total_tokens: 1 } });
    };
  });

  afterEach(function () {
    winston.error = originals.error;
    httpUtils.request = originals.request;
    integrationService.getKeyFromIntegrations = originals.key;
    TiledeskChatbot.allParametersStatic = originals.all;
  });

  function run() {
    const context = {
      chatbot: { addParameter: async (k, v) => { params[k] = v; } },
      tdcache: { hset: async () => {}, hget: async () => null, expire: async () => {} }, requestId: 'support-group-proj-req', projectId: 'proj', token: 't', API_ENDPOINT: 'http://x',
    };
    const task = new DirGptTask(context);
    task.logger = { native() {}, error() {}, warn() {} };
    return new Promise((resolve, reject) => task.go({ question: 'hola', context: 'sos un bot', model: 'gpt-4o-mini', assignReplyTo: 'r' }, resolve).catch(reject));
  }

  it('avisa cuando OpenAI rechaza la key y guarda la causa en flowError, aunque el paso no tenga rama de error', async function () {
    await run();
    const alert = alerts.find((a) => a.meta && a.meta.evt === 'llm_key');
    assert.ok(alert, 'tenía que loguear un error llm_key');
    assert.strictEqual(alert.meta.llm_key_problem, 'rejected');
    assert.strictEqual(alert.meta.project_id, 'proj');
    assert.match(alert.message, /OpenAI rechaz/);
    assert.match(params.flowError, /Incorrect API key/);
  });

  it('avisa cuando no hay key en ningún lado', async function () {
    integrationKey = null;
    await run();
    const alert = alerts.find((a) => a.meta && a.meta.evt === 'llm_key');
    assert.ok(alert);
    assert.strictEqual(alert.meta.llm_key_problem, 'missing');
    assert.strictEqual(params.flowError, 'GPT Error: gpt apikey is undefined');
  });

  it('no loguea el valor de la key', async function () {
    await run();
    assert.ok(!JSON.stringify(alerts).includes('sk-proj-FAKE'));
  });

  it('incluye el motivo de OpenAI en el aviso', async function () {
    openai.err = { response: { status: 401, data: { error: { code: 'missing_scope', message: 'Missing scopes: model.request.' } } } };
    await run();
    const alert = alerts.find((a) => a.meta && a.meta.evt === 'llm_key');
    assert.strictEqual(alert.meta.error_code, 'missing_scope');
    assert.strictEqual(alert.meta.error_message, 'Missing scopes: model.request.');
  });

  describe('contra una API que responde de verdad', function () {
    let server, warnings, originalWarn, status;

    beforeEach(async function () {
      warnings = [];
      originalWarn = winston.warn;
      winston.warn = (message, meta) => warnings.push({ message, meta });
      httpUtils.request = originals.request;
      server = http.createServer((req, res) => {
        res.writeHead(status, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: { code: status === 401 ? 'missing_scope' : 'server_error', message: 'nope' } }));
      });
      await new Promise((resolve) => server.listen(0, resolve));
      process.env.OPENAI_ENDPOINT = `http://localhost:${server.address().port}`;
    });

    afterEach(async function () {
      winston.warn = originalWarn;
      delete process.env.OPENAI_ENDPOINT;
      await new Promise((resolve) => server.close(resolve));
    });

    it('una key rechazada deja un solo error, el del aviso', async function () {
      status = 401;
      await run();
      assert.deepStrictEqual(alerts.map((a) => a.meta.evt), ['llm_key']);
      assert.ok(warnings.some((w) => /Axios error response data/.test(w.message)));
    });

    it('otro error de OpenAI se sigue logueando como error', async function () {
      status = 500;
      await run();
      assert.strictEqual(alerts.length, 1);
      assert.match(alerts[0].message, /Axios error response data/);
    });
  });

  it('un error de OpenAI que no es de la key no dispara el aviso', async function () {
    openai.err = { response: { status: 500, data: { error: { message: 'server error' } } } };
    await run();
    assert.strictEqual(alerts.filter((a) => a.meta && a.meta.evt === 'llm_key').length, 0);
    assert.match(params.flowError, /server error/);
  });

  it('con la key sana no avisa ni deja flowError', async function () {
    openai.err = null;
    await run();
    assert.strictEqual(alerts.length, 0);
    assert.strictEqual(params.flowError, undefined);
  });
});

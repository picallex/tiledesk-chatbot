const assert = require('assert');
const http = require('http');
const { DirReplaceBotV3 } = require('../tiledeskChatbotPlugs/directives/DirReplaceBotV3');

const PROJECT_ID = 'project1';
const REQUEST_ID = 'support-group-project1-abc';

function startApi(departments) {
  const calls = { replace: [], departments: [] };
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      const department = req.url.match(/^\/project1\/departments\/(.+)$/);
      if (req.method === 'GET' && department) {
        calls.departments.push(department[1]);
        const found = departments[department[1]];
        res.writeHead(found ? 200 : 404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(found || { success: false }));
        return;
      }
      if (req.method === 'PUT' && req.url === `/project1/requests/${REQUEST_ID}/replace`) {
        calls.replace.push(JSON.parse(body));
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: true }));
        return;
      }
      res.writeHead(404);
      res.end();
    });
  });
  return new Promise((resolve) => {
    server.listen(0, () => resolve({ server, calls, url: `http://localhost:${server.address().port}` }));
  });
}

function directive(apiUrl) {
  return new DirReplaceBotV3({
    projectId: PROJECT_ID,
    requestId: REQUEST_ID,
    token: 'token',
    API_ENDPOINT: apiUrl,
    tdcache: { hgetall: async () => null },
    supportRequest: {},
  });
}

function run(dir, action) {
  return new Promise((resolve) => dir.execute({ action }, resolve));
}

describe('Directive DirReplaceBotV3 by department', function () {

  it('replaces the bot with the bot the department has when the jump runs', async () => {
    const api = await startApi({ dep1: { _id: 'dep1', id_bot: 'botOfDep1' } });
    try {
      await run(directive(api.url), { departmentId: 'dep1', botId: 'staleBot' });
      assert.deepStrictEqual(api.calls.departments, ['dep1']);
      assert.deepStrictEqual(api.calls.replace, [{ id: 'botOfDep1' }]);
    } finally {
      api.server.close();
    }
  });

  it('does not replace the bot when the department has no bot', async () => {
    const api = await startApi({ dep2: { _id: 'dep2', id_bot: null } });
    try {
      await run(directive(api.url), { departmentId: 'dep2' });
      assert.deepStrictEqual(api.calls.replace, []);
    } finally {
      api.server.close();
    }
  });

  it('does not replace the bot when the department does not exist', async () => {
    const api = await startApi({});
    try {
      await run(directive(api.url), { departmentId: 'missing' });
      assert.deepStrictEqual(api.calls.replace, []);
    } finally {
      api.server.close();
    }
  });

  it('keeps replacing by bot id when there is no department', async () => {
    const api = await startApi({});
    try {
      await run(directive(api.url), { botId: 'bot9' });
      assert.deepStrictEqual(api.calls.departments, []);
      assert.deepStrictEqual(api.calls.replace, [{ id: 'bot9' }]);
    } finally {
      api.server.close();
    }
  });
});

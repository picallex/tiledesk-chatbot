var assert = require('assert');
const mongoose = require('mongoose');
const { MongodbBotsDataSource } = require('../engine/MongodbBotsDataSource');

const projectId = '69b2d3232530b50012a7ad2c';

function fakeCache(initial) {
  const store = { ...initial };
  return {
    store,
    get: async (key) => store[key] || null,
    set: async (key, value) => { store[key] = value; },
  };
}

describe('MongodbBotsDataSource.getProjectNameCache', function() {

  const originalDb = Object.getOwnPropertyDescriptor(mongoose.connection, 'db');

  function stubProjects(findOne) {
    Object.defineProperty(mongoose.connection, 'db', {
      configurable: true,
      get: () => ({ collection: () => ({ findOne }) }),
    });
  }

  afterEach(() => {
    if (originalDb) {
      Object.defineProperty(mongoose.connection, 'db', originalDb);
    } else {
      delete mongoose.connection.db;
    }
  });

  it('returns the cached name without reading mongo', async () => {
    stubProjects(async () => { throw new Error('should not read mongo'); });
    const cache = fakeCache({ ['tybot:project_name:' + projectId]: 'Vigor Vital' });
    const name = await new MongodbBotsDataSource({ projectId }).getProjectNameCache(cache);
    assert.strictEqual(name, 'Vigor Vital');
  });

  it('reads the name from mongo and caches it', async () => {
    stubProjects(async () => ({ name: 'Vigor Vital' }));
    const cache = fakeCache();
    const name = await new MongodbBotsDataSource({ projectId }).getProjectNameCache(cache);
    assert.strictEqual(name, 'Vigor Vital');
    assert.strictEqual(cache.store['tybot:project_name:' + projectId], 'Vigor Vital');
  });

  it('returns null when the project is missing or mongo fails', async () => {
    stubProjects(async () => null);
    assert.strictEqual(await new MongodbBotsDataSource({ projectId }).getProjectNameCache(fakeCache()), null);
    stubProjects(async () => { throw new Error('down'); });
    assert.strictEqual(await new MongodbBotsDataSource({ projectId }).getProjectNameCache(fakeCache()), null);
  });
});

// Saves the same snapshot as Postgres, in one file.
// Used when DATABASE_URL is not set, so a restart of this server does not wipe the day.
// A new deploy on a host with no disk still wipes it. A database is what keeps it then.
const fs = require('fs');
const path = require('path');

function createFileStore(file) {
  return {
    async init() {
      await fs.promises.mkdir(path.dirname(file), { recursive: true });
    },
    async load() {
      try {
        return JSON.parse(await fs.promises.readFile(file, 'utf8'));
      } catch (err) {
        if (err.code === 'ENOENT') return null;
        throw err;
      }
    },
    async save(json) {
      const tmp = `${file}.tmp`;
      await fs.promises.writeFile(tmp, json);
      await fs.promises.rename(tmp, file);
    },
    async close() {},
  };
}

module.exports = { createFileStore };

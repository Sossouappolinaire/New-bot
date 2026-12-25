const fs = require('fs'); const path = require('path');
const FILE = path.join(process.env.DATA_DIR || __dirname, 'data.json');
const read = () => { try { return JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch (_) { return {}; } };
const patch = (p) => { fs.writeFileSync(FILE + '.tmp', JSON.stringify({ ...read(), ...p })); fs.renameSync(FILE + '.tmp', FILE); };
module.exports = { read, patch };

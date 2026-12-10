const fs = require('fs');
const path = require('path');

const restartDirectory = path.join(__dirname, '..', 'tmp');
const restartFile = path.join(restartDirectory, 'restart.txt');

fs.mkdirSync(restartDirectory, { recursive: true });
fs.writeFileSync(restartFile, new Date().toISOString());

console.log(
  'Restart requested through tmp/restart.txt. LiteSpeed/Passenger activation is deferred and cannot be verified by the Passenger API.',
);
